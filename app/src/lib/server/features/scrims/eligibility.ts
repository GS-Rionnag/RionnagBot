import { availabilityIntervals, type Block } from '../../../availability.ts';
import {
	DAY_SECONDS, HORIZON_SECONDS, SCRIM_GAME, SCRIM_ROLES, SESSION_SECONDS, SLOT_SECONDS, type ScrimRole
} from '../../../scrims.ts';
import type { Db } from '../../db/index.ts';
import type { Volunteer } from './lineup.ts';

const role = (value: string | null): ScrimRole | null =>
	SCRIM_ROLES.find((role) => role === value) ?? null;

type ProfileRow = Omit<Volunteer, 'bestRole' | 'secondRole'> & {
	bestRole: string;
	secondRole: string | null;
	timeZone: string;
};

/** Everyone on the team, whatever their tier, whose profile names a game account. */
const ELIGIBLE = `
	SELECT m.discord_id AS discordId, m.display_name AS displayName,
		p.best_role AS bestRole, p.second_role AS secondRole, p.time_zone AS timeZone
	FROM team_members t JOIN members m USING (discord_id)
	JOIN profiles p ON p.discord_id = t.discord_id AND p.game = @game
	WHERE t.guild_id = @guildId AND length(p.account_uid) > 0 AND length(p.account_name) > 0`;

function player(row: ProfileRow): (Volunteer & { timeZone: string }) | undefined {
	const bestRole = role(row.bestRole);
	if (!bestRole) return;
	const secondRole = row.secondRole === bestRole ? null : role(row.secondRole);
	return { ...row, bestRole, secondRole };
}

export function eligibleMember(db: Db, guildId: string, discordId: string) {
	const row = db.prepare(ELIGIBLE + ' AND t.discord_id = @discordId')
		.get({ game: SCRIM_GAME, guildId, discordId }) as ProfileRow | undefined;
	return row && player(row);
}

export function volunteersAt(db: Db, guildId: string, start: number): Volunteer[] {
	const rows = db.prepare(ELIGIBLE + `
		AND EXISTS (SELECT 1 FROM host_votes v WHERE v.guild_id = t.guild_id
			AND v.discord_id = t.discord_id AND v.starts_at = @start)
		ORDER BY (SELECT created_at FROM host_votes WHERE guild_id = t.guild_id
			AND discord_id = t.discord_id AND starts_at = @start), t.discord_id
	`).all({ game: SCRIM_GAME, guildId, start }) as ProfileRow[];
	return rows.map(player).filter((volunteer) => volunteer !== undefined);
}

function memberBlocks(db: Db, discordId: string): Block[] {
	return db.prepare(`SELECT day, start_minute AS start, end_minute AS "end"
		FROM availability WHERE game = ? AND discord_id = ? ORDER BY day, start_minute`)
		.all(SCRIM_GAME, discordId) as Block[];
}

const scheduleCache = new Map<string, ReadonlySet<number>>();
let cacheDay = -1;

export function availableStarts(blocks: readonly Block[], timeZone: string, now: number): ReadonlySet<number> {
	const day = Math.floor(now / DAY_SECONDS) * DAY_SECONDS;
	if (cacheDay !== day) {
		scheduleCache.clear();
		cacheDay = day;
	}
	const key = JSON.stringify([timeZone, blocks]);
	const cached = scheduleCache.get(key);
	if (cached) return cached;

	const starts = new Set<number>();
	const until = day + DAY_SECONDS + HORIZON_SECONDS;
	for (const [from, to] of availabilityIntervals(blocks, timeZone, day, until + SESSION_SECONDS)) {
		const first = Math.ceil(from / SLOT_SECONDS) * SLOT_SECONDS;
		for (let start = first; start < until && start + SESSION_SECONDS <= to; start += SLOT_SECONDS) {
			starts.add(start);
		}
	}
	if (scheduleCache.size >= 256) scheduleCache.clear();
	scheduleCache.set(key, starts);
	return starts;
}

export function availableNonJoiners(db: Db, guildId: string, start: number, now: number): string[] {
	const rows = db.prepare(ELIGIBLE + `
		AND NOT EXISTS (SELECT 1 FROM host_votes v WHERE v.guild_id = t.guild_id
			AND v.discord_id = t.discord_id AND v.starts_at = @start)
		ORDER BY m.discord_id
	`).all({ game: SCRIM_GAME, guildId, start }) as ProfileRow[];
	return rows.filter((row) => player(row) &&
		availableStarts(memberBlocks(db, row.discordId), row.timeZone, now).has(start))
		.map(({ discordId }) => discordId);
}

/** The board uses the same eligibility and hour math as notification audiences. */
export function boardMembers(db: Db, guildId: string, now: number) {
	const rows = db.prepare(ELIGIBLE).all({ game: SCRIM_GAME, guildId }) as ProfileRow[];
	const blocks = new Map<string, Block[]>();
	for (const { discordId, ...block } of db.prepare(`
		SELECT a.discord_id AS discordId, day, start_minute AS start, end_minute AS "end"
		FROM availability a JOIN team_members t USING (discord_id)
		WHERE t.guild_id = ? AND a.game = ? ORDER BY discordId, day, start
	`).all(guildId, SCRIM_GAME) as (Block & { discordId: string })[]) {
		const list = blocks.get(discordId) ?? [];
		list.push(block);
		blocks.set(discordId, list);
	}
	type Booking = { guildId: string; start: number; end: number };
	const busy = new Map<string, Booking[]>();
	for (const { discordId, ...interval } of db.prepare(`
		SELECT p.discord_id AS discordId, s.guild_id AS guildId, s.starts_at AS start, s.ends_at AS "end"
		FROM session_players p JOIN scrim_sessions s ON s.id=p.session_id
		JOIN team_members t ON t.discord_id=p.discord_id
		WHERE t.guild_id=? AND p.status='playing' AND s.status='confirmed'
			AND s.ends_at>? AND s.starts_at<?
	`).all(guildId, now, now + HORIZON_SECONDS + SESSION_SECONDS) as (Booking & { discordId: string })[]) {
		const list = busy.get(discordId) ?? [];
		list.push(interval);
		busy.set(discordId, list);
	}
	return rows.flatMap((row) => {
		const member = player(row);
		if (!member) return [];
		const hours = blocks.get(row.discordId) ?? [];
		const starts = hours.length ? availableStarts(hours, row.timeZone, now) : new Set<number>();
		const bookings = busy.get(row.discordId) ?? [];
		return [{
			...member,
			canPlay: (start: number) => starts.has(start) && !bookings.some(
				(booking) => !(booking.guildId === guildId && booking.start === start) &&
					booking.start < start + SESSION_SECONDS && start < booking.end
			)
		}];
	});
}
