/**
 * Who is uwu locked: member IDs and nothing else, in The Third Eye's own file.
 *
 * The first open copies the IDs from the Python bot's `locks.sqlite3`, which is only ever read.
 * That happens once, so a member unlocked here can never be locked again by an old row.
 */
import Database from 'better-sqlite3';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

export interface Locks {
	has(userId: string): boolean;
	set(userId: string, locked: boolean): void;
	close(): void;
}

function oldLocks(path: string): string[] {
	if (!existsSync(path)) return [];
	const old = new Database(path, { readonly: true, fileMustExist: true });
	try {
		// As text: Discord IDs are too large for a JavaScript number.
		return old.prepare('SELECT CAST(user_id AS TEXT) FROM locks').pluck().all() as string[];
	} finally {
		old.close();
	}
}

export function openLocks(dir: string): Locks {
	mkdirSync(dir, { recursive: true });
	const db = new Database(join(dir, 'uwu-locks.sqlite3'));
	try {
		db.pragma('busy_timeout = 5000');
		db.transaction(() => {
			if (db.pragma('user_version', { simple: true }) !== 0) return;
			db.exec('CREATE TABLE locks (user_id TEXT PRIMARY KEY) STRICT');
			const add = db.prepare('INSERT INTO locks VALUES (?)');
			for (const id of oldLocks(join(dir, 'locks.sqlite3'))) add.run(id);
			db.pragma('user_version = 1');
		}).immediate();
		const locked = new Set(db.prepare('SELECT user_id FROM locks').pluck().all() as string[]);
		return {
			has: (userId) => locked.has(userId),
			set(userId, lock) {
				db.prepare(
					lock
						? 'INSERT INTO locks VALUES (?) ON CONFLICT DO NOTHING'
						: 'DELETE FROM locks WHERE user_id = ?'
				).run(userId);
				if (lock) locked.add(userId);
				else locked.delete(userId);
			},
			close: () => db.close()
		};
	} catch (error) {
		db.close();
		throw error;
	}
}
