import { DiscordAPIError, Events, MessageFlags, Routes, type Interaction } from 'discord.js';
import { describe, expect, test, vi } from 'vitest';
import { createClient, startBot } from '../src/lib/server/bot/bot.ts';
import { restCommandApi, syncCommands, type CommandApi } from '../src/lib/server/bot/commands.ts';
import { buildRegistry, componentId, loadServers } from '../src/lib/server/bot/registry.ts';
import { bindGuildEvents, routeInteraction } from '../src/lib/server/bot/router.ts';
import type { ServerModule } from '../src/lib/server/bot/types.ts';
import { Secret, type Config } from '../src/lib/server/config.ts';
import type { Db } from '../src/lib/server/db/index.ts';
import { buildModules } from '../src/lib/server/servers/index.ts';
import { fakeDiscord } from './discord-fake.ts';
import { silentLogger } from './helpers.ts';

/** These tests never reach a handler that stores anything. */
const noDatabase = {} as Db;
const realModules = () =>
	buildModules(config, noDatabase, silentLogger, { discord: fakeDiscord(), changed: () => {} });
const RIONNAG = '1554260744327929987';
const THIRD = '1549838808680374293';
const UNKNOWN = '123456789012345678';
const config: Config = {
	rootDir: '/tmp/x',
	dataDir: '/tmp/x/data',
	databasePath: '/tmp/x/data/db',
	botEnabled: true,
	sidecarEnabled: false,
	discordToken: new Secret('fake-token'),
	clientId: '111111111111111111',
	clientSecret: new Secret('fake-secret'),
	publicOrigin: 'https://esports.example',
	host: '127.0.0.1',
	port: 8100,
	sidecarPort: 8101,
	commandSync: 'upsert',
	guilds: { rionnag: RIONNAG, thirdEye: THIRD },
	reviewChannels: {},
	dmRecipients: []
};

function fixtures() {
	const calls = {
		alpha: vi.fn(),
		uwu: vi.fn(),
		review: vi.fn(),
		join: vi.fn(),
		leave: vi.fn(),
		message: vi.fn()
	};
	const modules: ServerModule[] = [
		{
			key: 'rionnag',
			intents: [],
			commands: [{ definition: { name: 'alpha', description: 'a' }, execute: calls.alpha }],
			components: [{ name: 'review', execute: calls.review }],
			events: { guildMemberAdd: calls.join, guildMemberRemove: calls.leave }
		},
		{
			key: 'third_eye',
			intents: [],
			commands: [{ definition: { name: 'uwuify', description: 'u' }, execute: calls.uwu }],
			components: [],
			events: { messageCreate: calls.message }
		}
	];
	return { calls, modules, servers: loadServers(buildRegistry(config), modules) };
}

function fakeApi() {
	return {
		upsert: vi.fn<CommandApi['upsert']>().mockResolvedValue(undefined),
		replaceGuild: vi.fn<CommandApi['replaceGuild']>().mockResolvedValue(undefined),
		replaceGlobal: vi.fn<CommandApi['replaceGlobal']>().mockResolvedValue(undefined)
	};
}

const base = { replied: false, deferred: false };
function command(guildId: string | null, commandName: string, commandGuildId = guildId) {
	return {
		...base,
		guildId,
		commandName,
		commandGuildId,
		reply: vi.fn(),
		followUp: vi.fn(),
		isChatInputCommand: () => true,
		isMessageComponent: () => false,
		isModalSubmit: () => false
	};
}
function component(guildId: string | null, customId: string, modal = false) {
	return {
		...base,
		guildId,
		customId,
		reply: vi.fn(),
		followUp: vi.fn(),
		isChatInputCommand: () => false,
		isMessageComponent: () => !modal,
		isModalSubmit: () => modal
	};
}
const asInteraction = (value: object) => value as unknown as Interaction;
const route = (servers: ReturnType<typeof fixtures>['servers'], value: object) =>
	routeInteraction(servers, asInteraction(value), silentLogger);

describe('server registry', () => {
	test('declares both servers with separate data folders', () => {
		const profiles = buildRegistry(config);
		expect(profiles.map((p) => [p.key, p.guildId])).toEqual([
			['rionnag', RIONNAG],
			['third_eye', THIRD]
		]);
		expect(profiles[1].dataDir.replaceAll('\\', '/')).toMatch(/data\/servers\/third_eye$/);
	});

	test('the real modules register only their own commands', async () => {
		const servers = loadServers(buildRegistry(config), realModules());
		const names = servers.map((s) => s.module.commands.map((c) => c.definition.name));
		expect(names).toEqual([['site', 'promote'], ['uwuify']]);
		expect(servers.map((s) => s.module.components.map((c) => c.name))).toEqual([['review'], []]);
		const interaction = command(RIONNAG, 'site');
		expect(await route(servers, interaction)).toBe('handled');
		expect(interaction.reply).toHaveBeenCalledWith({
			content: expect.stringContaining('https://esports.example'),
			flags: MessageFlags.Ephemeral
		});
	});

	test('only The Third Eye reads messages, and only Rionnag watches members', () => {
		const [rionnag, third] = realModules();
		expect(Object.keys(rionnag.events)).toEqual(['guildMemberRemove']);
		expect(Object.keys(third.events)).toEqual(['messageCreate']);
	});

	test('does nothing when someone joins: no gate, role or message', () => {
		for (const module of realModules()) expect(module.events.guildMemberAdd).toBeUndefined();
	});

	test('rejects duplicate, missing or unknown server definitions', () => {
		const { modules } = fixtures();
		const [first, second] = buildRegistry(config);
		expect(() => loadServers([first, first], modules)).toThrow();
		expect(() => loadServers([first, { ...second, guildId: first.guildId }], modules)).toThrow();
		expect(() => loadServers([first, second], [modules[0]])).toThrow();
		expect(() => loadServers([first], modules)).toThrow();
		const doubled = { ...modules[0], commands: [...modules[0].commands, ...modules[0].commands] };
		expect(() => loadServers([first, second], [doubled, modules[1]])).toThrow(/alpha/);
	});

	test('builds component ids that carry their server', () => {
		expect(componentId('rionnag', 'review', 'accept', '42')).toBe('rionnag:review:accept:42');
		expect(() => componentId('rionnag', 'review', 'a:b')).toThrow();
		expect(() => componentId('rionnag', 'review', 'x'.repeat(100))).toThrow();
	});
});

describe('interaction routing', () => {
	test('runs a command only in the server that owns it', async () => {
		const { servers, calls } = fixtures();
		expect(await route(servers, command(RIONNAG, 'alpha'))).toBe('handled');
		expect(await route(servers, command(THIRD, 'uwuify'))).toBe('handled');
		for (const wrong of [
			command(THIRD, 'alpha'),
			command(RIONNAG, 'uwuify'),
			command(UNKNOWN, 'alpha'),
			command(null, 'alpha'),
			command(RIONNAG, 'alpha', null),
			command(RIONNAG, 'alpha', THIRD)
		]) {
			expect(await route(servers, wrong)).toBe('ignored');
			expect(wrong.reply).not.toHaveBeenCalled();
		}
		expect(calls.alpha).toHaveBeenCalledTimes(1);
		expect(calls.uwu).toHaveBeenCalledTimes(1);
	});

	test('checks the server on every component and modal', async () => {
		const { servers, calls } = fixtures();
		const id = componentId('rionnag', 'review', 'accept', '42');
		expect(await route(servers, component(RIONNAG, id))).toBe('handled');
		expect(await route(servers, component(RIONNAG, id, true))).toBe('handled');
		expect(calls.review).toHaveBeenLastCalledWith(expect.anything(), ['accept', '42']);
		for (const wrong of [
			component(THIRD, id),
			component(UNKNOWN, id),
			component(null, id),
			component(RIONNAG, 'third_eye:review'),
			component(RIONNAG, 'old-bot-button'),
			component(RIONNAG, 'rionnag:unknown')
		]) {
			expect(await route(servers, wrong)).toBe('ignored');
		}
		expect(calls.review).toHaveBeenCalledTimes(2);
	});

	test('answers privately when a handler fails', async () => {
		const { servers, calls } = fixtures();
		calls.alpha.mockRejectedValueOnce(new Error('boom'));
		const interaction = command(RIONNAG, 'alpha');
		expect(await route(servers, interaction)).toBe('handled');
		expect(interaction.reply).toHaveBeenCalledWith({
			content: expect.stringMatching(/something went wrong/i),
			flags: MessageFlags.Ephemeral
		});
		calls.alpha.mockRejectedValueOnce(new Error('boom'));
		const deferred = { ...command(RIONNAG, 'alpha'), deferred: true };
		deferred.followUp.mockRejectedValueOnce(new Error('also gone'));
		expect(await route(servers, deferred)).toBe('handled');
		expect(deferred.followUp).toHaveBeenCalled();
	});
});

describe('gateway events', () => {
	test('deliver only to the module of the event guild', async () => {
		const { servers, calls } = fixtures();
		const client = createClient(servers);
		bindGuildEvents(client, servers, silentLogger);
		const emit = (event: string, payload: object) => client.emit(event, payload as never);
		for (const guild of [THIRD, UNKNOWN]) {
			emit(Events.GuildMemberAdd, { guild: { id: guild } });
			emit(Events.GuildMemberRemove, { guild: { id: guild } });
		}
		for (const guildId of [RIONNAG, UNKNOWN, null]) emit(Events.MessageCreate, { guildId });
		await new Promise((done) => setImmediate(done));
		expect(calls.join).not.toHaveBeenCalled();
		expect(calls.leave).not.toHaveBeenCalled();
		expect(calls.message).not.toHaveBeenCalled();
		emit(Events.GuildMemberAdd, { guild: { id: RIONNAG } });
		emit(Events.GuildMemberRemove, { guild: { id: RIONNAG } });
		emit(Events.MessageCreate, { guildId: THIRD });
		await new Promise((done) => setImmediate(done));
		expect(calls.join).toHaveBeenCalledTimes(1);
		expect(calls.leave).toHaveBeenCalledTimes(1);
		expect(calls.message).toHaveBeenCalledTimes(1);
		await client.destroy();
	});

	test('a failing listener does not crash the process', async () => {
		const { servers, calls } = fixtures();
		calls.join.mockImplementationOnce(() => {
			throw new Error('listener failed');
		});
		const log = { ...silentLogger, error: vi.fn() };
		const client = createClient(servers);
		bindGuildEvents(client, servers, log);
		client.emit(Events.GuildMemberAdd, { guild: { id: RIONNAG } } as never);
		await new Promise((done) => setImmediate(done));
		expect(log.error).toHaveBeenCalled();
		await client.destroy();
	});
});

describe('command sync', () => {
	test('upsert adds only to configured servers and never touches globals', async () => {
		const { servers } = fixtures();
		const api = fakeApi();
		await syncCommands(api, servers, 'upsert', silentLogger);
		expect(api.upsert.mock.calls.map(([guild, body]) => [guild, body.name])).toEqual([
			[RIONNAG, 'alpha'],
			[THIRD, 'uwuify']
		]);
		expect(api.replaceGuild).not.toHaveBeenCalled();
		expect(api.replaceGlobal).not.toHaveBeenCalled();
	});

	test('upsert leaves a server with no commands completely alone', async () => {
		const api = fakeApi();
		const [rionnag, third] = realModules();
		const servers = loadServers(buildRegistry(config), [rionnag, { ...third, commands: [] }]);
		await syncCommands(api, servers, 'upsert', silentLogger);
		expect(new Set(api.upsert.mock.calls.map(([guild]) => guild))).toEqual(new Set([RIONNAG]));
	});

	test('replace sets each server list exactly and clears global commands', async () => {
		const { servers } = fixtures();
		const api = fakeApi();
		await syncCommands(api, servers, 'replace', silentLogger);
		expect(api.replaceGuild.mock.calls.map(([guild]) => guild)).toEqual([RIONNAG, THIRD]);
		expect(api.replaceGlobal).toHaveBeenCalledWith([]);
		expect(api.upsert).not.toHaveBeenCalled();
	});

	test('off calls nothing', async () => {
		const { servers } = fixtures();
		const api = fakeApi();
		await syncCommands(api, servers, 'off', silentLogger);
		for (const call of Object.values(api)) expect(call).not.toHaveBeenCalled();
	});

	test('one unavailable server does not stop the other', async () => {
		const { servers } = fixtures();
		const api = fakeApi();
		api.upsert.mockRejectedValueOnce(
			new DiscordAPIError({ code: 50001, message: 'Missing Access' }, 50001, 403, 'POST', '', {
				body: undefined,
				files: undefined
			})
		);
		await syncCommands(api, servers, 'upsert', silentLogger);
		expect(api.upsert).toHaveBeenCalledTimes(2);
	});

	test('uses guild routes for guild commands', async () => {
		const rest = { post: vi.fn(), put: vi.fn() };
		const api = restCommandApi(rest, config.clientId);
		const body = { name: 'alpha', description: 'a' };
		await api.upsert(RIONNAG, body);
		await api.replaceGuild(THIRD, [body]);
		await api.replaceGlobal([]);
		expect(rest.post).toHaveBeenCalledWith(
			Routes.applicationGuildCommands(config.clientId, RIONNAG),
			{ body }
		);
		expect(rest.put.mock.calls).toEqual([
			[Routes.applicationGuildCommands(config.clientId, THIRD), { body: [body] }],
			[Routes.applicationCommands(config.clientId), { body: [] }]
		]);
	});
});

describe('bot client', () => {
	test('wires routing and sync without enabling unconfigured servers', async () => {
		const { servers, calls } = fixtures();
		const api = fakeApi();
		const client = createClient(servers);
		const login = vi.spyOn(client, 'login').mockResolvedValue('fake-token');
		const identity = vi.spyOn(client.rest, 'get').mockResolvedValue({ id: config.clientId });
		const bot = await startBot({ config, servers, log: silentLogger, client, api });
		expect(identity).toHaveBeenCalledWith(Routes.oauth2CurrentApplication());
		expect(identity.mock.invocationCallOrder[0]).toBeLessThan(login.mock.invocationCallOrder[0]);
		expect(login).toHaveBeenCalledWith('fake-token');
		expect(client.options.allowedMentions).toEqual({ parse: [] });

		client.emit(Events.GuildCreate, { id: UNKNOWN } as never);
		await new Promise((done) => setImmediate(done));
		expect(api.upsert).not.toHaveBeenCalled();

		client.emit(Events.GuildCreate, { id: THIRD } as never);
		await new Promise((done) => setImmediate(done));
		expect(api.upsert.mock.calls.map(([guild]) => guild)).toEqual([THIRD]);

		api.upsert.mockClear();
		client.emit(Events.ClientReady, { application: { id: config.clientId } } as never);
		await new Promise((done) => setImmediate(done));
		expect(api.upsert.mock.calls.map(([guild]) => guild)).toEqual([RIONNAG, THIRD]);

		client.emit(Events.InteractionCreate, asInteraction(command(THIRD, 'alpha')));
		client.emit(Events.InteractionCreate, asInteraction(command(RIONNAG, 'alpha')));
		await new Promise((done) => setImmediate(done));
		expect(calls.alpha).toHaveBeenCalledTimes(1);
		await bot.stop();
	});

	test('refuses the gateway when the client ID belongs to another application', async () => {
		const { servers } = fixtures();
		const api = fakeApi();
		const client = createClient(servers);
		const login = vi.spyOn(client, 'login').mockResolvedValue('fake-token');
		vi.spyOn(client.rest, 'get').mockResolvedValue({ id: '999999999999999999' });
		await expect(startBot({ config, servers, log: silentLogger, client, api }))
			.rejects.toThrow('DISCORD_CLIENT_ID');
		expect(login).not.toHaveBeenCalled();
		expect(api.upsert).not.toHaveBeenCalled();
		await client.destroy();
	});
});
