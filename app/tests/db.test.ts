import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { migrate, MIGRATIONS } from '../src/lib/server/db/migrations.ts';

let folder: string;
let path: string;
const open: Db[] = [];

beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'esports-db-'));
	path = join(folder, 'data', 'esports.sqlite3');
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

const PERSON = '100000000000000001';
const GUILD = '200000000000000001';
const OTHER_GUILD = '200000000000000002';

const member = (db: Db, id = PERSON) => {
	insert(db, 'members', {
		discord_id: id,
		username: 'player',
		display_name: 'Player',
		created_at: 1,
		updated_at: 1
	});
	return id;
};
const team = (db: Db, guild_id = GUILD, changes: Record<string, unknown> = {}) => {
	insert(db, 'teams', {
		guild_id,
		game: 'marvel-rivals',
		name: 'Team',
		rank_min: 'Diamond I',
		rank_max: 'Grandmaster III',
		invite_code: `invite-${guild_id}`,
		created_by: PERSON,
		created_at: 1,
		...changes
	});
	return guild_id;
};
const profile = (discord_id: string, account_uid: string | null = '555') => ({
	discord_id,
	game: 'marvel-rivals',
	account_uid,
	account_name: 'Name',
	time_zone: 'America/New_York',
	best_role: 'vanguard',
	second_role: null,
	updated_at: 1
});
const block = (discord_id: string, start_minute: number, end_minute: number, day = 0) => ({
	discord_id,
	game: 'marvel-rivals',
	day,
	start_minute,
	end_minute
});
const session = (guild_id: string, starts_at: number, status = 'confirmed') => ({
	guild_id,
	starts_at,
	ends_at: starts_at + 7200,
	status,
	confirmed_by: PERSON,
	confirmed_at: 1
});
const conversation = (person_id: string, status = 'open', changes: Record<string, unknown> = {}) => ({
	person_id,
	kind: 'owner',
	status,
	opened_at: 1,
	last_activity_at: 1,
	...changes
});
const item = (guild_id: string, number: number, changes: Record<string, unknown> = {}) => ({
	number,
	guild_id,
	starts_at: 100,
	ends_at: 7300,
	rank_min: 'Diamond I',
	rank_max: 'Grandmaster III',
	status: 'listed',
	listed_at: 1,
	...changes
});

describe('openDatabase', () => {
	test('creates a current file with WAL, foreign keys and every table', () => {
		const db = database();
		expect(db.pragma('journal_mode', { simple: true })).toBe('wal');
		expect(db.pragma('foreign_keys', { simple: true })).toBe(1);
		expect(db.pragma('busy_timeout', { simple: true })).toBe(5000);
		expect(MIGRATIONS).toHaveLength(6);
		expect(db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
		const tables = db
			.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'")
			.pluck()
			.all();
		expect(tables.sort()).toEqual(
			[
				'members',
				'web_sessions',
				'profiles',
				'availability',
				'teams',
				'team_members',
				'team_log',
				'host_votes',
				'scrim_sessions',
				'session_players',
				'notifications',
				'discord_trash',
				'scrim_advert_seen',
				'feed_messages',
				'feed_offers',
				'feed_history',
				'scrim_feed_revision',
				'uwu_locks',
				'sidecar_outbox',
				'dm_inbox',
				'dm_allow',
				'advert_post',
				'advert_items',
				'outreach',
				'conversations',
				'conversation_messages',
				'conversation_queue',
				'owner_queue',
				'dm_limits',
				'dm_mutes',
				'scrim_ready_times',
				'extraction_calls',
				'intake_sessions'
			].sort()
		);
		expect(db.pragma('foreign_key_check')).toEqual([]);
	});

	test('each migration file holds its SQL as its only backtick string', () => {
		// The sidecar's tests read the schema out of these files that way.
		const source = new URL('../src/lib/server/db/', import.meta.url);
		const files = readdirSync(source).filter((name) => /^\d{3}-.*\.ts$/.test(name));
		expect(files).toHaveLength(MIGRATIONS.length);
		for (const [index, name] of files.sort().entries()) {
			const parts = readFileSync(new URL(name, source), 'utf8').split('`');
			expect(parts.length, name).toBe(3);
			expect(parts[1].replaceAll('\r', ''), name).toBe(MIGRATIONS[index].replaceAll('\r', ''));
		}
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
	test('rolls back a failing migration completely', () => {
		const db = database();
		const broken = [...MIGRATIONS, 'CREATE TABLE half(x); CREATE TABLE members(x);'];
		expect(() => migrate(db, broken)).toThrow();
		expect(db.pragma('user_version', { simple: true })).toBe(MIGRATIONS.length);
		expect(db.prepare("SELECT 1 FROM sqlite_master WHERE name='half'").get()).toBeUndefined();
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

describe('profiles', () => {
	test('one game account backs only one Discord account per game', () => {
		const db = database();
		const first = member(db);
		const second = member(db, '100000000000000002');
		insert(db, 'profiles', profile(first));
		expect(() => insert(db, 'profiles', profile(second))).toThrow(/UNIQUE/);
		insert(db, 'profiles', { ...profile(second), game: 'another-game' });
		expect(count(db, 'profiles')).toBe(2);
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
});

describe('teams', () => {
	function populate(db: Db) {
		const id = member(db);
		const guild = team(db);
		insert(db, 'profiles', profile(id));
		insert(db, 'availability', block(id, 600, 720));
		insert(db, 'web_sessions', { token_hash: 'h', discord_id: id, created_at: 1, expires_at: 2 });
		insert(db, 'team_members', { guild_id: guild, discord_id: id, tier: 'manager', joined_at: 1 });
		insert(db, 'team_log', { guild_id: guild, text: 'joined', created_at: 1 });
		insert(db, 'host_votes', { guild_id: guild, starts_at: 100, discord_id: id, created_at: 1 });
		const sessionId = insert(db, 'scrim_sessions', session(guild, 100)).lastInsertRowid;
		insert(db, 'session_players', {
			session_id: sessionId,
			discord_id: id,
			role: 'vanguard',
			status: 'playing',
			updated_at: 1
		});
		insert(db, 'scrim_advert_seen', { guild_id: guild, starts_at: 100, message_id: '9' });
		insert(db, 'advert_items', item(guild, 1));
		insert(db, 'outreach', {
			guild_id: guild, starts_at: 100, person_id: '5', offer_message_id: '9', status: 'open', at: 1
		});
		const conversationId = insert(db, 'conversations', conversation('5', 'open', {
			kind: 'forum', guild_id: guild
		})).lastInsertRowid;
		insert(db, 'conversation_messages', {
			person_id: '5', conversation_id: conversationId, direction: 'in', content: 'hi',
			created_at: 1, status: 'delivered'
		});
		return { id, guild };
	}

	test('deleting a member removes their site data but not the team or its scrims', () => {
		const db = database();
		const { id } = populate(db);
		insert(db, 'notifications', {
			discord_id: id, subject: 'scrim:1:100', status: 'pending', updated_at: 1
		});
		db.prepare('DELETE FROM members WHERE discord_id=?').run(id);
		for (const table of [
			'web_sessions', 'profiles', 'availability', 'team_members', 'host_votes',
			'session_players', 'notifications'
		]) {
			expect(count(db, table), table).toBe(0);
		}
		expect(count(db, 'teams')).toBe(1);
		expect(count(db, 'scrim_sessions')).toBe(1);
	});

	test('deleting a team removes every team-owned row but keeps people and profiles', () => {
		const db = database();
		populate(db);
		db.prepare('DELETE FROM teams').run();
		for (const table of [
			'team_members', 'team_log', 'host_votes', 'scrim_sessions', 'session_players',
			'scrim_advert_seen', 'advert_items', 'outreach', 'conversations', 'conversation_messages'
		]) {
			expect(count(db, table), table).toBe(0);
		}
		expect(count(db, 'members')).toBe(1);
		expect(count(db, 'profiles')).toBe(1);
	});

	test('team rows need an existing team, a known status and a known tier', () => {
		const db = database();
		const id = member(db);
		expect(() => insert(db, 'host_votes', {
			guild_id: GUILD, starts_at: 100, discord_id: id, created_at: 1
		})).toThrow(/FOREIGN KEY/);
		team(db);
		expect(() => team(db, OTHER_GUILD, { status: 'gone' })).toThrow(/CHECK/);
		expect(() => team(db, OTHER_GUILD, { invite_code: `invite-${GUILD}` })).toThrow(/UNIQUE/);
		expect(() => insert(db, 'team_members', {
			guild_id: GUILD, discord_id: id, tier: 'owner', joined_at: 1
		})).toThrow(/CHECK/);
	});

	test('one confirmed session per team and start', () => {
		const db = database();
		team(db);
		team(db, OTHER_GUILD);
		insert(db, 'scrim_sessions', session(GUILD, 100));
		expect(() => insert(db, 'scrim_sessions', session(GUILD, 100))).toThrow(/UNIQUE/);
		insert(db, 'scrim_sessions', session(GUILD, 100, 'cancelled'));
		insert(db, 'scrim_sessions', session(OTHER_GUILD, 100));
		expect(count(db, 'scrim_sessions')).toBe(3);
	});

	test('uwu locks are saved per server', () => {
		const db = database();
		insert(db, 'uwu_locks', { guild_id: GUILD, user_id: PERSON });
		insert(db, 'uwu_locks', { guild_id: OTHER_GUILD, user_id: PERSON });
		expect(() => insert(db, 'uwu_locks', { guild_id: GUILD, user_id: PERSON })).toThrow(/UNIQUE/);
	});
});

describe('adverts and conversations', () => {
	test('a listed advert number and a listed team time are unique until removed', () => {
		const db = database();
		team(db);
		team(db, OTHER_GUILD);
		insert(db, 'advert_items', item(GUILD, 1));
		expect(() => insert(db, 'advert_items', item(OTHER_GUILD, 1))).toThrow(/UNIQUE/);
		expect(() => insert(db, 'advert_items', item(GUILD, 2))).toThrow(/UNIQUE/);
		expect(() => insert(db, 'advert_items', item(OTHER_GUILD, 2, { status: 'removed' }))).toThrow(
			/CHECK/
		);
		db.prepare("UPDATE advert_items SET status = 'removed', removed_at = 5").run();
		insert(db, 'advert_items', item(OTHER_GUILD, 1));
		insert(db, 'advert_items', item(GUILD, 2));
	});

	test('the advert post is a single row that starts with no messages from others', () => {
		const db = database();
		insert(db, 'advert_post', { id: 1, channel_id: '8' });
		expect(db.prepare('SELECT others_since_post, message_id FROM advert_post').get())
			.toEqual({ others_since_post: 0, message_id: null });
		expect(() => insert(db, 'advert_post', { id: 2, channel_id: '8' })).toThrow(/CHECK/);
	});

	test('one open outreach per team and start', () => {
		const db = database();
		team(db);
		const row = {
			guild_id: GUILD, starts_at: 100, person_id: '5', offer_message_id: '9', status: 'open', at: 1
		};
		insert(db, 'outreach', row);
		expect(() => insert(db, 'outreach', { ...row, person_id: '6' })).toThrow(/UNIQUE/);
		insert(db, 'outreach', { ...row, status: 'done' });
	});

	test('a person has at most one open conversation', () => {
		const db = database();
		insert(db, 'conversations', conversation('5'));
		expect(() => insert(db, 'conversations', conversation('5'))).toThrow(/UNIQUE/);
		insert(db, 'conversations', conversation('6'));
		insert(db, 'conversations', conversation('5', 'closed'));
		insert(db, 'conversations', conversation('5', 'expired'));
		db.prepare("UPDATE conversations SET status = 'closed' WHERE person_id = '5'").run();
		insert(db, 'conversations', conversation('5'));
	});

	test('only a forum conversation belongs to a team', () => {
		const db = database();
		team(db);
		expect(() => insert(db, 'conversations', conversation('5', 'open', { kind: 'forum' })))
			.toThrow(/CHECK/);
		expect(() => insert(db, 'conversations', conversation('5', 'open', { guild_id: GUILD })))
			.toThrow(/CHECK/);
	});

	test('only one person is with the owner at a time', () => {
		const db = database();
		const queued = (person_id: string, status: string) =>
			insert(db, 'owner_queue', { person_id, status, first_at: 1, updated_at: 1 });
		queued('1', 'notified');
		queued('2', 'waiting');
		queued('3', 'waiting');
		expect(() => queued('4', 'linked')).toThrow(/UNIQUE/);
		expect(() => db.prepare("UPDATE owner_queue SET status = 'linked' WHERE person_id = '2'").run())
			.toThrow(/UNIQUE/);
		db.prepare("UPDATE owner_queue SET status = 'linked' WHERE person_id = '1'").run();
	});

	test('outbox rows hold JSON of a known kind and start queued', () => {
		const db = database();
		const row = { kind: 'dm_send', payload: '{}', created_at: 1, updated_at: 1 };
		insert(db, 'sidecar_outbox', row);
		expect(db.prepare('SELECT status FROM sidecar_outbox').pluck().get()).toBe('queued');
		expect(() => insert(db, 'sidecar_outbox', { ...row, kind: 'friend_add' })).toThrow(/CHECK/);
		expect(() => insert(db, 'sidecar_outbox', { ...row, payload: 'not json' })).toThrow(/CHECK/);
		expect(() => insert(db, 'sidecar_outbox', { ...row, result: 'not json' })).toThrow(/CHECK/);
	});
});

describe('messages the bot sent', () => {
	test('a removed notification queues its DM for deletion', () => {
		const db = database();
		const id = member(db);
		insert(db, 'notifications', {
			discord_id: id, subject: 'scrim:1:100', channel_id: '5', message_id: '6',
			status: 'sent', updated_at: 1
		});
		insert(db, 'notifications', {
			discord_id: id, subject: 'scrim:1:200', status: 'pending', updated_at: 1
		});
		db.prepare('DELETE FROM members WHERE discord_id=?').run(id);
		expect(db.prepare('SELECT channel_id, message_id FROM discord_trash').raw().all())
			.toEqual([['5', '6']]);
	});
});

describe('scrim finder feed', () => {
	const message = {
		message_id: '9',
		channel_id: '8',
		author_id: '7',
		created_at: 1,
		content: 'LFS',
		url: 'https://discord.com/channels/1/8/9',
		updated_at: 1
	};
	const offer = {
		message_id: '9',
		position: 0,
		rank_minimum: 'Diamond',
		rank_maximum: 'Celestial',
		starts_at: 100
	};

	test('removing a collected message removes its offers', () => {
		const db = database();
		insert(db, 'feed_messages', message);
		insert(db, 'feed_offers', offer);
		expect(() => insert(db, 'feed_offers', { ...offer, position: 1, ends_at: 100 })).toThrow(
			/CHECK/
		);
		db.prepare('DELETE FROM feed_messages').run();
		expect(count(db, 'feed_offers')).toBe(0);
	});

	test('triggers bump the feed revision', () => {
		const db = database();
		const revision = () =>
			db.prepare('SELECT revision FROM scrim_feed_revision').pluck().get() as number;
		expect(revision()).toBe(0);
		insert(db, 'feed_messages', message);
		expect(revision()).toBe(0);
		insert(db, 'feed_offers', offer);
		expect(revision()).toBe(1);
		db.prepare("UPDATE feed_offers SET rank_minimum = 'Platinum'").run();
		expect(revision()).toBe(2);
		db.prepare("UPDATE feed_messages SET url = 'https://discord.com/channels/1/8/10'").run();
		expect(revision()).toBe(3);
		db.prepare('DELETE FROM feed_offers').run();
		expect(revision()).toBe(4);
	});
});
