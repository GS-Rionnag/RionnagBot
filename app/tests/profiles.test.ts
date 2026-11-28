import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import type { SignupInput } from '../src/lib/server/forms/signup.ts';
import {
	getApplication,
	getProfile,
	saveSignup,
	type ApplicationStatus
} from '../src/lib/server/profiles/store.ts';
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
const save = (
	expectedStatus: ApplicationStatus | 'none',
	changes: Partial<SignupInput> = {},
	nowS = 100,
	discordId = ME
) => saveSignup(db, { discordId, game: GAME, expectedStatus, input: input(changes) }, nowS);
const decide = (status: ApplicationStatus, discordId = ME) =>
	db
		.prepare(
			`UPDATE applications SET status=?, decided_at=200, decided_by='9',
			review_channel_id='7', review_message_id='8' WHERE discord_id=?`
		)
		.run(status, discordId);
const dump = () =>
	['profiles', 'applications', 'availability'].map((table) =>
		db.prepare(`SELECT * FROM ${table} ORDER BY 1, 2, 3`).all()
	);

describe('a new sign-up', () => {
	test('saves the profile, the times and a pending application together', () => {
		expect(getProfile(db, ME, GAME)).toBeNull();
		expect(getApplication(db, ME, GAME)).toBeNull();
		expect(save('none')).toEqual({ ok: true, outcome: 'applied' });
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
		expect(getApplication(db, ME, GAME)).toMatchObject({
			status: 'pending',
			accountUid: '555',
			submittedAt: 100,
			updatedAt: 100,
			decidedAt: null
		});
	});
});

describe('editing', () => {
	test('replaces the answers and keeps a pending application pending', () => {
		save('none');
		const changes = {
			account: { uid: '777', name: 'Renamed' },
			secondRole: 'duelist',
			availability: [{ day: 6, start: 600, end: 720 }],
			answers: { mic: 'Yes' }
		};
		expect(save('pending', changes, 150)).toEqual({ ok: true, outcome: 'updated' });
		expect(getProfile(db, ME, GAME)).toMatchObject({
			accountName: 'Renamed',
			secondRole: 'duelist',
			answers: { mic: 'Yes' },
			availability: changes.availability
		});
		expect(getApplication(db, ME, GAME)).toMatchObject({
			status: 'pending',
			accountUid: '777',
			submittedAt: 100,
			updatedAt: 150
		});
	});

	test('keeps an accepted member accepted and their account in step', () => {
		save('none');
		decide('accepted');
		expect(save('accepted', { account: { uid: '777', name: 'New' } }, 300)).toEqual({
			ok: true,
			outcome: 'updated'
		});
		expect(getApplication(db, ME, GAME)).toMatchObject({
			status: 'accepted',
			accountUid: '777',
			decidedAt: 200
		});
		expect(getProfile(db, ME, GAME)?.accountUid).toBe('777');
	});

	test('lets a rejected member apply again as a fresh application', () => {
		save('none');
		decide('rejected');
		expect(save('rejected', {}, 300)).toEqual({ ok: true, outcome: 'applied' });
		expect(getApplication(db, ME, GAME)).toMatchObject({
			status: 'pending',
			submittedAt: 300,
			decidedAt: null
		});
		expect(
			db
				.prepare('SELECT decided_by, review_channel_id, review_message_id FROM applications')
				.get()
		).toEqual({ decided_by: null, review_channel_id: null, review_message_id: null });
	});

	test('refuses when a manager decided while the form was open', () => {
		save('none');
		decide('rejected');
		const before = dump();
		for (const stale of ['pending', 'none', 'accepted'] as const) {
			expect(save(stale, { bestRole: 'duelist' }, 300)).toEqual({
				ok: false,
				reason: 'status_changed'
			});
		}
		expect(dump()).toEqual(before);
	});
});

describe('one game account per member', () => {
	test('refuses an account another pending or accepted member uses', () => {
		save('none', {}, 100, OTHER);
		for (const status of ['pending', 'accepted'] as const) {
			decide(status, OTHER);
			expect(save('none')).toEqual({ ok: false, reason: 'account_taken' });
		}
		expect(getProfile(db, ME, GAME)).toBeNull();
		expect(getApplication(db, ME, GAME)).toBeNull();
	});

	test('keeps the old answers when an edit picks a taken account', () => {
		save('none');
		save('none', { account: { uid: '777', name: 'Theirs' } }, 100, OTHER);
		const before = dump();
		expect(save('pending', { account: { uid: '777', name: 'Theirs' } })).toEqual({
			ok: false,
			reason: 'account_taken'
		});
		expect(dump()).toEqual(before);
	});

	test('counts each saved change so an out-of-date review button can be told apart', () => {
		save('none');
		const revision = () => db.prepare('SELECT revision FROM applications').pluck().get();
		expect(revision()).toBe(1);
		save('pending', {}, 100);
		save('pending', {}, 100);
		expect(revision()).toBe(3);
		expect(getApplication(db, ME, GAME)).toMatchObject({ revision: 3 });
	});

	test('applying again replaces the review post and drops an unsent role grant', () => {
		save('none');
		decide('rejected');
		db.prepare("UPDATE applications SET role_pending=1, review_state='rejected'").run();
		save('rejected', {}, 300);
		expect(db.prepare(`SELECT revision, review_state, role_pending, review_message_id
			FROM applications`).get()).toEqual({
			revision: 2, review_state: null, role_pending: 0, review_message_id: null
		});
		expect(db.prepare('SELECT message_id FROM discord_trash').pluck().all()).toEqual(['8']);
	});

	test('is not blocked by a rejected application', () => {
		save('none', {}, 100, OTHER);
		decide('rejected', OTHER);
		expect(save('none')).toEqual({ ok: true, outcome: 'applied' });
	});
});

describe('a member who is gone', () => {
	test('cannot save, and nothing is left behind', () => {
		db.prepare('DELETE FROM members WHERE discord_id=?').run(ME);
		expect(save('none')).toEqual({ ok: false, reason: 'not_member' });
		expect(dump()).toEqual([[], [], []]);
	});
});
