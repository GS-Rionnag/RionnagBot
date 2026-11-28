import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { openDatabase } from '../src/lib/server/db/index.ts';
import { acquireLock, siteLockName } from '../src/lib/server/instance.ts';
import {
	getServices,
	startServices as start,
	type StartOptions
} from '../src/lib/server/services.ts';
import { upsertMember } from '../src/lib/server/web/members.ts';
import { fakeDiscord, REVIEWS } from './discord-fake.ts';
import { silentLogger } from './helpers.ts';
import { addPlayer, OWNER } from './scrim-fixtures.ts';

const startServices = (options: StartOptions) => start({
	log: silentLogger, discord: fakeDiscord(), acquireGatewayLock: () => acquireLock(gatewayLock), ...options
});

let root: string;
let clientId: string;
let gatewayLock: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'esports-services-'));
	mkdirSync(join(root, 'app'));
	// The configured identity does not affect gateway lock ownership.
	clientId = `9${Date.now()}${Math.floor(Math.random() * 1000)}`.padEnd(18, '0').slice(0, 18);
	gatewayLock = `esports-test-gateway-${process.pid}-${clientId}`;
});
afterEach(async () => {
	try {
		await getServices().shutdown();
	} catch {
		// not started
	}
	rmSync(root, { recursive: true, force: true });
});

function env(botEnabled: boolean, ...extra: string[]) {
	const envFile = join(root, 'app', 'esports.env');
	writeFileSync(
		envFile,
		[
			`BOT_ENABLED=${botEnabled}`,
			'DISCORD_TOKEN=fake-token',
			`DISCORD_CLIENT_ID=${clientId}`,
			'DISCORD_CLIENT_SECRET=fake-secret',
			'PUBLIC_ORIGIN=http://localhost:8100',
			...extra
		].join('\n')
	);
	return { ESPORTS_ENV_FILE: envFile, ESPORTS_ROOT: root };
}

const fakeBot = () => {
	const stop = vi.fn().mockResolvedValue(undefined);
	return { stop, start: vi.fn().mockResolvedValue({ stop }) };
};

describe('startServices', () => {
	test('opens the database and leaves Discord alone while the bot is off', async () => {
		const bot = fakeBot();
		await startServices({ dev: false, env: env(false), startBot: bot.start });
		expect(existsSync(join(root, 'data/servers/rionnag/esports.sqlite3'))).toBe(true);
		expect(getServices().db.open).toBe(true);
		expect(bot.start).not.toHaveBeenCalled();
	});

	test('never connects the bot from the dev server', async () => {
		const bot = fakeBot();
		await startServices({ dev: true, env: env(true), startBot: bot.start });
		expect(bot.start).not.toHaveBeenCalled();
	});

	test('refuses to start even with the bot off while the site reset holds the database lease', async () => {
		const path = join(root, 'data/servers/rionnag/esports.sqlite3');
		const held = await acquireLock(siteLockName(path));
		expect(held).not.toBeNull();
		try {
			await expect(startServices({ dev: true, env: env(false) })).rejects.toThrow(/site database.*reset/i);
			expect(existsSync(path)).toBe(false);
		} finally {
			await held?.release();
		}
	});

	test('connects once, and shutdown releases everything', async () => {
		const bot = fakeBot();
		const options = { dev: false, env: env(true), startBot: bot.start };
		await startServices(options);
		await startServices(options);
		expect(bot.start).toHaveBeenCalledTimes(1);
		expect(await acquireLock(gatewayLock)).toBeNull();
		const { db, shutdown } = getServices();
		await shutdown();
		expect(bot.stop).toHaveBeenCalled();
		expect(db.open).toBe(false);
		const free = await acquireLock(gatewayLock);
		expect(free).not.toBeNull();
		await free!.release();
		expect(() => getServices()).toThrow();
	});

	test('refuses to connect while another instance holds the bot', async () => {
		const held = await acquireLock(gatewayLock);
		const bot = fakeBot();
		await expect(
			startServices({ dev: false, env: env(true), startBot: bot.start })
		).rejects.toThrow(/already/i);
		expect(bot.start).not.toHaveBeenCalled();
		await held!.release();
	});

	test('refuses to connect while the old service is running', async () => {
		mkdirSync(join(root, 'data', 'service'), { recursive: true });
		writeFileSync(
			join(root, 'data', 'service', 'status.json'),
			JSON.stringify({ state: 'running', heartbeat: Date.now() / 1000 })
		);
		const bot = fakeBot();
		await expect(
			startServices({ dev: false, env: env(true), startBot: bot.start })
		).rejects.toThrow(/old service/i);
		expect(bot.start).not.toHaveBeenCalled();
		expect(() => getServices()).toThrow();
	});

	test('checks for members who left only while the bot is on', async () => {
		const path = join(root, 'data/servers/rionnag/esports.sqlite3');
		const seed = openDatabase(path);
		upsertMember(
			seed,
			{ id: '100000000000000001', username: 'p', displayName: 'P', avatar: null },
			1
		);
		seed.close();
		const fetchMember = vi.fn(async () => false);
		await startServices({ dev: false, env: env(false), fetchMember });
		expect(fetchMember).not.toHaveBeenCalled();
		await getServices().shutdown();

		const bot = fakeBot();
		await startServices({ dev: false, env: env(true), startBot: bot.start, fetchMember });
		const members = () => getServices().db.prepare('SELECT COUNT(*) FROM members').pluck().get();
		await vi.waitFor(() => expect(members()).toBe(0));
		expect(fetchMember).toHaveBeenCalledWith('100000000000000001');
	});

	test('does the Discord work only while the bot is on, waking for web changes', async () => {
		const discord = fakeDiscord();
		const fetchOwner = async () => OWNER;
		const review = `MARVEL_RIVALS_REVIEW_CHANNEL_ID=${REVIEWS}`;
		await startServices({ dev: false, env: env(false, review), discord, fetchOwner });
		addPlayer(getServices().db, 1, { status: 'pending' });
		getServices().changed();
		await getServices().shutdown();
		expect(discord.post).not.toHaveBeenCalled();

		const bot = fakeBot();
		await startServices({
			dev: false, env: env(true, review), startBot: bot.start, discord, fetchOwner,
			fetchMember: async () => true
		});
		await vi.waitFor(() => expect(discord.post).toHaveBeenCalledTimes(1));
		addPlayer(getServices().db, 2, { status: 'pending' });
		getServices().changed();
		await vi.waitFor(() => expect(discord.post).toHaveBeenCalledTimes(2));
		await getServices().shutdown();
		expect(bot.stop).toHaveBeenCalled();
	});

	test('releases the lock if the login fails', async () => {
		const start = vi.fn().mockRejectedValue(new Error('An invalid token was provided.'));
		await expect(
			startServices({ dev: false, env: env(true), startBot: start })
		).rejects.toThrow(/invalid token/);
		const free = await acquireLock(gatewayLock);
		expect(free).not.toBeNull();
		await free!.release();
	});
});
