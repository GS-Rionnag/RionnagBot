/** The loop that keeps Discord matching the database. */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { SCRIM_GAME } from '../src/lib/scrims.ts';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { getGame } from '../src/lib/server/forms/games.ts';
import { getApplication } from '../src/lib/server/profiles/store.ts';
import { startRionnagRuntime, type Runtime } from '../src/lib/server/servers/rionnag/runtime.ts';
import { fakeDiscord, REVIEWS, type FakeDiscord } from './discord-fake.ts';
import { silentLogger } from './helpers.ts';
import { addPlayer, NOW, OWNER } from './scrim-fixtures.ts';

const { tryoutRole } = getGame(SCRIM_GAME)!.discord;
const config = {
	publicOrigin: 'https://esports.example',
	reviewChannels: { [SCRIM_GAME]: REVIEWS },
	dmRecipients: 'all' as const
};

let db: Db;
let discord: FakeDiscord;
let runtime: Runtime | undefined;
const guildOwner = vi.fn<() => Promise<string | null>>();
beforeEach(() => {
	db = openDatabase(':memory:');
	discord = fakeDiscord();
	guildOwner.mockReset().mockResolvedValue(OWNER);
});
afterEach(async () => {
	await runtime?.stop();
	runtime = undefined;
	db.close();
});

const start = (everyMs = 3_600_000) =>
	(runtime = startRionnagRuntime(
		{ db, discord, config, guildOwner, log: silentLogger, now: () => NOW },
		everyMs
	));
const pending = (index: number) => addPlayer(db, index, { status: 'pending' });
const calls = () =>
	Object.values(discord).reduce(
		(total, value) => total + (vi.isMockFunction(value) ? value.mock.calls.length : 0),
		guildOwner.mock.calls.length
	);

describe('the Rionnag runtime', () => {
	test('states at start who can receive DMs', async () => {
		const info = vi.fn();
		for (const [dmRecipients, words] of [
			[[], 'DMs are off'],
			[['1', '2'], 'DMs go only to 2 listed members'],
			['all', 'DMs go to every member']
		] as const) {
			info.mockClear();
			const log = { ...silentLogger, info };
			const settings = { ...config, dmRecipients: dmRecipients as 'all' | string[] };
			const one = startRionnagRuntime({ db, discord, config: settings, guildOwner, log });
			await one.stop();
			expect(info).toHaveBeenCalledWith(expect.stringContaining(words));
		}
	});

	test('only audits private channels when there is nothing to sync', async () => {
		start();
		await vi.waitFor(() => expect(discord.auditPrivateChannels).toHaveBeenCalledOnce());
		await runtime!.stop();
		expect(calls()).toBe(1);
	});

	test('reports staff or archive access problems on startup and audits periodically', async () => {
		let clock = NOW;
		const warn = vi.fn();
		discord.auditPrivateChannels.mockResolvedValue([{
			channelId: REVIEWS, message: 'Archive channel is visible to community members'
		}]);
		runtime = startRionnagRuntime({
			db, discord, config, guildOwner, log: { ...silentLogger, warn }, now: () => clock
		}, 10);
		await vi.waitFor(() => expect(warn).toHaveBeenCalledWith(expect.stringContaining('Archive'), undefined));
		clock += 60;
		await new Promise((done) => setTimeout(done, 30));
		expect(discord.auditPrivateChannels).toHaveBeenCalledTimes(1);
		clock = NOW + 300;
		await vi.waitFor(() => expect(discord.auditPrivateChannels).toHaveBeenCalledTimes(2));
	});

	test('accepts the owner, grants the role and posts other applications', async () => {
		const owner = pending(99);
		const other = pending(1);
		discord.roles.set(owner, new Set());
		start();
		await vi.waitFor(() => expect(discord.in(REVIEWS)).toHaveLength(1));
		expect(getApplication(db, owner, SCRIM_GAME)?.status).toBe('accepted');
		expect(getApplication(db, other, SCRIM_GAME)?.status).toBe('pending');
		expect([...discord.roles.get(owner)!]).toEqual([tryoutRole]);
		expect(discord.sendDm).not.toHaveBeenCalled();
	});

	test('wakes at once when something changes, and also on its own', async () => {
		start();
		pending(1);
		runtime!.poke();
		await vi.waitFor(() => expect(discord.post).toHaveBeenCalledTimes(1));
		await runtime!.stop();
		start(20);
		pending(2);
		await vi.waitFor(() => expect(discord.post).toHaveBeenCalledTimes(2));
	});

	test('never runs two passes at once, and repeats for a change made during one', async () => {
		pending(1);
		let release!: () => void;
		const held = new Promise<void>((done) => (release = done));
		const original = discord.post.getMockImplementation()!;
		discord.post.mockImplementationOnce(async (...args) => {
			await held;
			return original(...args);
		});
		start(5);
		await vi.waitFor(() => expect(discord.post).toHaveBeenCalledTimes(1));
		pending(2);
		runtime!.poke();
		await new Promise((done) => setTimeout(done, 30));
		expect(discord.post).toHaveBeenCalledTimes(1);
		release();
		await vi.waitFor(() => expect(discord.in(REVIEWS)).toHaveLength(2));
		expect(discord.post).toHaveBeenCalledTimes(2);
	});

	test('waits for the pass in progress when stopping, then does nothing more', async () => {
		pending(1);
		let release!: () => void;
		const held = new Promise<void>((done) => (release = done));
		discord.reviewChannelProblem.mockImplementationOnce(async () => {
			await held;
			return null;
		});
		start(5);
		await vi.waitFor(() => expect(discord.reviewChannelProblem).toHaveBeenCalled());
		let stopped = false;
		const stopping = runtime!.stop().then(() => (stopped = true));
		await new Promise((done) => setTimeout(done, 20));
		expect(stopped).toBe(false);
		release();
		await stopping;
		const after = calls();
		runtime!.poke();
		await new Promise((done) => setTimeout(done, 20));
		expect(calls()).toBe(after);
	});

	test('posts and DMs nothing while the owner is unknown, but keeps cleaning up', async () => {
		guildOwner.mockResolvedValue(null);
		const id = pending(1);
		db.prepare("INSERT INTO discord_trash(channel_id, message_id) VALUES ('5', '6')").run();
		db.prepare("UPDATE applications SET status='accepted', role_pending=1 WHERE discord_id=?").run(id);
		pending(2);
		discord.roles.set(id, new Set());
		start();
		await vi.waitFor(() => expect(discord.remove).toHaveBeenCalled());
		expect([...discord.roles.get(id)!]).toEqual([tryoutRole]);
		expect(discord.post).not.toHaveBeenCalled();
		expect(discord.sendDm).not.toHaveBeenCalled();
	});

	test('removes an unsafe tracked review even without a verified owner', async () => {
		pending(1);
		start();
		await vi.waitFor(() => expect(discord.in(REVIEWS)).toHaveLength(1));
		guildOwner.mockResolvedValue(null);
		discord.reviewChannelProblem.mockResolvedValue('everyone can see it');
		runtime!.poke();
		await vi.waitFor(() => expect(discord.in(REVIEWS)).toHaveLength(0));
		expect(discord.post).toHaveBeenCalledTimes(1);
		expect(discord.remove).toHaveBeenCalledWith(REVIEWS, expect.any(String));
	});

	test('keeps going when one stage fails', async () => {
		pending(1);
		db.prepare("INSERT INTO discord_trash(channel_id, message_id) VALUES ('5', '6')").run();
		guildOwner.mockRejectedValue(new Error('unexpected'));
		start();
		await vi.waitFor(() => expect(discord.remove).toHaveBeenCalled());
	});
});
