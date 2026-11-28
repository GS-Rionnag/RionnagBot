import { candidateStarts, isCandidateStart } from '../../../scrims.ts';
import { wallTime } from '../../../time.ts';
import type { Db } from '../../db/index.ts';
import { lineupKey, publicBookings, votedStarts } from './booking.ts';
import { volunteersAt } from './eligibility.ts';
import { fullTeam, roleCounts, selectLineup, type Player } from './lineup.ts';
import { opponentSnapshot } from './opponents.ts';

const dayOf = (start: number, zone: string) =>
	new Date(wallTime(zone, start * 1000)).toISOString().slice(0, 10);

export function scrimBoard(db: Db, options: {
	guildId: string;
	discordId: string;
	timeZone: string;
	now: number;
	available: ReadonlySet<number>;
	showAll: boolean;
	day: string | null;
	at: number;
}) {
	const { guildId, discordId, timeZone, now, available, showAll, at } = options;
	const votes = new Set(votedStarts(db, guildId, now));
	const bookings = new Map<number, Pick<Player, 'role'>[]>();
	for (const { startsAt, role } of publicBookings(db, guildId, now)) {
		const roster = bookings.get(startsAt) ?? [];
		if (role) roster.push({ role });
		bookings.set(startsAt, roster);
	}
	const day = isCandidateStart(at, now) ? dayOf(at, timeZone) : options.day;
	const choices = candidateStarts(now)
		.filter((start) => showAll || available.has(start))
		.map((start) => ({ start, day: dayOf(start, timeZone), fits: available.has(start) }));
	const days = [...new Set(choices.map((choice) => choice.day))];
	const selectedDay = day && days.includes(day) ? day : days[0] ?? null;
	const opponents = opponentSnapshot(db, now);
	return {
		days,
		selectedDay,
		times: choices.filter(({ day }) => day === selectedDay).map(({ start, fits }) => {
			const booked = bookings.get(start);
			const volunteers = votes.has(start) ? volunteersAt(db, guildId, start) : [];
			const lineup = selectLineup(volunteers);
			const myRole = lineup.find((player) => player.discordId === discordId)?.role ?? null;
			const joined = volunteers.some((player) => player.discordId === discordId);
			const roster = booked ?? lineup;
			return {
				start, fits, myRole, joined, confirmed: Boolean(booked),
				filled: roster.length, counts: roleCounts(roster), ready: fullTeam(roster),
				waiting: volunteers.length - lineup.length, opponents: opponents.get(start) ?? []
			};
		})
	};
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
