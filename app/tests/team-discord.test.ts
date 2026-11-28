/** The only way teams touch Discord, against a fake REST client. */
import { ChannelType, OverwriteType, RESTJSONErrorCodes, Routes } from 'discord.js';
import { describe, expect, test, vi } from 'vitest';
import { isMissingPermissions, restTeamDiscord } from '../src/lib/server/features/teams/discord.ts';
import { BOT, discordError } from './team-discord-fake.ts';

const GUILD = '200000000000000001';
const USER = '100000000000000001';
const CHANNEL = '300000000000000001';
const ROLE = '400000000000000001';

function fake() {
	const rest = { get: vi.fn(), post: vi.fn(), put: vi.fn(), delete: vi.fn() };
	return { rest, discord: restTeamDiscord(rest, BOT) };
}

describe('reading a server', () => {
	test('turns permission strings into numbers', async () => {
		const { rest, discord } = fake();
		rest.get.mockResolvedValue({
			name: 'Stars',
			owner_id: USER,
			roles: [{ id: GUILD, name: '@everyone', position: 0, permissions: '1024', color: 0 }]
		});
		expect(await discord.guild(GUILD)).toEqual({
			name: 'Stars',
			ownerId: USER,
			roles: [{ id: GUILD, name: '@everyone', position: 0, permissions: 1024n }]
		});
		expect(rest.get).toHaveBeenCalledWith(Routes.guild(GUILD));
	});

	test.each([RESTJSONErrorCodes.UnknownGuild, RESTJSONErrorCodes.MissingAccess])(
		'reports a server the bot is not in (%i)',
		async (code) => {
			const { rest, discord } = fake();
			rest.get.mockRejectedValue(discordError(code));
			expect(await discord.guild(GUILD)).toBeNull();
		}
	);

	test('reads a member by their account name, and reports someone who left', async () => {
		const { rest, discord } = fake();
		rest.get.mockResolvedValueOnce({
			nick: 'Server nickname',
			user: { id: USER, username: 'pat', global_name: 'Pat', avatar: null },
			roles: [ROLE]
		});
		expect(await discord.member(GUILD, USER)).toEqual({
			id: USER,
			username: 'pat',
			displayName: 'Pat',
			avatarHash: null,
			roles: [ROLE]
		});
		expect(rest.get).toHaveBeenCalledWith(Routes.guildMember(GUILD, USER));
		rest.get.mockRejectedValueOnce(discordError(RESTJSONErrorCodes.UnknownMember));
		expect(await discord.member(GUILD, USER)).toBeNull();
	});

	test('never reads a failure as having left', async () => {
		const { rest, discord } = fake();
		for (const error of [discordError(RESTJSONErrorCodes.MissingAccess), new Error('offline')]) {
			rest.get.mockRejectedValueOnce(error);
			await expect(discord.member(GUILD, USER)).rejects.toBe(error);
		}
	});

	test('reads channels with their overwrites', async () => {
		const { rest, discord } = fake();
		rest.get.mockResolvedValue([
			{
				id: CHANNEL,
				name: 'team-log',
				type: ChannelType.GuildText,
				permission_overwrites: [{ id: GUILD, type: 0, allow: '1', deny: '2' }]
			},
			{ id: ROLE, name: 'voice', type: ChannelType.GuildVoice }
		]);
		expect(await discord.channels(GUILD)).toEqual([
			{
				id: CHANNEL,
				name: 'team-log',
				type: ChannelType.GuildText,
				overwrites: [{ id: GUILD, type: OverwriteType.Role, allow: 1n, deny: 2n }]
			},
			{ id: ROLE, name: 'voice', type: ChannelType.GuildVoice, overwrites: [] }
		]);
	});

	test('reports a deleted webhook or invite', async () => {
		const { rest, discord } = fake();
		rest.get.mockResolvedValueOnce({ channel_id: CHANNEL });
		expect(await discord.webhookChannel('9')).toBe(CHANNEL);
		rest.get.mockRejectedValueOnce(discordError(RESTJSONErrorCodes.UnknownWebhook));
		expect(await discord.webhookChannel('9')).toBeNull();
		rest.get.mockResolvedValueOnce({ code: 'abc' });
		expect(await discord.inviteExists('https://discord.gg/abc')).toBe(true);
		expect(rest.get).toHaveBeenLastCalledWith(Routes.invite('abc'));
		rest.get.mockRejectedValueOnce(discordError(RESTJSONErrorCodes.UnknownInvite));
		expect(await discord.inviteExists('https://discord.gg/abc')).toBe(false);
	});
});

describe('changing a server', () => {
	test('creates a role with no permissions of its own', async () => {
		const { rest, discord } = fake();
		rest.post.mockResolvedValue({ id: ROLE });
		expect(await discord.createRole(GUILD, 'Member')).toBe(ROLE);
		expect(rest.post).toHaveBeenCalledWith(Routes.guildRoles(GUILD), {
			body: { name: 'Member', permissions: '0', hoist: false, mentionable: false }
		});
	});

	test('creates a channel with its overwrites as strings', async () => {
		const { rest, discord } = fake();
		rest.post.mockResolvedValue({ id: CHANNEL });
		await discord.createChannel(GUILD, {
			name: 'team-chat',
			type: ChannelType.GuildText,
			parentId: ROLE,
			overwrites: [{ id: GUILD, type: OverwriteType.Role, allow: 0n, deny: 1024n }]
		});
		expect(rest.post).toHaveBeenCalledWith(Routes.guildChannels(GUILD), {
			body: {
				name: 'team-chat',
				type: ChannelType.GuildText,
				parent_id: ROLE,
				permission_overwrites: [{ id: GUILD, type: 0, allow: '0', deny: '1024' }]
			}
		});
	});

	test('sets overwrites, webhooks, invites and member roles', async () => {
		const { rest, discord } = fake();
		await discord.setOverwrite(CHANNEL, { id: ROLE, type: 0, allow: 5n, deny: 0n });
		expect(rest.put).toHaveBeenCalledWith(Routes.channelPermission(CHANNEL, ROLE), {
			body: { type: 0, allow: '5', deny: '0' }
		});
		rest.post.mockResolvedValueOnce({ id: '9', token: 'secret', extra: 1 });
		expect(await discord.createWebhook(CHANNEL, 'Relay')).toEqual({ id: '9', token: 'secret' });
		rest.post.mockResolvedValueOnce({ code: 'abc' });
		expect(await discord.createInvite(CHANNEL)).toBe('https://discord.gg/abc');
		expect(rest.post).toHaveBeenLastCalledWith(Routes.channelInvites(CHANNEL), {
			body: { max_age: 0, max_uses: 0, unique: true }
		});
		await discord.addRole(GUILD, USER, ROLE);
		await discord.removeRole(GUILD, USER, ROLE);
		expect(rest.put).toHaveBeenLastCalledWith(Routes.guildMemberRole(GUILD, USER, ROLE));
		expect(rest.delete).toHaveBeenCalledWith(Routes.guildMemberRole(GUILD, USER, ROLE));
	});

	test('posts without mentioning anyone', async () => {
		const { rest, discord } = fake();
		await discord.post(CHANNEL, '<@1> joined');
		expect(rest.post).toHaveBeenCalledWith(Routes.channelMessages(CHANNEL), {
			body: { content: '<@1> joined', allowed_mentions: { parse: [] } }
		});
	});

	test('recognises a missing permission', () => {
		expect(isMissingPermissions(discordError(RESTJSONErrorCodes.MissingPermissions))).toBe(true);
		expect(isMissingPermissions(discordError(RESTJSONErrorCodes.MissingAccess))).toBe(true);
		expect(isMissingPermissions(discordError(RESTJSONErrorCodes.UnknownRole))).toBe(false);
		expect(isMissingPermissions(new Error('offline'))).toBe(false);
	});
});
