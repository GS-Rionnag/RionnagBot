/** The only way the Rionnag features touch Discord, against a fake REST client. */
import { ChannelType, DiscordAPIError, PermissionFlagsBits, Routes } from 'discord.js';
import { describe, expect, test, vi } from 'vitest';
import { nonceFor, restDiscord } from '../src/lib/server/servers/rionnag/discord.ts';

const GUILD = '1554260744327929987';
const CHANNEL = '200000000000000001';
const USER = '100000000000000001';
const MANAGER = '1554281222023421992';
const VIEW = String(PermissionFlagsBits.ViewChannel);

const apiError = (code: number) =>
	new DiscordAPIError({ code, message: 'nope' }, code, 400, 'POST', '', {
		body: undefined,
		files: undefined
	});

function fake() {
	const rest = { get: vi.fn(), post: vi.fn(), patch: vi.fn(), put: vi.fn(), delete: vi.fn() };
	return { rest, discord: restDiscord(rest, GUILD, USER) };
}

function channelSetup(
	channel: Record<string, unknown>,
	everyonePermissions = '0'
) {
	const { rest, discord } = fake();
	rest.get.mockImplementation(async (route: string) => {
		if (route === Routes.channel(CHANNEL)) {
			return {
				id: CHANNEL, guild_id: GUILD, type: ChannelType.GuildText, permission_overwrites: [],
				...channel
			};
		}
		expect(route).toBe(Routes.guildRoles(GUILD));
		return [{ id: GUILD, permissions: everyonePermissions }];
	});
	return discord.reviewChannelProblem(CHANNEL, MANAGER);
}

const everyone = (allow: string, deny: string) => [{ id: GUILD, type: 0, allow, deny }];

describe('review channel safety', () => {
	test('accepts a text channel of this server that everyone cannot see', async () => {
		expect(await channelSetup({ permission_overwrites: everyone('0', VIEW) }, VIEW)).toBeNull();
		expect(await channelSetup({}, '0')).toBeNull();
	});

	test('accepts only the manager role and the bot as explicit viewers', async () => {
		const permission_overwrites = [
			...everyone('0', VIEW),
			{ id: MANAGER, type: 0, allow: VIEW, deny: '0' },
			{ id: USER, type: 1, allow: VIEW, deny: '0' }
		];
		expect(await channelSetup({ permission_overwrites }, VIEW)).toBeNull();
		for (const type of [0, 1]) {
			const withExtraViewer = [...permission_overwrites, {
				id: '100000000000000003', type, allow: VIEW, deny: '0'
			}];
			expect(await channelSetup({ permission_overwrites: withExtraViewer }, VIEW)).toEqual(expect.any(String));
		}
	});

	test.each([
		['another server', { guild_id: '1549838808680374293' }, '0'],
		['a direct message', { guild_id: undefined, type: ChannelType.DM }, '0'],
		['an announcement channel', { type: ChannelType.GuildAnnouncement }, '0'],
		['visible through the base role', {}, VIEW],
		['visible through an overwrite', { permission_overwrites: everyone(VIEW, '0') }, '0']
	])('refuses a channel that is %s', async (_, channel, base) => {
		expect(await channelSetup(channel, base)).toEqual(expect.any(String));
	});

	test('reports an unreadable channel instead of throwing', async () => {
		const { rest, discord } = fake();
		rest.get.mockRejectedValue(apiError(10003));
		expect(await discord.reviewChannelProblem(CHANNEL, MANAGER)).toEqual(expect.any(String));
	});

	test('propagates a transient Discord API failure for a later retry', async () => {
		const { rest, discord } = fake();
		rest.get.mockRejectedValue(apiError(0));
		await expect(discord.reviewChannelProblem(CHANNEL, MANAGER)).rejects.toThrow();
	});
});

describe('staff and archive audit', () => {
	test('flags public or misconfigured children and scopes the check to RIONNAG', async () => {
		const { rest, discord } = fake();
		const staff = '1555658298211045446';
		const archive = '1555725074693099580';
		const archived = '1555730197939101737';
		const publicStaffChild = '200000000000000002';
		const hiddenStaffChild = '200000000000000003';
		const manager = { id: MANAGER, type: 0, allow: VIEW, deny: '0' };
		const hiddenFromEveryone = everyone('0', VIEW);
		const channels = [
			{
				id: staff, type: ChannelType.GuildCategory,
				permission_overwrites: [...hiddenFromEveryone, manager]
			},
			{ id: archive, type: ChannelType.GuildCategory, permission_overwrites: hiddenFromEveryone },
			{ id: publicStaffChild, type: ChannelType.GuildText, parent_id: staff, permission_overwrites: [manager] },
			{ id: hiddenStaffChild, type: ChannelType.GuildText, parent_id: staff, permission_overwrites: hiddenFromEveryone },
			{ id: archived, type: ChannelType.GuildText, parent_id: null, permission_overwrites: [] },
			{ id: CHANNEL, type: ChannelType.GuildText, parent_id: archive, guild_id: '1549838808680374293' }
		];
		rest.get.mockImplementation(async (route: string) => {
			if (route === Routes.guildChannels(GUILD)) return channels;
			expect(route).toBe(Routes.guildRoles(GUILD));
			return [{ id: GUILD, permissions: VIEW }, { id: MANAGER, permissions: '0' }];
		});
		expect(await discord.auditPrivateChannels()).toEqual(expect.arrayContaining([
			{ channelId: publicStaffChild, message: expect.stringContaining('can see it') },
			{ channelId: hiddenStaffChild, message: expect.stringContaining('managers cannot view') },
			{ channelId: archived, message: expect.stringContaining('Archive') }
		]));
		expect((await discord.auditPrivateChannels()).map(({ channelId }) => channelId))
			.not.toContain(CHANNEL);
		rest.get.mockClear();
		expect(await restDiscord(rest, '1549838808680374293', USER).auditPrivateChannels()).toEqual([]);
		expect(rest.get).not.toHaveBeenCalled();
		expect(rest.delete).not.toHaveBeenCalled();
	});
});

describe('messages', () => {
	test('posts without mentions and deduplicates by nonce', async () => {
		const { rest, discord } = fake();
		rest.post.mockResolvedValue({ id: '9' });
		expect(await discord.post(CHANNEL, { content: '@everyone' }, 'n1')).toBe('9');
		expect(rest.post).toHaveBeenCalledWith(Routes.channelMessages(CHANNEL), {
			body: { content: '@everyone', allowed_mentions: { parse: [] }, nonce: 'n1', enforce_nonce: true }
		});
	});

	test('edits without mentions and reports a deleted message', async () => {
		const { rest, discord } = fake();
		rest.patch.mockResolvedValue({});
		expect(await discord.edit(CHANNEL, '9', { components: [] })).toBe(true);
		expect(rest.patch).toHaveBeenCalledWith(Routes.channelMessage(CHANNEL, '9'), {
			body: { components: [], allowed_mentions: { parse: [] } }
		});
		for (const code of [10008, 10003]) {
			rest.patch.mockRejectedValueOnce(apiError(code));
			expect(await discord.edit(CHANNEL, '9', {})).toBe(false);
		}
		rest.patch.mockRejectedValueOnce(apiError(50013));
		await expect(discord.edit(CHANNEL, '9', {})).rejects.toThrow();
	});

	test('treats an already deleted message as removed', async () => {
		const { rest, discord } = fake();
		removalTarget(rest);
		rest.delete.mockRejectedValueOnce(apiError(10008)).mockRejectedValueOnce(apiError(50001));
		await expect(discord.remove(CHANNEL, '9')).resolves.toBeUndefined();
		await expect(discord.remove(CHANNEL, '9')).rejects.toThrow();
		expect(rest.delete).toHaveBeenCalledWith(Routes.channelMessage(CHANNEL, '9'));
	});

	function removalTarget(rest: ReturnType<typeof fake>['rest'], guildId = GUILD, authorId = USER) {
		rest.get.mockImplementation(async (route: string) => {
			if (route === Routes.channel(CHANNEL)) return { id: CHANNEL, guild_id: guildId, type: ChannelType.GuildText };
			return { channel_id: CHANNEL, id: '9', author: { id: authorId } };
		});
	}

	test('uses the recorded IDs but skips messages in another guild or from another author', async () => {
		const { rest, discord } = fake();
		removalTarget(rest, '1549838808680374293');
		await discord.remove(CHANNEL, '9');
		removalTarget(rest, GUILD, '100000000000000002');
		await discord.remove(CHANNEL, '9');
		expect(rest.delete).not.toHaveBeenCalled();
	});

	test('allows tracked bot-authored direct messages to be cleaned up', async () => {
		const { rest, discord } = fake();
		rest.get
			.mockResolvedValueOnce({ id: CHANNEL, type: ChannelType.DM })
			.mockResolvedValueOnce({ id: '9', channel_id: CHANNEL, author: { id: USER } });
		await discord.remove(CHANNEL, '9');
		expect(rest.delete).toHaveBeenCalledWith(Routes.channelMessage(CHANNEL, '9'));
	});

	test('opens a DM and reports where the message went', async () => {
		const { rest, discord } = fake();
		rest.post.mockResolvedValueOnce({ id: CHANNEL }).mockResolvedValueOnce({ id: '9' });
		expect(await discord.sendDm(USER, { content: 'hi' }, 'n2'))
			.toEqual({ channelId: CHANNEL, messageId: '9' });
		expect(rest.post.mock.calls[0]).toEqual([Routes.userChannels(), { body: { recipient_id: USER } }]);
		expect(rest.post.mock.calls[1][1].body).toMatchObject({ allowed_mentions: { parse: [] }, nonce: 'n2' });
	});

	test.each([50007, 50278, 10013])('reports a refused DM (%i)', async (code) => {
		const { rest, discord } = fake();
		rest.post.mockResolvedValueOnce({ id: CHANNEL }).mockRejectedValueOnce(apiError(code));
		expect(await discord.sendDm(USER, { content: 'hi' }, 'n')).toBeNull();
	});

	test('lets a temporary DM failure throw so it is tried again', async () => {
		const { rest, discord } = fake();
		rest.post.mockRejectedValue(new Error('timeout'));
		await expect(discord.sendDm(USER, { content: 'hi' }, 'n')).rejects.toThrow('timeout');
	});

	test('makes short stable nonces', () => {
		expect(nonceFor(USER, 'scrim:1')).toBe(nonceFor(USER, 'scrim:1'));
		expect(nonceFor(USER, 'scrim:1')).not.toBe(nonceFor(USER, 'scrim:2'));
		expect(nonceFor(USER, 'scrim:1').length).toBeLessThanOrEqual(25);
	});
});

describe('roles', () => {
	test('reads a member, and null when they are not in the server', async () => {
		const { rest, discord } = fake();
		rest.get.mockResolvedValueOnce({ roles: ['1'] }).mockRejectedValueOnce(apiError(10007))
			.mockRejectedValueOnce(apiError(50001));
		expect(await discord.memberRoles(USER)).toEqual(['1']);
		expect(await discord.memberRoles(USER)).toBeNull();
		await expect(discord.memberRoles(USER)).rejects.toThrow();
		expect(rest.get).toHaveBeenCalledWith(Routes.guildMember(GUILD, USER));
	});

	test('changes roles only in this server, with a reason', async () => {
		const { rest, discord } = fake();
		await discord.addRole(USER, '5', 'accepted');
		await discord.removeRole(USER, '6', 'promoted');
		expect(rest.put).toHaveBeenCalledWith(Routes.guildMemberRole(GUILD, USER, '5'), { reason: 'accepted' });
		expect(rest.delete).toHaveBeenCalledWith(Routes.guildMemberRole(GUILD, USER, '6'), { reason: 'promoted' });
	});
});
