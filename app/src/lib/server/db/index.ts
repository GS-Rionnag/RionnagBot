import Database from 'better-sqlite3';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { migrate } from './migrations.ts';

export type Db = Database.Database;

export function openDatabase(path: string): Db {
	mkdirSync(dirname(path), { recursive: true });
	const db = new Database(path);
	try {
		db.pragma('busy_timeout = 5000');
		db.pragma('journal_mode = WAL');
		db.pragma('synchronous = NORMAL');
		db.pragma('foreign_keys = ON');
		migrate(db);
	} catch (error) {
		db.close();
		throw error;
	}
	return db;
}
