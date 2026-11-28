import { availabilityIntervals, type Block } from '../../../../availability.ts';
import {
	DAY_SECONDS, HORIZON_SECONDS, SCRIM_GAME, SCRIM_ROLES, SESSION_SECONDS, SLOT_SECONDS, type ScrimRole
} from '../../../../scrims.ts';
import type { Db } from '../../../db/index.ts';
import type { Volunteer } from './lineup.ts';

const role = (value: string | null): ScrimRole | null =>
	SCRIM_ROLES.find((role) => role === value) ?? null;

type ProfileRow = Omit<Volunteer, 'bestRole' | 'secondRole'> & {
	bestRole: string;
	secondRole: string | null;
	timeZone: string;
};

const ELIGIBLE = `
	SELECT m.discord_id AS discordId, m.display_name AS displayName,
		p.best_role AS bestRole, p.second_role AS secondRole, p.time_zone AS timeZone
	FROM profiles p JOIN members m USING (discord_id)
	JOIN applications a ON a.discord_id = p.discord_id AND a.game = p.game
	WHERE p.game = @game AND a.status = 'accepted' AND p.account_uid = a.account_uid
		AND length(p.account_name) > 0`;

function player(row: ProfileRow): (Volunteer & { timeZone: string }) | undefined {
	const bestRole = role(row.bestRole);
	if (!bestRole) return;
	const secondRole = row.secondRole === bestRole ? null : role(row.secondRole);
	return { ...row, bestRole, secondRole };
}

export function eligibleMember(db: Db, discordId: string) {
	const row = db.prepare(ELIGIBLE + ' AND p.discord_id = @discordId')
		.get({ game: SCRIM_GAME, discordId }) as ProfileRow | undefined;
	return row && player(row);
}

export function volunteersAt(db: Db, start: number): Volunteer[] {
	const rows = db.prepare(ELIGIBLE + `
		AND EXISTS (SELECT 1 FROM host_votes v WHERE v.game = p.game
			AND v.discord_id = p.discord_id AND v.starts_at = @start)
		ORDER BY (SELECT created_at FROM host_votes WHERE game = p.game
			AND discord_id = p.discord_id AND starts_at = @start), p.discord_id
	`).all({ game: SCRIM_GAME, start }) as ProfileRow[];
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

export function availableNonJoiners(db: Db, start: number, now: number): string[] {
	const rows = db.prepare(ELIGIBLE + `
		AND NOT EXISTS (SELECT 1 FROM host_votes v WHERE v.game = p.game
			AND v.discord_id = p.discord_id AND v.starts_at = @start)
		ORDER BY m.discord_id
	`).all({ game: SCRIM_GAME, start }) as ProfileRow[];
	return rows.filter((row) => player(row) &&
		availableStarts(memberBlocks(db, row.discordId), row.timeZone, now).has(start))
		.map(({ discordId }) => discordId);
}
