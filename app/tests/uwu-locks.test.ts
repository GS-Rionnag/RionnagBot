/** Saved uwu locks: carried over once from the Python bot's file, which is never changed. */
import Database from 'better-sqlite3';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { openLocks, type Locks } from '../src/lib/server/servers/third_eye/locks.ts';

/** Larger than JavaScript can hold as a number without losing digits. */
const FIRST = '1311111111111111111';
const SECOND = '1322222222222222223';

let folder: string;
const opened: Locks[] = [];
beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'third-eye-'));
});
afterEach(() => {
	for (const locks of opened.splice(0)) locks.close();
	rmSync(folder, { recursive: true, force: true });
});

const open = (dir = folder) => {
	const locks = openLocks(dir);
	opened.push(locks);
	return locks;
};
const reopen = () => {
	for (const locks of opened.splice(0)) locks.close();
	return open();
};
const old = () => join(folder, 'locks.sqlite3');

/** The table exactly as the Python bot made it. */
function oldDatabase(...ids: string[]) {
	const db = new Database(old());
	db.exec('CREATE TABLE IF NOT EXISTS locks (user_id INTEGER PRIMARY KEY)');
	for (const id of ids) db.prepare('INSERT INTO locks VALUES (?)').run(BigInt(id));
	db.close();
}

describe('uwu locks', () => {
	test('start empty and survive a restart', () => {
		const locks = open(join(folder, 'new', 'third_eye'));
		expect(locks.has(FIRST)).toBe(false);
		locks.set(FIRST, true);
		locks.set(FIRST, true);
		expect(locks.has(FIRST)).toBe(true);
		locks.close();
		opened.length = 0;
		expect(open(join(folder, 'new', 'third_eye')).has(FIRST)).toBe(true);
	});

	test('copy only the locked user IDs, exactly, into a new file', () => {
		oldDatabase(FIRST, SECOND);
		const before = readFileSync(old());
		const locks = open();
		expect([locks.has(FIRST), locks.has(SECOND), locks.has('1311111111111111112')])
			.toEqual([true, true, false]);
		locks.set(SECOND, false);
		expect(readFileSync(old()).equals(before)).toBe(true);
		expect(readdirSync(folder).sort()).toEqual(['locks.sqlite3', 'uwu-locks.sqlite3']);
		const copy = new Database(join(folder, 'uwu-locks.sqlite3'), { readonly: true });
		expect(copy.prepare('SELECT * FROM locks').all()).toEqual([{ user_id: FIRST }]);
		copy.close();
	});

	test('never bring back a member who was unlocked afterwards', () => {
		oldDatabase(FIRST);
		open().set(FIRST, false);
		oldDatabase(SECOND);
		const locks = reopen();
		expect([locks.has(FIRST), locks.has(SECOND)]).toEqual([false, false]);
	});

	test('do not mark a failed copy as done', () => {
		writeFileSync(old(), 'this is not a database, and is long enough to be rejected as one'.repeat(4));
		expect(() => openLocks(folder)).toThrow();
		rmSync(old());
		oldDatabase(FIRST);
		expect(open().has(FIRST)).toBe(true);
	});

	test('never create the old file', () => {
		open();
		expect(existsSync(old())).toBe(false);
	});
});
