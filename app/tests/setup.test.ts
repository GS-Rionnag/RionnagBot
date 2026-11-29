/** `/setup`: the permission check, what it creates, repairs, and the log channel poster. */
import {
	ApplicationCommandOptionType,
	ChannelType,
	MessageFlags,
	OverwriteType,
	PermissionFlagsBits,
	RESTJSONErrorCodes
} from 'discord.js';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { SCRIM_POST_GUILD_ID } from '../src/lib/server/config.ts';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { createTeams, teamsFeature, type Teams } from '../src/lib/server/features/teams/index.ts';
import { silentLogger } from './helpers.ts';
import {
	BOT,
	discordError,
	EVERYDAY,
	fakeTeamDiscord,
	MANAGEMENT,
	type FakeTeamDiscord
} from './team-discord-fake.ts';

const GUILD = '200000000000000001';
const OWNER = '100000000000000001';
const RUNNER = '100000000000000002';
const PLAYER = '100000000000000003';
const GAME = 'marvel-rivals';

let db: Db;
let discord: FakeTeamDiscord;
let teams: Teams;
let runnerRole: string;

beforeEach(() => {
	db = openDatabase(':memory:');
	discord = fakeTeamDiscord();
	discord.addServer(GUILD, { ownerId: OWNER });
	runnerRole = discord.addServerRole(GUILD, 'Staff', MANAGEMENT);
	discord.join(GUILD, OWNER, 'Olive');
	discord.join(GUILD, RUNNER, 'Remy', [runnerRole]);
	teams = createTeams({ db, discord, log: silentLogger, now: () => 1_800_000_000 });
});
afterEach(() => db.close());

const run = (userId = RUNNER, minimum = 'Diamond I', maximum = 'Grandmaster III', guildId = GUILD) =>
	teams.setup.runSetup(guildId, userId, GAME, minimum, maximum);

const team = () => teams.store.get(GUILD)!;
const server = () => discord.server(GUILD);
const channel = (id: string | null) => server().channels.get(id!)!;
const roleNamed = (name: string) => server().roles.filter((role) => role.name === name);
const overwrite = (channelId: string | null, targetId: string) =>
	channel(channelId).overwrites.find((o) => o.id === targetId);
const allows = (channelId: string | null, targetId: string, bit: bigint) =>
	Boolean((overwrite(channelId, targetId)?.allow ?? 0n) & bit);
const denies = (channelId: string | null, targetId: string, bit: bigint) =>
	Boolean((overwrite(channelId, targetId)?.deny ?? 0n) & bit);

const nothingCreated = () => {
	expect(discord.createRole).not.toHaveBeenCalled();
	expect(discord.createChannel).not.toHaveBeenCalled();
	expect(discord.createWebhook).not.toHaveBeenCalled();
	expect(discord.createInvite).not.toHaveBeenCalled();
	expect(discord.addRole).not.toHaveBeenCalled();
	expect(teams.store.get(GUILD)).toBeNull();
};

const missingFrom = (result: Awaited<ReturnType<typeof run>>) => {
	expect(result).toMatchObject({ ok: false, reason: 'missing' });
	return (result as { missing: string[] }).missing;
};

describe('the permission check', () => {
	test('lists what the person lacks and changes nothing', async () => {
		const staff = server().roles.find((role) => role.id === runnerRole)!;
		staff.permissions = MANAGEMENT & ~PermissionFlagsBits.ManageRoles;
		const missing = missingFrom(await run());
		expect(missing).toEqual([expect.stringMatching(/^You need.*Manage Roles/)]);
		nothingCreated();
	});

	test('lists every missing permission of both the person and the bot', async () => {
		server().roles.find((role) => role.id === runnerRole)!.permissions = 0n;
		server().roles.find((role) => role.name === 'Rionnag')!.permissions =
			PermissionFlagsBits.ManageRoles;
		const missing = missingFrom(await run()).join('\n');
		for (const name of ['Manage Channels', 'Manage Webhooks', 'Manage Threads', 'Create Invite']) {
			expect(missing).toContain(`You need the ${name} permission.`);
			expect(missing).toContain(`I need the ${name} permission.`);
		}
		expect(missing).toContain('You need the Manage Roles permission.');
		expect(missing).not.toContain('I need the Manage Roles permission.');
		nothingCreated();
	});

	test('asks for the permissions the bot needs to post', async () => {
		server().roles[0].permissions = EVERYDAY & ~PermissionFlagsBits.SendMessages;
		expect(missingFrom(await run())).toEqual(['I need the Send Messages permission.']);
		nothingCreated();
	});

	test('reports a bot role with no room below it', async () => {
		const bot = server().members.get(BOT)!;
		server().roles[0].permissions = EVERYDAY | MANAGEMENT;
		bot.roles = [];
		expect(missingFrom(await run())).toEqual([expect.stringMatching(/My highest role/)]);
		nothingCreated();
	});

	test('reports a person with no role above the new ones', async () => {
		server().roles[0].permissions = EVERYDAY | MANAGEMENT;
		server().members.get(RUNNER)!.roles = [];
		expect(missingFrom(await run())).toEqual([expect.stringMatching(/Your highest role/)]);
		nothingCreated();
	});

	test('lets the server owner and administrators through without permissions or roles', async () => {
		expect(await run(OWNER)).toMatchObject({ ok: true });
		const admin = discord.addServerRole(GUILD, 'Admin', PermissionFlagsBits.Administrator);
		discord.join(GUILD, PLAYER, 'Ada', [admin]);
		expect(await run(PLAYER)).toMatchObject({ ok: true });
	});

	test('holds even an administrator bot to the role order', async () => {
		server().roles.find((role) => role.name === 'Rionnag')!.permissions =
			PermissionFlagsBits.Administrator;
		server().members.get(BOT)!.roles = [];
		server().roles[0].permissions = EVERYDAY | PermissionFlagsBits.Administrator;
		expect(missingFrom(await run(OWNER))).toEqual([expect.stringMatching(/My highest role/)]);
		nothingCreated();
	});

	test('on a repair, names team roles above the bot or the person', async () => {
		await run();
		const manager = team().managerRoleId!;
		discord.moveRole(GUILD, manager, 20);
		const missing = missingFrom(await run());
		expect(missing).toEqual([
			expect.stringMatching(/Your highest role.*@Manager/),
			expect.stringMatching(/Move my role above @Manager/)
		]);
	});

	test('on a repair, checks that the bot can still reach its channels', async () => {
		await run();
		const forum = channel(team().forumChannelId);
		forum.overwrites = [
			{ id: BOT, type: OverwriteType.Member, allow: 0n, deny: PermissionFlagsBits.ViewChannel }
		];
		expect(missingFrom(await run())).toEqual(['I need View Channels in #scrim-requests.']);
	});
});

describe('what setup refuses outright', () => {
	test.each([
		['the scrim post server', GAME, 'Gold I', 'Gold I', SCRIM_POST_GUILD_ID],
		['another game', 'chess', 'Gold I', 'Gold I', GUILD],
		['an unknown rank', GAME, 'Gold', 'Gold I', GUILD],
		['a reversed range', GAME, 'Gold I', 'Gold II', GUILD]
	])('%s', async (_name, game, minimum, maximum, guildId) => {
		if (!discord.servers.has(guildId)) discord.addServer(guildId, { ownerId: OWNER });
		discord.join(guildId, OWNER, 'Olive');
		const result = await teams.setup.runSetup(guildId, OWNER, game, minimum, maximum);
		expect(result).toMatchObject({ ok: false, reason: 'refused', message: expect.any(String) });
		nothingCreated();
	});
});

describe('the first run', () => {
	test('creates three roles, the channels, one webhook and one invite', async () => {
		const result = await run();
		expect(result).toMatchObject({ ok: true });
		const saved = team();
		expect(saved).toMatchObject({
			guildId: GUILD,
			name: 'Stars',
			game: GAME,
			status: 'active',
			rankMin: 'Diamond I',
			rankMax: 'Grandmaster III',
			createdBy: RUNNER
		});
		expect(discord.createRole.mock.calls.map(([, name]) => name)).toEqual([
			'Manager',
			'Member',
			'Tryout'
		]);
		expect(roleNamed('Manager')[0].id).toBe(saved.managerRoleId);
		expect([...server().channels.values()].map((c) => [c.name, c.type, c.parentId])).toEqual([
			['Marvel Rivals Esports', ChannelType.GuildCategory, null],
			['team-log', ChannelType.GuildText, saved.categoryId],
			['team-chat', ChannelType.GuildText, saved.categoryId],
			['scrim-requests', ChannelType.GuildForum, saved.categoryId]
		]);
		expect(server().webhooks).toEqual(new Map([[saved.webhookId, saved.forumChannelId]]));
		expect(saved.webhookToken).toBe(`token-${saved.webhookId}`);
		expect(server().invites).toEqual(new Map([[saved.discordInviteUrl, saved.logChannelId]]));
	});

	test('keeps the log read-only, the chat for the team and the forum for managers', async () => {
		await run();
		const { logChannelId, chatChannelId, forumChannelId } = team();
		const { managerRoleId: manager, memberRoleId: member, tryoutRoleId: tryout } = team();
		const { ViewChannel, SendMessages, SendMessagesInThreads, ManageThreads } = PermissionFlagsBits;

		expect(allows(logChannelId, GUILD, ViewChannel)).toBe(true);
		expect(denies(logChannelId, GUILD, SendMessages)).toBe(true);
		expect(denies(logChannelId, GUILD, SendMessagesInThreads)).toBe(true);
		expect(allows(logChannelId, BOT, SendMessages)).toBe(true);
		expect(overwrite(logChannelId, BOT)?.type).toBe(OverwriteType.Member);

		expect(denies(chatChannelId, GUILD, ViewChannel)).toBe(true);
		for (const role of [tryout!, member!, manager!]) {
			expect(allows(chatChannelId, role, ViewChannel)).toBe(true);
			expect(allows(chatChannelId, role, SendMessages)).toBe(true);
		}

		expect(denies(forumChannelId, GUILD, ViewChannel)).toBe(true);
		expect(allows(forumChannelId, manager!, ViewChannel)).toBe(true);
		expect(allows(forumChannelId, manager!, SendMessagesInThreads)).toBe(true);
		expect(allows(forumChannelId, manager!, ManageThreads)).toBe(true);
		expect(overwrite(forumChannelId, member!)).toBeUndefined();
		expect(overwrite(forumChannelId, tryout!)).toBeUndefined();
		expect(allows(forumChannelId, BOT, SendMessages)).toBe(true);
	});

	test('only sets permissions the bot itself holds', async () => {
		server().roles[0].permissions = EVERYDAY & ~PermissionFlagsBits.CreatePrivateThreads;
		await run();
		for (const { overwrites } of server().channels.values()) {
			for (const { allow, deny } of overwrites) {
				expect((allow | deny) & PermissionFlagsBits.CreatePrivateThreads).toBe(0n);
			}
		}
	});

	test('makes the runner the Manager, with both roles, and logs it', async () => {
		await run();
		expect(discord.roleNames(GUILD, RUNNER)).toEqual(['Manager', 'Member', 'Staff']);
		expect(teams.store.tierOf(GUILD, RUNNER)).toBe('manager');
		expect(teams.store.members(GUILD)).toMatchObject([{ displayName: 'Remy', tier: 'manager' }]);
		expect(db.prepare('SELECT text FROM team_log').pluck().all()).toEqual([
			`<@${RUNNER}> joined the team as Manager.`
		]);
	});

	test('two runs at once make one set of everything', async () => {
		const results = await Promise.all([run(), run(OWNER)]);
		expect(results).toMatchObject([{ ok: true }, { ok: true }]);
		expect(discord.createRole).toHaveBeenCalledTimes(3);
		expect(discord.createChannel).toHaveBeenCalledTimes(4);
		expect(discord.createWebhook).toHaveBeenCalledTimes(1);
		expect(discord.createInvite).toHaveBeenCalledTimes(1);
		expect(teams.store.members(GUILD).map(({ tier }) => tier)).toEqual(['manager', 'manager']);
	});
});

describe('running setup again', () => {
	beforeEach(async () => {
		await run();
		discord.createRole.mockClear();
		discord.createChannel.mockClear();
		discord.createWebhook.mockClear();
		discord.createInvite.mockClear();
	});

	test('creates nothing new and updates the range, telling listeners', async () => {
		const ranged = vi.fn();
		teams.hooks.onTeamRangeChanged.add(ranged);
		const before = team();
		server().name = 'Comets';
		expect(await run(RUNNER, 'Gold I', 'Platinum I')).toMatchObject({ ok: true });
		expect(discord.createRole).not.toHaveBeenCalled();
		expect(discord.createChannel).not.toHaveBeenCalled();
		expect(discord.createWebhook).not.toHaveBeenCalled();
		expect(discord.createInvite).not.toHaveBeenCalled();
		expect(team()).toEqual({
			...before,
			name: 'Comets',
			rankMin: 'Gold I',
			rankMax: 'Platinum I'
		});
		expect(ranged).toHaveBeenCalledExactlyOnceWith(GUILD);
		await run(RUNNER, 'Gold I', 'Platinum I');
		expect(ranged).toHaveBeenCalledTimes(1);
	});

	test('recreates a deleted forum with a new webhook', async () => {
		const old = team();
		discord.deleteChannel(GUILD, old.forumChannelId!);
		await run();
		expect(discord.createChannel).toHaveBeenCalledTimes(1);
		expect(discord.createWebhook).toHaveBeenCalledTimes(1);
		expect(channel(team().forumChannelId).name).toBe('scrim-requests');
		expect(team().webhookId).not.toBe(old.webhookId);
		expect(server().webhooks.get(team().webhookId!)).toBe(team().forumChannelId);
	});

	test('recreates a deleted webhook or invite', async () => {
		server().webhooks.clear();
		server().invites.clear();
		await run();
		expect(discord.createWebhook).toHaveBeenCalledTimes(1);
		expect(discord.createInvite).toHaveBeenCalledTimes(1);
		expect(discord.createChannel).not.toHaveBeenCalled();
	});

	test('recreates a deleted role, gives it access again and hands it back out', async () => {
		discord.join(GUILD, PLAYER, 'Pia');
		upsert(PLAYER, 'Pia');
		await teams.sync.setTier(GUILD, PLAYER, 'tryout', null);
		const old = team().tryoutRoleId!;
		discord.deleteRole(GUILD, old);
		await run();
		const fresh = team().tryoutRoleId!;
		expect(discord.createRole.mock.calls.map(([, name]) => name)).toEqual(['Tryout']);
		expect(fresh).not.toBe(old);
		expect(allows(team().chatChannelId, fresh, PermissionFlagsBits.ViewChannel)).toBe(true);
		expect(discord.roleNames(GUILD, PLAYER)).toEqual(['Tryout']);
	});

	test('recreates deleted channels under the category', async () => {
		const old = team();
		for (const id of [old.categoryId, old.logChannelId, old.chatChannelId]) {
			discord.deleteChannel(GUILD, id!);
		}
		await run();
		expect(discord.createChannel).toHaveBeenCalledTimes(3);
		expect(channel(team().logChannelId).parentId).toBe(team().categoryId);
		expect(server().invites.get(team().discordInviteUrl!)).toBe(team().logChannelId);
	});

	test('brings back an inactive team with its tiers, roles and invite code', async () => {
		upsert(PLAYER, 'Pia');
		discord.join(GUILD, PLAYER, 'Pia');
		await teams.sync.setTier(GUILD, PLAYER, 'member', null);
		const gone = '100000000000000004';
		upsert(gone, 'Gus');
		discord.join(GUILD, gone, 'Gus');
		await teams.sync.setTier(GUILD, gone, 'tryout', null);
		const { inviteCode } = team();
		db.prepare("UPDATE teams SET status = 'inactive', inactive_since = 5").run();
		discord.leave(GUILD, gone);
		server().members.get(PLAYER)!.roles = [];
		await run();
		expect(team()).toMatchObject({ status: 'active', inactiveSince: null, inviteCode });
		expect(discord.roleNames(GUILD, PLAYER)).toEqual(['Member']);
		expect(teams.store.tierOf(GUILD, PLAYER)).toBe('member');
		expect(teams.store.tierOf(GUILD, gone)).toBeNull();
	});

	test('can finish a run that failed part way, without duplicates', async () => {
		discord.deleteChannel(GUILD, team().chatChannelId!);
		discord.deleteChannel(GUILD, team().forumChannelId!);
		discord.createChannel.mockRejectedValueOnce(discordError(RESTJSONErrorCodes.MissingAccess));
		expect(await run()).toMatchObject({
			ok: false,
			reason: 'refused',
			message: expect.stringMatching(/team-chat.*\/setup again/s)
		});
		expect(await run()).toMatchObject({ ok: true });
		expect([...server().channels.values()].map((c) => c.name).sort()).toEqual([
			'Marvel Rivals Esports',
			'scrim-requests',
			'team-chat',
			'team-log'
		]);
	});

	test('keeps a blocked team blocked', async () => {
		teams.store.setBlocked(GUILD, true);
		await run();
		expect(team().status).toBe('blocked');
	});
});

function upsert(id: string, name: string) {
	db.prepare(
		`INSERT INTO members(discord_id, username, display_name, created_at, updated_at)
		VALUES(?, ?, ?, 1, 1)`
	).run(id, name.toLowerCase(), name);
}

describe('the /setup command', () => {
	const feature = () => teamsFeature(teams, { publicOrigin: 'https://esports.example' });

	test('asks for the game and a rank range, with rank autocomplete', () => {
		const [command] = feature().commands;
		expect(command.definition).toMatchObject({
			name: 'setup',
			options: [
				{
					name: 'game',
					type: ApplicationCommandOptionType.String,
					required: true,
					choices: [{ name: 'Marvel Rivals', value: GAME }]
				},
				{ name: 'min_rank', required: true, autocomplete: true },
				{ name: 'max_rank', required: true, autocomplete: true }
			]
		});
		expect(command.definition.dm_permission).not.toBe(true);
	});

	const complete = async (value: string, commandName = 'setup') => {
		const respond = vi.fn();
		await feature().events.interactionCreate!({
			isAutocomplete: () => true,
			commandName,
			options: { getFocused: () => value },
			respond
		} as never);
		return respond;
	};

	test('suggests matching ranks, at most 25', async () => {
		const typed = await complete(' dia ');
		expect(typed).toHaveBeenCalledWith(
			['Diamond III', 'Diamond II', 'Diamond I'].map((name) => ({ name, value: name }))
		);
		const all = (await complete('')).mock.calls[0][0] as unknown[];
		expect(all).toHaveLength(23);
		expect(await complete('dia', 'other')).not.toHaveBeenCalled();
	});

	const interaction = (userId: string, values: Record<string, string>) => ({
		guildId: GUILD,
		guild: { members: { fetch: vi.fn().mockResolvedValue(new Map()) } },
		user: { id: userId },
		options: { getString: (name: string) => values[name] },
		deferReply: vi.fn(),
		editReply: vi.fn()
	});
	const values = { game: GAME, min_rank: 'Diamond I', max_rank: 'Grandmaster III' };

	test('answers privately with the invite link', async () => {
		const chat = interaction(RUNNER, values);
		await feature().commands[0].execute(chat as never);
		expect(chat.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
		const reply = chat.editReply.mock.calls[0][0] as { content: string };
		expect(chat.guild.members.fetch).toHaveBeenCalled();
		expect(reply.content).toContain(`https://esports.example/?invite=${team().inviteCode}`);
		expect(reply.content).not.toContain(team().webhookToken);
	});

	test('answers with the list of what is missing', async () => {
		server().roles.find((role) => role.id === runnerRole)!.permissions = 0n;
		const chat = interaction(RUNNER, values);
		await feature().commands[0].execute(chat as never);
		const reply = chat.editReply.mock.calls[0][0] as { content: string };
		expect(reply.content).toContain('You need the Manage Roles permission.');
		expect(reply.content).toMatch(/nothing was changed/i);
	});
});

describe('invite commands', () => {
	const OTHER = '200000000000000002';
	const BLOCKED = '200000000000000003';
	const publicOrigin = 'https://esports.example';

	beforeEach(async () => {
		await run();
		for (const [guildId, name] of [[OTHER, 'Other team'], [BLOCKED, 'Blocked team']]) {
			teams.store.upsert({
				guildId,
				name,
				game: GAME,
				rankMin: 'Diamond I',
				rankMax: 'Grandmaster III',
				createdBy: OWNER
			});
			teams.store.saveResources(guildId, { managerRoleId: `manager-${guildId}` });
		}
		teams.store.setBlocked(BLOCKED, true);
	});

	async function reply(name: string, userId: string, roles: string[] = [], guildId = GUILD) {
		const command = teamsFeature(teams, { publicOrigin, ownerDiscordId: OWNER }).commands
			.find(({ definition }) => definition.name === name)!;
		const respond = vi.fn();
		await command.execute({ guildId, user: { id: userId }, member: { roles }, reply: respond } as never);
		expect(respond).toHaveBeenCalledOnce();
		const answer = respond.mock.calls[0][0] as { content: string; flags: MessageFlags };
		expect(answer.flags).toBe(MessageFlags.Ephemeral);
		return answer.content;
	}

	test('only the bot owner sees all active team links', async () => {
		const denied = await reply('owner-invites', RUNNER, [team().managerRoleId!]);
		expect(denied).toBe('Only the bot owner can use this command.');
		const links = await reply('owner-invites', OWNER);
		expect(links).toContain(team().inviteCode);
		expect(links).toContain(team().discordInviteUrl);
		expect(links).toContain(teams.store.get(OTHER)!.inviteCode);
		expect(links).not.toContain(teams.store.get(BLOCKED)!.inviteCode);
	});

	test('the manager role grants access only in its own server', async () => {
		const managerRole = team().managerRoleId!;
		const links = await reply('team-invite', RUNNER, [managerRole]);
		expect(links).toContain(team().inviteCode);
		expect(links).toContain(team().discordInviteUrl);
		expect(links).not.toContain(teams.store.get(OTHER)!.inviteCode);
		expect(await reply('team-invite', RUNNER, [managerRole], OTHER)).toContain('Only this server');
		expect(await reply('team-invite', OWNER)).toContain('Only this server');
	});
});

describe('the team log poster', () => {
	const posted = () => server().posted.map(({ content }) => content);
	const lines = () =>
		db.prepare('SELECT posted_at IS NOT NULL FROM team_log ORDER BY id').pluck().all();

	beforeEach(async () => {
		await run();
		await teams.poster.flush();
		server().posted.length = 0;
		discord.post.mockClear();
	});

	test('posts waiting lines in order to the log channel', async () => {
		teams.store.log(GUILD, 'one');
		teams.store.log(GUILD, 'two');
		await teams.poster.flush();
		await teams.poster.flush();
		expect(server().posted).toEqual([
			{ channelId: team().logChannelId, content: 'one' },
			{ channelId: team().logChannelId, content: 'two' }
		]);
		expect(lines()).toEqual([1, 1, 1]);
	});

	test('stops at a failure and carries on later without reordering', async () => {
		teams.store.log(GUILD, 'one');
		teams.store.log(GUILD, 'two');
		discord.post.mockRejectedValueOnce(new Error('offline'));
		await teams.poster.flush();
		expect(posted()).toEqual([]);
		await teams.poster.flush();
		expect(posted()).toEqual(['one', 'two']);
	});

	test('one broken team does not hold up another', async () => {
		const other = '200000000000000002';
		discord.addServer(other, { ownerId: OWNER });
		discord.join(other, OWNER, 'Olive');
		await run(OWNER, 'Gold I', 'Gold I', other);
		await teams.poster.flush();
		discord.deleteChannel(GUILD, team().logChannelId!);
		teams.store.log(GUILD, 'lost');
		teams.store.log(other, 'kept');
		await teams.poster.flush();
		expect(discord.server(other).posted.at(-1)?.content).toBe('kept');
	});

	test('never posts a line twice when flushed twice at once', async () => {
		teams.store.log(GUILD, 'once');
		await Promise.all([teams.poster.flush(), teams.poster.flush()]);
		expect(posted()).toEqual(['once']);
	});

	test('runs on a timer until stopped, finishing the round in hand', async () => {
		vi.useFakeTimers();
		try {
			const stop = teams.start();
			teams.store.log(GUILD, 'timed');
			await vi.advanceTimersByTimeAsync(5_000);
			expect(posted()).toEqual(['timed']);
			let release = () => {};
			discord.post.mockImplementationOnce(
				() => new Promise<void>((resolve) => (release = resolve))
			);
			teams.store.log(GUILD, 'slow');
			await vi.advanceTimersByTimeAsync(5_000);
			let stopped = false;
			const stopping = stop().then(() => (stopped = true));
			await vi.advanceTimersByTimeAsync(0);
			expect(stopped).toBe(false);
			release();
			await stopping;
			teams.store.log(GUILD, 'after');
			await vi.advanceTimersByTimeAsync(20_000);
			expect(posted()).toEqual(['timed']);
		} finally {
			vi.useRealTimers();
		}
	});

	test('waits while the bot is out of the server', async () => {
		db.prepare('UPDATE teams SET inactive_since = 5').run();
		teams.store.log(GUILD, 'later');
		await teams.poster.flush();
		expect(discord.post).not.toHaveBeenCalled();
	});
});
