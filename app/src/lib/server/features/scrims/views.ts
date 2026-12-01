import { createHmac, randomBytes } from 'node:crypto';
import { EMPTY_FILTERS, type BoardFilters } from '../../../board-filters.ts';
import { candidateStarts, HORIZON_SECONDS, isCandidateStart, SCRIM_ROLES } from '../../../scrims.ts';
import { wallTime } from '../../../time.ts';
import type { Db } from '../../db/index.ts';
import { lineupKey, publicBookings, votedStarts } from './booking.ts';
import { boardMembers, volunteersAt } from './eligibility.ts';
import { fullTeam, roleCounts, selectLineup, type Player } from './lineup.ts';
import { opponentSnapshot } from './opponents.ts';

type Named = Pick<Player, 'discordId' | 'displayName'>;
const emptyCounts = roleCounts([]);
const teammateKey = randomBytes(32);
const teammateValue = (guildId: string, discordId: string) =>
	createHmac('sha256', teammateKey).update(`${guildId}:${discordId}`).digest('base64url');

function confirmedRosters(db: Db, guildId: string, now: number) {
	const booked = new Map<number, Player[]>();
	const rows = db.prepare(`
		SELECT starts_at AS start, p.discord_id AS discordId, m.display_name AS displayName, p.role
		FROM scrim_sessions s
		LEFT JOIN session_players p ON p.session_id=s.id AND p.status='playing'
		LEFT JOIN members m ON m.discord_id=p.discord_id
		WHERE s.guild_id=? AND s.status='confirmed' AND s.ends_at>? AND s.starts_at<?
		ORDER BY p.role, m.display_name, p.discord_id
	`).all(guildId, now, now + HORIZON_SECONDS) as ({ start: number } & (Player | { role: null }))[];
	for (const entry of rows) {
		const roster = booked.get(entry.start) ?? [];
		if (entry.role) roster.push(entry);
		booked.set(entry.start, roster);
	}
	return booked;
}

function boardVotes(db: Db, guildId: string, now: number, members: ReturnType<typeof boardMembers>) {
	const people = new Map(members.map((member) => [member.discordId, member]));
	const votes = new Map<number, typeof members>();
	const rows = db.prepare(`
		SELECT starts_at AS start, discord_id AS discordId FROM host_votes
		WHERE guild_id=? AND starts_at>? AND starts_at<? ORDER BY created_at, discord_id
	`).all(guildId, now, now + HORIZON_SECONDS) as { start: number; discordId: string }[];
	for (const { start, discordId } of rows) {
		const member = people.get(discordId);
		if (!member) continue;
		const list = votes.get(start) ?? [];
		list.push(member);
		votes.set(start, list);
	}
	return votes;
}

/** Whether a start hour is inside the chosen window, which may run over midnight. */
function withinHours(hour: number, { from, until }: BoardFilters) {
	if (from !== null && until !== null && from > until) return hour >= from || hour < until;
	return (from === null || hour >= from) && (until === null || hour < until);
}

function teammateOptions(rosters: Named[], self: string, guildId: string) {
	const people = [...new Map(rosters.filter((person) => person.discordId !== self)
		.map((person) => [person.discordId, person])).values()]
		.sort((a, b) => a.displayName.localeCompare(b.displayName) || a.discordId.localeCompare(b.discordId));
	const counts = new Map<string, number>();
	for (const { displayName } of people) counts.set(displayName, (counts.get(displayName) ?? 0) + 1);
	const used = new Map<string, number>();
	return people.map(({ discordId, displayName }) => {
		const number = (used.get(displayName) ?? 0) + 1;
		used.set(displayName, number);
		return {
			discordId, value: teammateValue(guildId, discordId),
			label: counts.get(displayName) === 1 ? displayName : `${displayName} (${number})`
		};
	});
}

function matchesLineup(state: BoardFilters['lineup'], confirmed: boolean, filled: number) {
	switch (state) {
		case 'forming': return !confirmed && filled > 0 && filled < 6;
		case 'last': return !confirmed && filled === 5;
		case 'full': return !confirmed && filled === 6;
		case 'confirmed': return confirmed;
		default: return true;
	}
}

export function scrimBoard(db: Db, options: {
	guildId: string;
	discordId: string;
	timeZone: string;
	now: number;
	available: ReadonlySet<number>;
	showAll: boolean;
	day: string | null;
	at: number;
	atWasRequested?: boolean;
	filters?: BoardFilters;
}) {
	const { guildId, discordId, timeZone, now, available, at } = options;
	const filters = options.filters ?? EMPTY_FILTERS;
	const members = boardMembers(db, guildId, now);
	const votes = boardVotes(db, guildId, now, members);
	const bookings = confirmedRosters(db, guildId, now);
	const teammates = teammateOptions([...members, ...[...bookings.values()].flat()], discordId, guildId);
	const selectedValues = new Set(filters.teammates);
	const selectedIds = teammates.filter(({ value }) => selectedValues.has(value)).map(({ discordId }) => discordId);
	const invalidTeammate = selectedIds.length !== selectedValues.size;
	const matchesPeople = (people: Named[]) => selectedIds.length
		? selectedIds.every((id) => people.some((person) => person.discordId === id))
		: people.some((person) => person.discordId !== discordId);
	const validAt = isCandidateStart(at, now);
	const showAll = options.showAll || (validAt && !available.has(at));
	const local = (start: number) => new Date(wallTime(timeZone, start * 1000)).toISOString();
	const playableAt = (start: number) => members.filter((member) => member.canPlay(start));
	const availableNonJoiners = (start: number, playable: typeof members) =>
		bookings.has(start) ? [] : playable.filter(({ discordId }) =>
			!votes.get(start)?.some((volunteer) => volunteer.discordId === discordId));
	const lineups = new Map([...votes].map(([start, volunteers]) => [start, selectLineup(volunteers)]));
	const choices = invalidTeammate ? [] : candidateStarts(now).flatMap((start) => {
		const fits = available.has(start);
		if (!showAll && !fits) return [];
		const playable = playableAt(start);
		if (playable.length < 6) return [];
		const mainRoles = roleCounts(playable.map(({ bestRole }) => ({ role: bestRole })));
		if (!SCRIM_ROLES.every((role) => mainRoles[role] >= 2)) return [];
		const stamp = local(start);
		const booked = bookings.get(start);
		const confirmed = booked !== undefined;
		const roster = booked ?? lineups.get(start) ?? [];
		const counts = roster.length ? roleCounts(roster) : emptyCounts;
		if (!matchesLineup(filters.lineup, confirmed, roster.length)) return [];
		if (filters.vacancy && (confirmed || counts[filters.vacancy] >= 2)) return [];
		if (!withinHours(Number(stamp.slice(11, 13)), filters)) return [];
		const joined = booked ?? votes.get(start) ?? [];
		const player = filters.player;
		const matched = (player === 'seated' && matchesPeople(roster)) ||
			(player === 'joined' && matchesPeople(joined)) ||
			(player === 'available' && matchesPeople(availableNonJoiners(start, playable))) ||
			(player === 'any' && (!selectedIds.length || matchesPeople([...joined, ...availableNonJoiners(start, playable)])));
		if (!matched) return [];
		return [{
			start, day: stamp.slice(0, 10), localClock: stamp.slice(11, 16), fits, confirmed,
			filled: roster.length, counts, mainRoles, ready: fullTeam(roster),
			waiting: confirmed ? 0 : joined.length - roster.length,
			joined: joined.some((person) => person.discordId === discordId),
			myRole: roster.find((person) => person.discordId === discordId)?.role ?? null
		}];
	});
	const days = [...new Set(choices.map((choice) => choice.day))];
	const requested = validAt ? local(at).slice(0, 10) : options.day;
	const selectedDay = requested && days.includes(requested) ? requested : days[0] ?? null;
	const opponents = opponentSnapshot(db, now);
	const daily = choices.filter(({ day }) => day === selectedDay);
	const times = daily.map((choice) => ({ ...choice, opponents: opponents.get(choice.start) ?? [] }));
	const selected = times.find(({ start }) => start === at) ??
		times.filter(({ confirmed, filled }) => !confirmed && filled > 0 && filled < 6).sort((a, b) => b.filled - a.filled)[0] ??
		times.find(({ confirmed, ready }) => !confirmed && !ready) ?? times[0];
	const details = selected && (() => {
		const { start, confirmed } = selected;
		const roster = bookings.get(start) ?? lineups.get(start) ?? [];
		const labels = new Map(teammates.map(({ discordId, label }) => [discordId, label]));
		const person = ({ displayName, discordId: id }: Named) => ({ name: labels.get(id) ?? displayName, self: id === discordId });
		return {
			seated: roster.map((player) => ({ ...person(player), role: player.role })),
			waiting: confirmed ? [] : (votes.get(start) ?? [])
				.filter(({ discordId }) => !roster.some((player) => player.discordId === discordId)).map(person),
			available: availableNonJoiners(start, playableAt(start)).filter(({ discordId: id }) => id !== discordId).map(person)
		};
	})();
	return {
		days, selectedDay, times, selected, details, matchCount: choices.length,
		teammates: teammates.map(({ value, label }) => ({ value, label })),
		invalidTeammate, showAll,
		outsideHours: validAt && !available.has(at) && !options.showAll,
		invalidStart: (options.atWasRequested ?? Number.isFinite(at)) && !validAt
	};
}

/**
 * Every upcoming start somebody on the team could play, as counts by main role: the viewer's
 * teammates apart from the viewer. It carries no names, so it can describe times that cannot
 * yet field a full team.
 */
export function teamSky(db: Db, options: { guildId: string; discordId: string; now: number }) {
	const { guildId, discordId, now } = options;
	const members = boardMembers(db, guildId, now);
	const votes = boardVotes(db, guildId, now, members);
	const bookings = confirmedRosters(db, guildId, now);
	const self = members.find((member) => member.discordId === discordId);
	const others = members.filter((member) => member !== self);
	const slots = candidateStarts(now).flatMap((start) => {
		const counts = roleCounts(
			others.filter((member) => member.canPlay(start)).map(({ bestRole }) => ({ role: bestRole }))
		);
		const booked = bookings.get(start);
		const volunteers = votes.get(start) ?? [];
		const filled = booked ? booked.length : volunteers.length ? selectLineup(volunteers).length : 0;
		const slot = {
			start,
			others: SCRIM_ROLES.map((role) => counts[role]),
			me: self?.canPlay(start) ?? false,
			filled,
			confirmed: booked !== undefined,
			joined: (booked ?? volunteers).some((person) => person.discordId === discordId)
		};
		return slot.me || slot.filled || slot.confirmed || slot.others.some(Boolean) ? [slot] : [];
	});
	const roster = roleCounts(members.map(({ bestRole }) => ({ role: bestRole })));
	return { viewer: self?.bestRole ?? null, roster, slots };
}

/** The team's full but unconfirmed times. */
export function readyTimes(db: Db, guildId: string, now: number) {
	const opponents = opponentSnapshot(db, now);
	const booked = new Set(publicBookings(db, guildId, now).map(({ startsAt }) => startsAt));
	return votedStarts(db, guildId, now)
		.filter((start) => isCandidateStart(start, now) && !booked.has(start))
		.flatMap((start) => {
			const lineup = selectLineup(volunteersAt(db, guildId, start));
			if (!fullTeam(lineup)) return [];
			return [{
				start, lineupKey: lineupKey(lineup),
				players: lineup.map(({ displayName, role }) => ({ displayName, role })),
				opponents: opponents.get(start) ?? []
			}];
		});
}
