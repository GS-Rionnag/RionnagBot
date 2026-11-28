/** Approval and execution for the full G8 member-site reset. */
import { createHash } from 'node:crypto';
import type { Db } from '../../../db/index.ts';

const memberTables = {
	members: 'discord_id',
	web_sessions: 'token_hash',
	profiles: 'discord_id, game',
	applications: 'id',
	availability: 'discord_id, game, day, start_minute',
	host_votes: 'game, starts_at, discord_id',
	scrim_sessions: 'id',
	session_players: 'session_id, discord_id',
	advert_queue: 'id',
	notifications: 'discord_id, subject',
	scrim_owner_events: 'id',
	scrim_advert_seen: 'starts_at, message_id'
} as const;

export interface SiteReset {
	scope: 'all-member-site-data';
	fingerprint: string;
	counts: Record<string, number>;
	applications: { id: number; revision: number }[];
	votes: { game: string; starts_at: number; discord_id: string }[];
	bookings: number[];
}

/** Call in a transaction so all tables in the manifest come from a single snapshot. */
export function planSiteReset(db: Db): SiteReset {
	const hash = createHash('sha256');
	const counts: Record<string, number> = {};
	for (const [table, order] of Object.entries(memberTables)) {
		hash.update(`${table}\n`);
		let count = 0;
		for (const row of db.prepare(`SELECT * FROM ${table} ORDER BY ${order}`).raw().iterate()) {
			hash.update(`${JSON.stringify(row)}\n`);
			count++;
		}
		counts[table] = count;
	}
	// The private review file includes identifiers. Answers and session hashes stay in SQLite.
	return {
		scope: 'all-member-site-data',
		fingerprint: hash.digest('hex'),
		counts,
		applications: db.prepare('SELECT id, revision FROM applications ORDER BY id')
			.all() as SiteReset['applications'],
		votes: db.prepare('SELECT game, starts_at, discord_id FROM host_votes ORDER BY game, starts_at, discord_id')
			.all() as SiteReset['votes'],
		bookings: db.prepare('SELECT id FROM scrim_sessions ORDER BY id')
			.pluck().all() as number[]
	};
}

/** The write lock covers the final comparison and the complete wipe. */
export function applySiteReset(db: Db, expected: SiteReset): boolean {
	return db.transaction(() => {
		const current = planSiteReset(db);
		if (current.fingerprint !== expected.fingerprint) return false;
		// Cascades wipe member and booking dependents. The existing triggers record the
		// bot's tracked Discord messages for cleanup after the app restarts.
		db.exec(`
			DELETE FROM scrim_sessions;
			DELETE FROM members;
			DELETE FROM scrim_owner_events;
			DELETE FROM scrim_advert_seen;
		`);
		return true;
	}).immediate();
}
