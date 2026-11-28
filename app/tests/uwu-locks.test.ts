/** Saved uwu locks: one list per server, in the main database. */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { createUwuLocks } from '../src/lib/server/features/uwuify/locks.ts';

/** Larger than JavaScript can hold as a number without losing digits. */
const FIRST = '1311111111111111111';
const SECOND = '1322222222222222223';
const GUILD = '200000000000000001';
const OTHER_GUILD = '200000000000000002';

let folder: string;
let db: Db;
beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'esports-uwu-'));
	db = openDatabase(join(folder, 'esports.sqlite3'));
});
afterEach(() => {
	db.close();
	rmSync(folder, { recursive: true, force: true });
});

describe('uwu locks', () => {
	test('start empty and survive a restart', () => {
		const locks = createUwuLocks(db);
		expect(locks.has(GUILD, FIRST)).toBe(false);
		locks.set(GUILD, FIRST, true);
		locks.set(GUILD, FIRST, true);
		expect(locks.has(GUILD, FIRST)).toBe(true);
		db.close();
		db = openDatabase(join(folder, 'esports.sqlite3'));
		const again = createUwuLocks(db);
		expect(again.has(GUILD, FIRST)).toBe(true);
		expect(again.has(GUILD, '1311111111111111112')).toBe(false);
	});

	test('lock a member in one server only', () => {
		const locks = createUwuLocks(db);
		locks.set(GUILD, FIRST, true);
		expect(locks.has(OTHER_GUILD, FIRST)).toBe(false);
		locks.set(OTHER_GUILD, FIRST, true);
		locks.set(GUILD, SECOND, true);
		locks.set(OTHER_GUILD, FIRST, false);
		expect([
			locks.has(GUILD, FIRST), locks.has(GUILD, SECOND), locks.has(OTHER_GUILD, FIRST)
		]).toEqual([true, true, false]);
	});
});
