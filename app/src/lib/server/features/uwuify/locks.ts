/** Who is uwu locked: member IDs per server and nothing else. */
import type { Db } from '../../db/index.ts';

export interface UwuLocks {
	has(guildId: string, userId: string): boolean;
	set(guildId: string, userId: string, locked: boolean): void;
}

export function createUwuLocks(db: Db): UwuLocks {
	const find = db.prepare('SELECT 1 FROM uwu_locks WHERE guild_id = ? AND user_id = ?');
	const add = db.prepare('INSERT INTO uwu_locks VALUES (?, ?) ON CONFLICT DO NOTHING');
	const remove = db.prepare('DELETE FROM uwu_locks WHERE guild_id = ? AND user_id = ?');
	return {
		has: (guildId, userId) => find.get(guildId, userId) !== undefined,
		set(guildId, userId, locked) {
			(locked ? add : remove).run(guildId, userId);
		}
	};
}
