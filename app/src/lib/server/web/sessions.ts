/** Server-side login sessions. The cookie holds a random token; only its hash is stored. */
import { createHash, randomBytes } from 'node:crypto';
import type { Db } from '../db/index.ts';

export const SESSION_SECONDS = 30 * 86400;
const RENEW_BELOW = SESSION_SECONDS / 2;

const hash = (token: string) => createHash('sha256').update(token).digest('hex');

export function createSession(db: Db, discordId: string, nowS: number): string {
	const token = randomBytes(32).toString('base64url');
	db.prepare('DELETE FROM web_sessions WHERE expires_at <= ?').run(nowS);
	db.prepare(
		'INSERT INTO web_sessions(token_hash, discord_id, created_at, expires_at) VALUES(?,?,?,?)'
	).run(hash(token), discordId, nowS, nowS + SESSION_SECONDS);
	return token;
}

export function readSession(
	db: Db,
	token: string,
	nowS: number
): { discordId: string; renewed: boolean } | null {
	const key = hash(token);
	const row = db
		.prepare('SELECT discord_id, expires_at FROM web_sessions WHERE token_hash=?')
		.get(key) as { discord_id: string; expires_at: number } | undefined;
	if (!row) return null;
	if (row.expires_at <= nowS) {
		deleteSession(db, token);
		return null;
	}
	const renewed = row.expires_at - nowS < RENEW_BELOW;
	if (renewed) {
		db.prepare('UPDATE web_sessions SET expires_at=? WHERE token_hash=?').run(
			nowS + SESSION_SECONDS,
			key
		);
	}
	return { discordId: row.discord_id, renewed };
}

export function deleteSession(db: Db, token: string): void {
	db.prepare('DELETE FROM web_sessions WHERE token_hash=?').run(hash(token));
}
