import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import type { SignupInput } from '../src/lib/server/forms/signup.ts';
import { getProfile, saveProfile } from '../src/lib/server/profiles/store.ts';
import { upsertMember } from '../src/lib/server/web/members.ts';

const ME = '100000000000000001';
const OTHER = '100000000000000002';
const GAME = 'marvel-rivals';

let folder: string;
let db: Db;
beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'esports-profiles-'));
	db = openDatabase(join(folder, 'db.sqlite3'));
	for (const id of [ME, OTHER]) {
		upsertMember(db, { id, username: 'p', displayName: 'P', avatar: null }, 1);
	}
});
afterEach(() => {
	db.close();
	rmSync(folder, { recursive: true, force: true });
});

const input = (changes: Partial<SignupInput> = {}): SignupInput => ({
	account: { uid: '555', name: 'Player' },
	timeZone: 'America/New_York',
	bestRole: 'vanguard',
	secondRole: null,
	availability: [
		{ day: 0, start: 1140, end: 1260 },
		{ day: 4, start: 1320, end: 1560 }
	],
	answers: {},
	...changes
});
const save = (changes: Partial<SignupInput> = {}, nowS = 100, discordId = ME) =>
	saveProfile(db, { discordId, game: GAME, input: input(changes) }, nowS);
const dump = () =>
	['profiles', 'availability'].map((table) =>
		db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2, 3`).all()
	);

describe('a new profile', () => {
	test('saves the answers and the times together', () => {
		expect(getProfile(db, ME, GAME)).toBeNull();
		expect(save()).toEqual({ ok: true });
		expect(getProfile(db, ME, GAME)).toEqual({
			accountUid: '555',
			accountName: 'Player',
			timeZone: 'America/New_York',
			bestRole: 'vanguard',
			secondRole: null,
			answers: {},
			availability: input().availability,
			updatedAt: 100
		});
	});

	test('replaces every answer on the next save', () => {
		save();
		const changes = {
			account: { uid: '777', name: 'Renamed' },
			secondRole: 'duelist',
			availability: [{ day: 6, start: 600, end: 720 }],
			answers: { mic: 'Yes' }
		};
		expect(save(changes, 150)).toEqual({ ok: true });
		expect(getProfile(db, ME, GAME)).toMatchObject({
			accountName: 'Renamed',
			secondRole: 'duelist',
			answers: { mic: 'Yes' },
			availability: changes.availability,
			updatedAt: 150
		});
	});
});

describe('one game account per Discord account', () => {
	test('refuses an account someone else saved, keeping the old answers', () => {
		save({}, 100, OTHER);
		expect(save()).toEqual({ ok: false, reason: 'account_taken' });
		expect(getProfile(db, ME, GAME)).toBeNull();
		save({ account: { uid: '777', name: 'Mine' } });
		const before = dump();
		expect(save({ bestRole: 'duelist' })).toEqual({ ok: false, reason: 'account_taken' });
		expect(dump()).toEqual(before);
	});

	test('lets someone take an account that was given up', () => {
		save({}, 100, OTHER);
		save({ account: { uid: '777', name: 'Moved' } }, 100, OTHER);
		expect(save()).toEqual({ ok: true });
	});
});

describe('a member who is gone', () => {
	test('cannot save, and nothing is left behind', () => {
		db.prepare('DELETE FROM members WHERE discord_id=?').run(ME);
		expect(save()).toEqual({ ok: false, reason: 'unknown_member' });
		expect(dump()).toEqual([[], []]);
	});
});
