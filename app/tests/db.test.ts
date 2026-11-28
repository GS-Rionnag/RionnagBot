import Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { migrate, MIGRATIONS } from '../src/lib/server/db/migrations.ts';

let folder: string;
let path: string;
const open: Db[] = [];

beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'esports-db-'));
	path = join(folder, 'servers', 'rionnag', 'esports.sqlite3');
});
afterEach(() => {
	for (const db of open.splice(0)) if (db.open) db.close();
	rmSync(folder, { recursive: true, force: true });
});

function database(): Db {
	const db = openDatabase(path);
	open.push(db);
	return db;
}

const insert = (db: Db, table: string, row: Record<string, unknown>) => {
	const keys = Object.keys(row);
	return db
		.prepare(
			`INSERT INTO ${table}(${keys.join(',')}) VALUES(${keys.map((key) => `@${key}`).join(',')})`
		)
		.run(row);
};
const count = (db: Db, table: string) =>
	db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get() as number;

const member = (db: Db, id = '100000000000000001') => {
	insert(db, 'members', {
		discord_id: id,
		username: 'player',
		display_name: 'Player',
		created_at: 1,
		updated_at: 1
	});
	return id;
};
const application = (discord_id: string, status: string, account_uid = '555') => ({
	discord_id,
	game: 'marvel-rivals',
	status,
	account_uid,
	submitted_at: 1,
	updated_at: 1
});
const profile = (discord_id: string) => ({
	discord_id,
	game: 'marvel-rivals',
	account_uid: '555',
	account_name: 'Name',
	time_zone: 'America/New_York',
	best_role: 'vanguard',
	second_role: 'duelist',
	updated_at: 1
});
const block = (discord_id: string, start_minute: number, end_minute: number, day = 0) => ({
	discord_id,
	game: 'marvel-rivals',
	day,
	start_minute,
	end_minute
});
const session = (starts_at: number, status = 'confirmed') => ({
	game: 'marvel-rivals',
	starts_at,
	ends_at: starts_at + 7200,
	status,
	confirmed_by: '100000000000000009',
	confirmed_at: 1
});

describe('openDatabase', () => {
	test('creates the file with WAL, foreign keys and every table', () => {
		const db = database();
		expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
		expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
		expect(db.pragma('busy_timeout', { simple: true })).toBe(5000);
		expect(db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
		const tables = db
			.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
			.pluck()
			.all();
		expect(tables.sort()).toEqual(
			[
				'advert_queue',
				'applications',
				'availability',
				'discord_trash',
				'feed_history',
				'feed_messages',
				'feed_offers',
				'host_votes',
				'members',
				'notifications',
				'profiles',
				'scrim_advert_seen',
				'scrim_feed_revision',
				'scrim_owner_events',
				'scrim_sessions',
				'session_players',
				'web_sessions'
			].sort()
		);
	});

	test('keeps data and version when reopened', () => {
		const first = database();
		member(first);
		first.close();
		const again = database();
		expect(count(again, 'members')).toBe(1);
		expect(again.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
	});
});

describe('migrate', () => {
	test('makes the second role optional without losing profiles or times', () => {
		mkdirSync(dirname(path), { recursive: true });
		const db = new Database(path);
		open.push(db);
		db.pragma('foreign_keys = ON');
		migrate(db, MIGRATIONS.slice(0, 1));
		const id = member(db);
		insert(db, 'profiles', profile(id));
		insert(db, 'availability', block(id, 600, 660));

		migrate(db);

		expect(db.prepare('SELECT second_role FROM profiles').pluck().get()).toBe('duelist');
		expect(count(db, 'availability')).toBe(1);
		db.prepare('UPDATE profiles SET second_role = NULL').run();
		expect(() => db.prepare('UPDATE profiles SET best_role = NULL').run()).toThrow(/NOT NULL/);
		expect(db.pragma('foreign_key_check')).toEqual([]);
	});

	test('adds scrim state without changing an existing booking or advert queue', () => {
		mkdirSync(dirname(path), { recursive: true });
		const db = new Database(path);
		open.push(db);
		db.pragma('foreign_keys = ON');
		migrate(db, MIGRATIONS.slice(0, 2));
		const id = insert(db, 'scrim_sessions', session(100)).lastInsertRowid;
		insert(db, 'advert_queue', {
			session_id: id, content: 'LFS', lineup: '{}', status: 'sending',
			requested_by: '1', requested_at: 1, updated_at: 2
		});
		migrate(db);
		expect(db.prepare('SELECT status, opponent_url FROM scrim_sessions').get())
			.toEqual({ status: 'confirmed', opponent_url: null });
		expect(db.prepare('SELECT status, updated_at FROM advert_queue').get())
			.toEqual({ status: 'sending', updated_at: 2 });
		expect(db.pragma('foreign_key_check')).toEqual([]);
	});

	test('adds review tracking to applications that already exist', () => {
		mkdirSync(dirname(path), { recursive: true });
		const db = new Database(path);
		open.push(db);
		db.pragma('foreign_keys = ON');
		migrate(db, MIGRATIONS.slice(0, 3));
		const id = member(db);
		insert(db, 'applications', application(id, 'pending'));
		migrate(db);
		expect(db.prepare('SELECT revision, review_state, role_pending FROM applications').get())
			.toEqual({ revision: 1, review_state: null, role_pending: 0 });
		expect(db.pragma('foreign_key_check')).toEqual([]);
	});

	test('rolls back a failing migration completely', () => {
		const db = database();
		const broken = [...MIGRATIONS, 'CREATE TABLE half(x); CREATE TABLE members(x);'];
		expect(() => migrate(db, broken)).toThrow();
		expect(db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
		expect(
			db.prepare("SELECT 1 FROM sqlite_master WHERE name='half'").get()
		).toBeUndefined();
	});

	test('applies only newer migrations', () => {
		const db = database();
		const next = [...MIGRATIONS, 'CREATE TABLE later(x)'];
		expect(migrate(db, next)).toBe(next.length);
		expect(migrate(db, next)).toBe(next.length);
		expect(count(db, 'later')).toBe(0);
	});

	test('refuses a database written by newer code', () => {
		const db = database();
		db.pragma(`user_version = ${MIGRATIONS.length + 1}`);
		expect(() => migrate(db)).toThrow(/newer/i);
	});
});

describe('schema rules', () => {
	test('deleting a member removes all of their site data', () => {
		const db = database();
		const id = member(db);
		insert(db, 'web_sessions', { token_hash: 'h', discord_id: id, created_at: 1, expires_at: 2 });
		insert(db, 'profiles', profile(id));
		insert(db, 'availability', block(id, 600, 720));
		insert(db, 'applications', application(id, 'accepted'));
		insert(db, 'host_votes', {
			game: 'marvel-rivals',
			starts_at: 100,
			discord_id: id,
			created_at: 1
		});
		const sessionId = insert(db, 'scrim_sessions', session(100)).lastInsertRowid;
		insert(db, 'session_players', {
			session_id: sessionId,
			discord_id: id,
			role: 'vanguard',
			status: 'playing',
			updated_at: 1
		});
		insert(db, 'notifications', {
			discord_id: id,
			subject: 'session:1',
			status: 'pending',
			updated_at: 1
		});
		db.prepare('DELETE FROM members WHERE discord_id=?').run(id);
		for (const table of [
			'web_sessions',
			'profiles',
			'availability',
			'applications',
			'host_votes',
			'session_players',
			'notifications'
		]) {
			expect(count(db, table), table).toBe(0);
		}
		expect(count(db, 'scrim_sessions')).toBe(1);
	});

	test('queues the Discord messages of a deleted member for removal', () => {
		const db = database();
		const id = member(db);
		insert(db, 'applications', {
			...application(id, 'pending'), review_channel_id: '7', review_message_id: '8'
		});
		insert(db, 'notifications', {
			discord_id: id, subject: 'scrim:100', channel_id: '5', message_id: '6',
			status: 'sent', updated_at: 1
		});
		insert(db, 'notifications', { discord_id: id, subject: 'scrim:200', status: 'pending', updated_at: 1 });
		db.prepare('DELETE FROM members WHERE discord_id=?').run(id);
		expect(db.prepare('SELECT channel_id, message_id FROM discord_trash ORDER BY message_id').raw().all())
			.toEqual([['5', '6'], ['7', '8']]);
	});

	test('queues a replaced review post but not an unchanged one', () => {
		const db = database();
		const id = member(db);
		insert(db, 'applications', {
			...application(id, 'pending'), review_channel_id: '7', review_message_id: '8'
		});
		db.prepare("UPDATE applications SET review_state='pending:1', review_message_id='8'").run();
		expect(count(db, 'discord_trash')).toBe(0);
		db.prepare('UPDATE applications SET review_channel_id=NULL, review_message_id=NULL').run();
		expect(db.prepare('SELECT channel_id, message_id FROM discord_trash').raw().all())
			.toEqual([['7', '8']]);
	});

	test('one game account backs only one pending or accepted application', () => {
		const db = database();
		const first = member(db);
		const second = member(db, '100000000000000002');
		insert(db, 'applications', application(first, 'pending'));
		expect(() => insert(db, 'applications', application(second, 'accepted'))).toThrow(/UNIQUE/);
		db.prepare("UPDATE applications SET status='rejected' WHERE discord_id=?").run(first);
		insert(db, 'applications', application(second, 'accepted'));
		expect(() => insert(db, 'applications', application(first, 'maybe', '777'))).toThrow();
	});

	test('availability blocks may run overnight but never be empty or over a day', () => {
		const db = database();
		const id = member(db);
		insert(db, 'profiles', profile(id));
		insert(db, 'availability', block(id, 1320, 1560));
		expect(() => insert(db, 'availability', block(id, 600, 600, 1))).toThrow(/CHECK/);
		expect(() => insert(db, 'availability', block(id, 0, 1441, 2))).toThrow(/CHECK/);
		expect(() => insert(db, 'availability', block(id, 1440, 1500, 3))).toThrow(/CHECK/);
		expect(() => insert(db, 'availability', block(id, 0, 60, 7))).toThrow(/CHECK/);
	});

	test('availability needs a profile and disappears with it', () => {
		const db = database();
		const id = member(db);
		expect(() => insert(db, 'availability', block(id, 0, 60))).toThrow(/FOREIGN KEY/);
		insert(db, 'profiles', profile(id));
		insert(db, 'availability', block(id, 0, 60));
		db.prepare('DELETE FROM profiles').run();
		expect(count(db, 'availability')).toBe(0);
	});

	test('one confirmed session per start and one advert per session', () => {
		const db = database();
		const sessionId = insert(db, 'scrim_sessions', session(100)).lastInsertRowid;
		expect(() => insert(db, 'scrim_sessions', session(100))).toThrow(/UNIQUE/);
		insert(db, 'scrim_sessions', session(100, 'cancelled'));
		const advert = {
			session_id: sessionId,
			content: 'LFS',
			lineup: '[]',
			requested_by: '1',
			requested_at: 1,
			updated_at: 1
		};
		insert(db, 'advert_queue', advert);
		expect(() => insert(db, 'advert_queue', advert)).toThrow(/UNIQUE/);
		expect(db.prepare('SELECT status FROM advert_queue').pluck().get()).toBe('queued');
	});

	test('removing a collected message removes its offers', () => {
		const db = database();
		insert(db, 'feed_messages', {
			message_id: '9',
			channel_id: '8',
			author_id: '7',
			created_at: 1,
			content: 'LFS',
			url: 'https://discord.com/channels/1/8/9',
			updated_at: 1
		});
		const offer = {
			message_id: '9',
			position: 0,
			rank_minimum: 'Diamond',
			rank_maximum: 'Celestial',
			starts_at: 100
		};
		insert(db, 'feed_offers', offer);
		expect(() => insert(db, 'feed_offers', { ...offer, position: 1, ends_at: 100 })).toThrow(
			/CHECK/
		);
		db.prepare('DELETE FROM feed_messages').run();
		expect(count(db, 'feed_offers')).toBe(0);
	});
});
