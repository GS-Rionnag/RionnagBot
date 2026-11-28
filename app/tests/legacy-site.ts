/** The retired single-server site database, which the rebuild tool resets before cutover. */
import Database from 'better-sqlite3';
import { readFileSync } from 'node:fs';
import type { Db } from '../src/lib/server/db/index.ts';

export const NOW = Date.parse('2026-11-28T18:00:00Z') / 1000;
export const START = NOW + 1800;
export const SITE_OWNER = '100000000000000099';

const GAME = 'marvel-rivals';

export function openLegacySite(path: string): Db {
	const db = new Database(path);
	db.pragma('journal_mode = WAL');
	db.pragma('foreign_keys = ON');
	if (db.pragma('user_version', { simple: true }) === 0) {
		db.exec(readFileSync(new URL('./fixtures/legacy-site.sql', import.meta.url), 'utf8'));
		db.pragma('user_version = 5');
	}
	return db;
}

/** A member with a profile and an accepted application. Returns their Discord ID. */
export function addLegacyPlayer(db: Db, index: number): string {
	const id = String(100000000000000000n + BigInt(index));
	db.prepare(
		`INSERT INTO members(discord_id, username, display_name, created_at, updated_at)
		VALUES (?, ?, ?, ?, ?)`
	).run(id, `player${index}`, `Player ${index}`, NOW, NOW);
	db.prepare(
		`INSERT INTO profiles(discord_id, game, account_uid, account_name, time_zone, best_role,
			second_role, updated_at) VALUES (?, ?, ?, ?, 'UTC', 'vanguard', NULL, ?)`
	).run(id, GAME, String(index), `Account ${index}`, NOW);
	db.prepare(
		`INSERT INTO applications(discord_id, game, status, account_uid, submitted_at, updated_at)
		VALUES (?, ?, 'accepted', ?, ?, ?)`
	).run(id, GAME, String(index), NOW, NOW);
	return id;
}

/** Six players who all said they can play at START. */
export function readyLegacyTeam(db: Db): string[] {
	const ids = Array.from({ length: 6 }, (_, index) => addLegacyPlayer(db, index + 1));
	const vote = db.prepare(
		'INSERT INTO host_votes(game, starts_at, discord_id, created_at) VALUES (?, ?, ?, ?)'
	);
	for (const id of ids) vote.run(GAME, START, id, NOW);
	return ids;
}
