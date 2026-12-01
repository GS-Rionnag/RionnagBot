/** One bot for every server: global commands, feature-owned components and event listeners. */
import {
	ApplicationCommandOptionType,
	DiscordAPIError,
	Events,
	GatewayIntentBits,
	MessageFlags,
	Partials,
	Routes,
	type Interaction
} from 'discord.js';
import { describe, expect, test, vi } from 'vitest';
import { createClient, startBot } from '../src/lib/server/bot/bot.ts';
import { restCommandApi, syncCommands, type CommandApi } from '../src/lib/server/bot/commands.ts';
import { componentId, loadFeatures } from '../src/lib/server/bot/features.ts';
import { bindFeatureEvents, routeInteraction } from '../src/lib/server/bot/router.ts';
import type { Feature } from '../src/lib/server/bot/types.ts';
import { Secret, type Config } from '../src/lib/server/config.ts';
import { DEFAULT_DM_LIMITS } from '../src/lib/server/features/conversations/limits.ts';
import { silentLogger } from './helpers.ts';

const GUILD = '200000000000000001';
const OTHER_GUILD = '200000000000000002';
const config: Config = {
	rootDir: '/tmp/x',
	dataDir: '/tmp/x/data',
	databasePath: '/tmp/x/data/db',
	botEnabled: true,
	sidecarEnabled: false,
	apiPort: 8103,
	discordToken: new Secret('fake-token'),
	clientId: '111111111111111111',
	clientSecret: new Secret('fake-secret'),
	publicOrigin: 'https://esports.example',
	host: '127.0.0.1',
	port: 8100,
	sidecarPort: 8101,
	commandSync: 'upsert',
	ownerDiscordId: null,
	dmRecipients: [],
	opponentDms: true,
	outreach: { perHour: 6, personSeconds: 86_400, unansweredMessages: 2, onlyTo: [] },
	conversationExpirySeconds: 86_400,
	dms: {
		aiEnabled: false,
		codex: {
			backend: 'app-server',
			executable: 'codex',
			model: 'gpt-6-luna',
			effort: 'medium',
			timeoutSeconds: 60
		},
		assistantName: 'Scrim assistant',
		assistantAvatarUrl: null,
		timeZone: 'America/New_York',
		debounce: { firstSeconds: 5, seconds: 2, maxSeconds: 20 },
		limits: DEFAULT_DM_LIMITS
	},
	advert: {
		channelId: null,
		bumpAfterMessages: 5,
		minGapSeconds: 900,
		slowmodeSeconds: 0,
		itemsPerTeam: 3,
		numberHoldSeconds: 86_400,
		maxChars: 2000
	}
};

function fixtures() {
	const calls = {
		uwuCommand: vi.fn(),
		adminCommand: vi.fn(),
		uwuButton: vi.fn(),
		teamButton: vi.fn(),
		teamMessage: vi.fn(),
		uwuMessage: vi.fn(),
		join: vi.fn()
	};
	const features: Feature[] = [
		{
			key: 'uwuify',
			intents: [GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
			commands: [{ definition: { name: 'uwuify', description: 'u' }, execute: calls.uwuCommand }],
			components: [{ name: 'x', execute: calls.uwuButton }],
			events: { messageCreate: calls.uwuMessage }
		},
		{
			key: 'teams',
			intents: [GatewayIntentBits.GuildMembers, GatewayIntentBits.GuildMessages],
			partials: [Partials.GuildMember],
			commands: [
				{
					definition: { name: 'admin', description: 'a', dm_permission: true },
					execute: calls.adminCommand
				}
			],
			components: [{ name: 'x', execute: calls.teamButton }],
			events: { messageCreate: calls.teamMessage, guildMemberAdd: calls.join }
		}
	];
	return { calls, features, loaded: loadFeatures(features) };
}

function command(guildId: string | null, commandName: string, commandGuildId: string | null = null) {
	return {
		replied: false,
		deferred: false,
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
		replied: false,
		deferred: false,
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
const route = (loaded: ReturnType<typeof fixtures>['loaded'], value: object) =>
	routeInteraction(asInteraction(value), loaded, silentLogger);
const privately = (content: string | RegExp) => ({
	content: typeof content === 'string' ? content : expect.stringMatching(content),
	flags: MessageFlags.Ephemeral
});
const settle = () => new Promise((done) => setImmediate(done));

describe('loading features', () => {
	test('rejects repeated features, commands and components', () => {
		const { features } = fixtures();
		const [uwu, teams] = features;
		expect(() => loadFeatures([uwu, uwu])).toThrow(/uwuify/);
		expect(() => loadFeatures([uwu, { ...teams, commands: uwu.commands }])).toThrow(
			/Duplicate command: uwuify/
		);
		expect(() =>
			loadFeatures([{ ...uwu, components: [...uwu.components, ...uwu.components] }])
		).toThrow(/Duplicate component: uwuify:x/);
		expect(() =>
			loadFeatures([{ ...uwu, components: [{ name: 'a:b', execute: vi.fn() }] }])
		).toThrow(/":"/);
	});

	test('builds component ids that name their feature', () => {
		expect(componentId('conversations', 'close', '42')).toBe('conversations:close:42');
		expect(() => componentId('teams', 'review', 'a:b')).toThrow();
		expect(() => componentId('teams', 'a:b')).toThrow();
		expect(() => componentId('teams', 'review', 'x'.repeat(100))).toThrow();
	});
});

describe('interaction routing', () => {
	test('runs a global command in any server', async () => {
		const { loaded, calls } = fixtures();
		for (const guild of [GUILD, OTHER_GUILD]) {
			expect(await route(loaded, command(guild, 'uwuify'))).toBe('handled');
		}
		expect(calls.uwuCommand).toHaveBeenCalledTimes(2);
	});

	test('rejects a command in DMs unless its definition allows them', async () => {
		const { loaded, calls } = fixtures();
		const refused = command(null, 'uwuify');
		expect(await route(loaded, refused)).toBe('handled');
		expect(refused.reply).toHaveBeenCalledWith(privately(/server/i));
		expect(calls.uwuCommand).not.toHaveBeenCalled();
		await route(loaded, command(null, 'admin'));
		expect(calls.adminCommand).toHaveBeenCalledTimes(1);
	});

	test('does not run a command left over from the old design', async () => {
		const { loaded, calls } = fixtures();
		for (const old of [command(GUILD, 'promote', GUILD), command(GUILD, 'uwuify', GUILD)]) {
			expect(await route(loaded, old)).toBe('handled');
			expect(old.reply).toHaveBeenCalledWith(privately(/no longer available/i));
		}
		expect(calls.uwuCommand).not.toHaveBeenCalled();
	});

	test('runs a guild command only with the same invoking and registering guild', async () => {
		const { loaded, calls } = fixtures();
		const scoped = withGuildCommand(loaded, calls.adminCommand);
		await route(scoped, command(GUILD, 'team-invite', GUILD));
		for (const rejected of [command(GUILD, 'team-invite', OTHER_GUILD), command(GUILD, 'team-invite')]) {
			await route(scoped, rejected);
			expect(rejected.reply).toHaveBeenCalledWith(privately(/no longer available/i));
		}
		expect(calls.adminCommand).toHaveBeenCalledTimes(1);
	});

	test('sends a component only to the feature it names, in servers and DMs', async () => {
		const { loaded, calls } = fixtures();
		expect(await route(loaded, component(GUILD, componentId('uwuify', 'x', '7')))).toBe('handled');
		expect(calls.uwuButton).toHaveBeenCalledWith(expect.anything(), ['7']);
		expect(calls.teamButton).not.toHaveBeenCalled();
		await route(loaded, component(null, 'teams:x', true));
		expect(calls.teamButton).toHaveBeenCalledWith(expect.anything(), []);
		expect(calls.uwuButton).toHaveBeenCalledTimes(1);
	});

	test.each([
		'rionnag:review:accept:42',
		'scrims:x',
		'uwuify:unknown',
		'old-bot-button'
	])('says that the button %s is no longer active', async (customId) => {
		const { loaded, calls } = fixtures();
		const interaction = component(GUILD, customId);
		expect(await route(loaded, interaction)).toBe('handled');
		expect(interaction.reply).toHaveBeenCalledWith(privately('This button is no longer active.'));
		expect(calls.uwuButton).not.toHaveBeenCalled();
		expect(calls.teamButton).not.toHaveBeenCalled();
	});

	test('answers privately when a handler fails', async () => {
		const { loaded, calls } = fixtures();
		calls.uwuCommand.mockRejectedValueOnce(new Error('boom'));
		const interaction = command(GUILD, 'uwuify');
		expect(await route(loaded, interaction)).toBe('handled');
		expect(interaction.reply).toHaveBeenCalledWith(privately(/something went wrong/i));
		calls.uwuCommand.mockRejectedValueOnce(new Error('boom'));
		const deferred = { ...command(GUILD, 'uwuify'), deferred: true };
		deferred.followUp.mockRejectedValueOnce(new Error('also gone'));
		expect(await route(loaded, deferred)).toBe('handled');
		expect(deferred.followUp).toHaveBeenCalled();
	});

	test('leaves other interactions, such as autocomplete, to event listeners', async () => {
		const { loaded } = fixtures();
		const other = {
			isChatInputCommand: () => false,
			isMessageComponent: () => false,
			isModalSubmit: () => false
		};
		expect(await route(loaded, other)).toBe('ignored');
	});
});

describe('gateway events', () => {
	test('reach every feature that listens, and one failure does not stop the others', async () => {
		const { loaded, calls } = fixtures();
		const log = { ...silentLogger, error: vi.fn() };
		const client = createClient(loaded);
		bindFeatureEvents(client, loaded, log);
		calls.uwuMessage.mockImplementationOnce(() => {
			throw new Error('listener failed');
		});
		client.emit(Events.MessageCreate, { guildId: GUILD } as never);
		client.emit(Events.GuildMemberAdd, { id: '1' } as never);
		await settle();
		expect(calls.uwuMessage).toHaveBeenCalledTimes(1);
		expect(calls.teamMessage).toHaveBeenCalledTimes(1);
		expect(calls.join).toHaveBeenCalledTimes(1);
		expect(log.error).toHaveBeenCalledWith(
			expect.stringContaining('uwuify messageCreate'),
			expect.any(Error)
		);
		await client.destroy();
	});
});

function withGuildCommand(loaded: ReturnType<typeof loadFeatures>, execute = vi.fn()) {
	return {
		...loaded,
		commands: new Map(loaded.commands).set('team-invite', {
			scope: 'guild',
			definition: { name: 'team-invite', description: 'Show team invites' },
			execute
		})
	};
}

function fakeApi(guildCommands: Record<string, string[]> = {}) {
	const guilds = new Map(Object.entries(guildCommands));
	return {
		guilds,
		upsert: vi.fn<CommandApi['upsert']>().mockResolvedValue(undefined),
		upsertGuild: vi.fn<CommandApi['upsertGuild']>().mockResolvedValue(undefined),
		replace: vi.fn<CommandApi['replace']>().mockResolvedValue(undefined),
		replaceGuild: vi.fn<CommandApi['replaceGuild']>(async (guildId, bodies) => {
			if (bodies.length) guilds.set(guildId, bodies.map(({ name }) => name));
			else guilds.delete(guildId);
		})
	};
}

describe('command sync', () => {
	test('registers every feature’s commands globally, and none to a server', async () => {
		const { loaded } = fixtures();
		const api = fakeApi();
		await syncCommands(api, loaded, 'upsert', silentLogger, [GUILD]);
		expect(api.upsert.mock.calls.map(([body]) => [body.name, body.dm_permission])).toEqual([
			['uwuify', false],
			['admin', true]
		]);
		expect(api.replace).not.toHaveBeenCalled();
		expect(api.replaceGuild).not.toHaveBeenCalled();
	});

	test.each(['upsert', 'replace'] as const)('installs guild commands in each guild in %s mode', async (mode) => {
		const { loaded } = fixtures();
		const api = fakeApi();
		const scoped = withGuildCommand(loaded);
		const body = scoped.commands.get('team-invite')!.definition;
		await syncCommands(api, scoped, mode, silentLogger, [GUILD, OTHER_GUILD]);
		if (mode === 'upsert') {
			expect(api.upsertGuild.mock.calls).toEqual([[GUILD, body], [OTHER_GUILD, body]]);
			expect(api.upsert.mock.calls.map(([definition]) => definition.name)).not.toContain('team-invite');
		} else {
			expect(api.replaceGuild.mock.calls).toEqual([[GUILD, [body]], [OTHER_GUILD, [body]]]);
			expect(api.replace.mock.calls[0][0].map(({ name }) => name)).not.toContain('team-invite');
		}
	});

	test('replace sets the global list exactly and removes old server commands', async () => {
		const { loaded } = fixtures();
		const api = fakeApi({ [GUILD]: ['site', 'promote'], [OTHER_GUILD]: ['uwuify'] });
		await syncCommands(api, loaded, 'replace', silentLogger, [GUILD, OTHER_GUILD]);
		expect(api.replace).toHaveBeenCalledTimes(1);
		expect(api.replace.mock.calls[0][0].map((body) => body.name)).toEqual(['uwuify', 'admin']);
		expect(api.guilds.size).toBe(0);
		expect(api.upsert).not.toHaveBeenCalled();
	});

	test('keeps old server commands when the global list could not be saved', async () => {
		const { loaded } = fixtures();
		const api = fakeApi({ [GUILD]: ['site'] });
		api.replace.mockRejectedValueOnce(new Error('unavailable'));
		await syncCommands(api, loaded, 'replace', silentLogger, [GUILD]);
		expect(api.replaceGuild).not.toHaveBeenCalled();
	});

	test('one server that cannot be cleared does not stop the others', async () => {
		const { loaded } = fixtures();
		const api = fakeApi({ [OTHER_GUILD]: ['site'] });
		api.replaceGuild.mockRejectedValueOnce(new Error('Missing Access'));
		await syncCommands(api, loaded, 'replace', silentLogger, [GUILD, OTHER_GUILD]);
		expect(api.replaceGuild).toHaveBeenCalledTimes(2);
	});

	test('off calls nothing', async () => {
		const { loaded } = fixtures();
		const api = fakeApi();
		await syncCommands(api, loaded, 'off', silentLogger, [GUILD]);
		for (const call of [api.upsert, api.upsertGuild, api.replace, api.replaceGuild]) expect(call).not.toHaveBeenCalled();
	});

	test('one rejected command does not stop the next', async () => {
		const { loaded } = fixtures();
		const api = fakeApi();
		api.upsert.mockRejectedValueOnce(
			new DiscordAPIError({ code: 50035, message: 'Invalid Form Body' }, 50035, 400, 'POST', '', {
				body: undefined,
				files: undefined
			})
		);
		await syncCommands(api, loaded, 'upsert', silentLogger, []);
		expect(api.upsert).toHaveBeenCalledTimes(2);
	});

	test('uses the application command routes', async () => {
		const rest = { post: vi.fn(), put: vi.fn() };
		const api = restCommandApi(rest, config.clientId);
		const body = {
			name: 'alpha',
			description: 'a',
			options: [{ type: ApplicationCommandOptionType.User as const, name: 'u', description: 'u' }]
		};
		await api.upsert(body);
		await api.upsertGuild(GUILD, body);
		await api.replace([body]);
		await api.replaceGuild(GUILD, []);
		expect(rest.post).toHaveBeenCalledWith(Routes.applicationCommands(config.clientId), { body });
		expect(rest.post).toHaveBeenCalledWith(Routes.applicationGuildCommands(config.clientId, GUILD), { body });
		expect(rest.put.mock.calls).toEqual([
			[Routes.applicationCommands(config.clientId), { body: [body] }],
			[Routes.applicationGuildCommands(config.clientId, GUILD), { body: [] }]
		]);
	});
});

describe('bot client', () => {
	test('asks for the union of the features’ intents and partials', async () => {
		const { loaded } = fixtures();
		const client = createClient(loaded);
		expect(client.options.intents.bitfield).toBe(
			GatewayIntentBits.Guilds | GatewayIntentBits.GuildMembers |
				GatewayIntentBits.GuildMessages | GatewayIntentBits.MessageContent
		);
		expect(client.options.partials).toEqual([Partials.GuildMember]);
		expect(client.options.allowedMentions).toEqual({ parse: [] });
		await client.destroy();
	});

	test('wires routing, events and command sync when the bot starts or joins a guild', async () => {
		const { loaded, calls } = fixtures();
		const scoped = withGuildCommand(loaded);
		const api = fakeApi({ [GUILD]: ['site'] });
		const client = createClient(scoped);
		const login = vi.spyOn(client, 'login').mockResolvedValue('fake-token');
		const identity = vi.spyOn(client.rest, 'get').mockResolvedValue({ id: config.clientId });
		const bot = await startBot({
			config: { ...config, commandSync: 'replace' }, features: scoped, log: silentLogger, client, api
		});
		expect(identity).toHaveBeenCalledWith(Routes.oauth2CurrentApplication());
		expect(identity.mock.invocationCallOrder[0]).toBeLessThan(login.mock.invocationCallOrder[0]);
		expect(login).toHaveBeenCalledWith('fake-token');
		expect(api.replace).not.toHaveBeenCalled();

		client.guilds.cache.set(GUILD, {} as never);
		client.emit(Events.ClientReady, { application: { id: config.clientId } } as never);
		await settle();
		expect(api.replace).toHaveBeenCalledTimes(1);
		const body = scoped.commands.get('team-invite')!.definition;
		expect(api.replaceGuild.mock.calls).toEqual([[GUILD, [body]]]);

		client.emit(Events.GuildCreate, { id: OTHER_GUILD } as never);
		await settle();
		expect(api.upsertGuild.mock.calls).toEqual([[OTHER_GUILD, body]]);

		client.emit(Events.InteractionCreate, asInteraction(command(GUILD, 'uwuify')));
		client.emit(Events.MessageCreate, { guildId: GUILD } as never);
		await settle();
		expect(calls.uwuCommand).toHaveBeenCalledTimes(1);
		expect(calls.uwuMessage).toHaveBeenCalledTimes(1);
		await bot.stop();
	});

	test('refuses the gateway when the client ID belongs to another application', async () => {
		const { loaded } = fixtures();
		const api = fakeApi();
		const client = createClient(loaded);
		const login = vi.spyOn(client, 'login').mockResolvedValue('fake-token');
		vi.spyOn(client.rest, 'get').mockResolvedValue({ id: '999999999999999999' });
		await expect(
			startBot({ config, features: loaded, log: silentLogger, client, api })
		).rejects.toThrow('DISCORD_CLIENT_ID');
		expect(login).not.toHaveBeenCalled();
		expect(api.upsert).not.toHaveBeenCalled();
		await client.destroy();
	});
});
