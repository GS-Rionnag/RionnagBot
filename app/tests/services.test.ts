import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { acquireLock, siteLockName } from '../src/lib/server/instance.ts';
import { upsertMember } from '../src/lib/server/web/members.ts';
import {
	getServices,
	openServices,
	startServices as start,
	type StartOptions
} from '../src/lib/server/services.ts';
import { silentLogger } from './helpers.ts';
import { fakeRelayDiscord } from './relay-fake.ts';
import { fakeTeamDiscord, MANAGEMENT } from './team-discord-fake.ts';

const startServices = (options: StartOptions) => start({
	role: 'bot', log: silentLogger, relayDiscord: fakeRelayDiscord().discord,
	acquireGatewayLock: () => acquireLock(gatewayLock), ...options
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
	test('the API and bot can run independently against one database', async () => {
		const bot = fakeBot();
		const options = {
			dev: false, env: env(true), startBot: bot.start,
			acquireGatewayLock: () => acquireLock(gatewayLock), log: silentLogger
		};
		const api = await openServices({ ...options, role: 'api' });
		try {
			expect(bot.start).not.toHaveBeenCalled();
			const worker = await openServices({ ...options, role: 'bot' });
			try {
				expect(bot.start).toHaveBeenCalledTimes(1);
				api.db.exec('CREATE TABLE process_test (id INTEGER)');
				worker.db.exec('INSERT INTO process_test VALUES (3)');
				expect(api.db.prepare('SELECT id FROM process_test').pluck().get()).toBe(3);
			} finally {
				await worker.shutdown();
			}
			expect(api.db.open).toBe(true);
			const restarted = await openServices({ ...options, role: 'bot' });
			try {
				expect(bot.start).toHaveBeenCalledTimes(2);
				expect(restarted.db.prepare('SELECT id FROM process_test').pluck().get()).toBe(3);
			} finally {
				await restarted.shutdown();
			}
		} finally {
			await api.shutdown();
		}
	});

	test('a gateway role event waits for another runtime to finish applying a website tier', async () => {
		const guildId = '200000000000000001';
		const ownerId = '100000000000000001';
		const memberId = '100000000000000002';
		const discord = fakeTeamDiscord();
		discord.addServer(guildId);
		const staff = discord.addServerRole(guildId, 'Staff', MANAGEMENT);
		discord.join(guildId, ownerId, 'Owner', [staff]);
		discord.join(guildId, memberId, 'Player');
		const options = { dev: false, env: env(false), teamDiscord: discord, log: silentLogger };
		const api = await openServices({ ...options, role: 'api' });
		const bot = await openServices({ ...options, role: 'bot' });
		let finish!: () => void;
		const wait = new Promise<void>((resolve) => { finish = resolve; });
		try {
			await api.teams.setup.runSetup(guildId, ownerId, 'marvel-rivals', 'Gold I', 'Diamond I');
			upsertMember(api.db, { id: memberId, username: 'player', displayName: 'Player', avatar: null }, 1_800_000_000);
			await api.teams.sync.join(guildId, memberId);
			await api.teams.sync.setTier(guildId, memberId, 'manager', ownerId);
			const team = api.teams.store.get(guildId)!;
			const removeRole = discord.removeRole.getMockImplementation()!;
			let applying!: () => void;
			const started = new Promise<void>((resolve) => { applying = resolve; });
			discord.removeRole.mockImplementation(async (...args) => {
				applying();
				await wait;
				return removeRole(...args);
			});
			const update = api.teams.sync.setTier(guildId, memberId, 'tryout', ownerId);
			await started;
			const observed = bot.teams.sync.memberUpdated(guildId, memberId, {
				previous: [team.managerRoleId!, team.memberRoleId!],
				current: [team.managerRoleId!, team.memberRoleId!, team.tryoutRoleId!]
			});
			try {
				await new Promise((resolve) => setTimeout(resolve, 50));
				expect(api.teams.store.tierOf(guildId, memberId)).toBe('tryout');
			} finally {
				finish();
				await Promise.all([update, observed]);
			}
			expect(bot.teams.store.tierOf(guildId, memberId)).toBe('tryout');
		} finally {
			finish();
			await Promise.all([api.shutdown(), bot.shutdown()]);
		}
	});

	test('opens the database and leaves Discord alone while the bot is off', async () => {
		const bot = fakeBot();
		await startServices({ dev: false, env: env(false), startBot: bot.start });
		expect(existsSync(join(root, 'data/esports.sqlite3'))).toBe(true);
		expect(getServices().db.open).toBe(true);
		expect(bot.start).not.toHaveBeenCalled();
	});

	test('never connects the bot from the dev server', async () => {
		const bot = fakeBot();
		await startServices({ dev: true, env: env(true), startBot: bot.start });
		expect(bot.start).not.toHaveBeenCalled();
	});

	test('refuses to start while another process holds the database lease', async () => {
		const path = join(root, 'data/esports.sqlite3');
		const held = await acquireLock(siteLockName(path));
		expect(held).not.toBeNull();
		try {
			await expect(startServices({ dev: true, role: 'api', env: env(false) })).rejects.toThrow(/database.*in use/i);
			expect(existsSync(path)).toBe(false);
		} finally {
			await held?.release();
		}
	});

	test('connects once with the loaded features, and shutdown releases everything', async () => {
		const bot = fakeBot();
		const options = { dev: false, env: env(true), startBot: bot.start };
		await startServices(options);
		await startServices(options);
		expect(bot.start).toHaveBeenCalledTimes(1);
		const [passed] = bot.start.mock.calls[0];
		expect(passed.config.clientId).toBe(clientId);
		expect([...passed.features.commands.keys()].sort()).toEqual([
			'owner-invites',
			'setup',
			'team-invite',
			'uwuify'
		]);
		expect(getServices().teams.store.get('200000000000000001')).toBeNull();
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

	test('listens for the sidecar only while the bot runs, on the supervisorâ€™s port', async () => {
		const free = createServer();
		await new Promise<void>((done) => free.listen(0, '127.0.0.1', done));
		const port = (free.address() as { port: number }).port;
		await new Promise((done) => free.close(done));
		const link = { LINK_SECRET: 'c'.repeat(64), NODE_LINK_PORT: String(port) };
		const wake = () =>
			fetch(`http://127.0.0.1:${port}/wake`, {
				method: 'POST',
				headers: { authorization: `Bearer ${link.LINK_SECRET}` },
				body: '{"topic":"dm"}'
			});

		await startServices({ dev: false, env: { ...env(false), ...link } });
		await expect(wake()).rejects.toThrow();
		await getServices().shutdown();

		await startServices({
			dev: false,
			env: { ...env(true), ...link },
			startBot: fakeBot().start
		});
		expect((await wake()).status).toBe(204);
		const dm = vi.fn();
		getServices().link.onWake('dm', dm);
		await wake();
		expect(dm).toHaveBeenCalled();
		const api = await openServices({ dev: false, role: 'api', env: { ...env(true), ...link } });
		try {
			const notified = new Promise<void>((done) => getServices().link.onWake('scrim', done));
			api.scrims.changed();
			await notified;
		} finally {
			await api.shutdown();
		}
		await getServices().shutdown();
		await expect(wake()).rejects.toThrow();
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
