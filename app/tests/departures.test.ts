/** Leaving the Rionnag server deletes the member's site data, and only theirs. */
import { Events, GatewayIntentBits } from 'discord.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createClient } from '../src/lib/server/bot/bot.ts';
import { buildRegistry, loadServers } from '../src/lib/server/bot/registry.ts';
import { bindGuildEvents } from '../src/lib/server/bot/router.ts';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { saveSignup } from '../src/lib/server/profiles/store.ts';
import { buildModules } from '../src/lib/server/servers/index.ts';
import {
	removeDepartedMembers,
	removeMember,
	watchDepartures
} from '../src/lib/server/servers/rionnag/departures.ts';
import { upsertMember } from '../src/lib/server/web/members.ts';
import { createSession } from '../src/lib/server/web/sessions.ts';
import { fakeDiscord } from './discord-fake.ts';
import { silentLogger } from './helpers.ts';

const RIONNAG = '1554260744327929987';
const THIRD = '1549838808680374293';
const LEAVER = '100000000000000001';
const STAYER = '100000000000000002';
const GAME = 'marvel-rivals';
/** Every table that holds something about a member. */
const TABLES = [
	'members',
	'web_sessions',
	'profiles',
	'applications',
	'availability',
	'host_votes',
	'session_players',
	'notifications'
];

let folder: string;
let db: Db;
beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'esports-leave-'));
	db = openDatabase(join(folder, 'db.sqlite3'));
});
afterEach(() => {
	vi.useRealTimers();
	db.close();
	rmSync(folder, { recursive: true, force: true });
});

function addMember(id: string) {
	upsertMember(db, { id, username: 'p', displayName: 'P', avatar: null }, 1);
}

/** A member with something in every table. */
function signedUp(id: string) {
	addMember(id);
	createSession(db, id, 1);
	saveSignup(
		db,
		{
			discordId: id,
			game: GAME,
			expectedStatus: 'none',
			input: {
				account: { uid: id.slice(-3), name: 'P' },
				timeZone: 'UTC',
				bestRole: 'vanguard',
				secondRole: null,
				availability: [{ day: 0, start: 600, end: 660 }],
				answers: {}
			}
		},
		1
	);
	db.prepare('INSERT INTO host_votes VALUES(?, 100, ?, NULL, 1)').run(GAME, id);
	db.prepare(
		`INSERT OR IGNORE INTO scrim_sessions
		(id, game, starts_at, ends_at, status, confirmed_by, confirmed_at, cancelled_at)
		VALUES(1, ?, 100, 200, 'confirmed', '9', 1, NULL)`
	).run(GAME);
	db.prepare("INSERT INTO session_players VALUES(1, ?, 'vanguard', 'playing', 1)").run(id);
	db.prepare("INSERT INTO notifications VALUES(?, 'session:1', NULL, NULL, '', 'pending', NULL, 1)").run(
		id
	);
}

const rows = (table: string, id: string) =>
	db.prepare(`SELECT COUNT(*) FROM ${table} WHERE discord_id=?`).pluck().get(id) as number;
const known = () => db.prepare('SELECT discord_id FROM members ORDER BY 1').pluck().all();

describe('removing a member', () => {
	test('empties every table for them and nobody else', () => {
		signedUp(LEAVER);
		signedUp(STAYER);
		db.prepare(
			`INSERT INTO advert_queue(session_id, content, lineup, status, requested_by, requested_at, updated_at)
			VALUES(1, 'LFS', ?, 'sending', '9', 1, 55)`
		).run(JSON.stringify({ [LEAVER]: 'vanguard', [STAYER]: 'duelist' }));
		for (const table of TABLES) expect(rows(table, LEAVER), table).toBeGreaterThan(0);

		expect(removeMember(db, LEAVER)).toBe(true);

		for (const table of TABLES) {
			expect(rows(table, LEAVER), table).toBe(0);
			expect(rows(table, STAYER), table).toBeGreaterThan(0);
		}
		// The sender reads updated_at as its claim time, so it must not move.
		expect(db.prepare('SELECT lineup, updated_at FROM advert_queue').get()).toEqual({
			lineup: JSON.stringify({ [STAYER]: 'duelist' }),
			updated_at: 55
		});
		expect(removeMember(db, LEAVER)).toBe(false);
	});

	test('frees their game account for someone else', () => {
		signedUp(LEAVER);
		removeMember(db, LEAVER);
		signedUp(LEAVER);
		expect(rows('applications', LEAVER)).toBe(1);
	});
});

describe('the leave event', () => {
	const config = {
		publicOrigin: 'https://esports.example',
		dataDir: 'data',
		guilds: { rionnag: RIONNAG, thirdEye: THIRD }
	};

	test('asks for member events and acts only for the Rionnag server', async () => {
		signedUp(LEAVER);
		const changed = vi.fn();
		const modules = buildModules(config, db, silentLogger, { discord: fakeDiscord(), changed });
		const servers = loadServers(buildRegistry(config), modules);
		expect(servers[0].module.intents).toContain(GatewayIntentBits.GuildMembers);
		expect(servers[1].module.intents).not.toContain(GatewayIntentBits.GuildMembers);
		const client = createClient(servers);
		bindGuildEvents(client, servers, silentLogger);
		const leave = async (guild: string) => {
			client.emit(Events.GuildMemberRemove, { id: LEAVER, guild: { id: guild } } as never);
			await new Promise((done) => setImmediate(done));
		};

		await leave(THIRD);
		await leave('123456789012345678');
		expect(known()).toEqual([LEAVER]);
		expect(changed).not.toHaveBeenCalled();
		await leave(RIONNAG);
		expect(known()).toEqual([]);
		// The bot is woken to delete the departed member's review post.
		expect(changed).toHaveBeenCalledTimes(1);
		await client.destroy();
	});
});

describe('members who left while the bot was away', () => {
	const ids = ['1', '2', '3', '4'].map((n) => `10000000000000000${n}`);
	const absent =
		(...gone: string[]) =>
		async (id: string) =>
			!gone.includes(id);

	test('are removed', async () => {
		ids.forEach(addMember);
		expect(await removeDepartedMembers(db, absent(ids[1], ids[3]), silentLogger)).toBe(2);
		expect(known()).toEqual([ids[0], ids[2]]);
	});

	test('keep their data when Discord cannot say', async () => {
		ids.forEach(addMember);
		const warn = vi.fn();
		const flaky = async (id: string) => {
			if (id === ids[0]) return false;
			throw new Error('Discord is down');
		};
		expect(await removeDepartedMembers(db, flaky, { ...silentLogger, warn })).toBe(1);
		expect(known()).toEqual(ids.slice(1));
		expect(warn).toHaveBeenCalledTimes(1);
	});

	test('are not mass-deleted when everyone seems to be gone', async () => {
		ids.slice(0, 3).forEach(addMember);
		const warn = vi.fn();
		const nobody = async () => false;
		expect(await removeDepartedMembers(db, nobody, { ...silentLogger, warn })).toBe(0);
		expect(known()).toHaveLength(3);
		expect(warn).toHaveBeenCalledWith(expect.stringMatching(/nothing was deleted/i));

		removeMember(db, ids[2]);
		expect(await removeDepartedMembers(db, nobody, silentLogger)).toBe(2);
	});

	test('are checked at the start and then every hour until stopped', async () => {
		vi.useFakeTimers();
		addMember(ids[0]);
		const isMember = vi.fn(async () => false);
		const stop = watchDepartures(db, isMember, silentLogger);
		await vi.advanceTimersByTimeAsync(0);
		expect(known()).toEqual([]);

		addMember(ids[1]);
		await vi.advanceTimersByTimeAsync(3_599_000);
		expect(known()).toEqual([ids[1]]);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(known()).toEqual([]);

		stop();
		addMember(ids[2]);
		await vi.advanceTimersByTimeAsync(7_200_000);
		expect(isMember).toHaveBeenCalledTimes(2);
	});
});
