/**
 * An in-memory set of Discord servers behind the TeamDiscord port. It keeps Discord's role
 * hierarchy rule for role changes. Nothing here reaches the network.
 */
import { DiscordAPIError, PermissionFlagsBits, RESTJSONErrorCodes } from 'discord.js';
import { vi } from 'vitest';
import type {
	ChannelState,
	MemberState,
	RoleState,
	TeamDiscord
} from '../src/lib/server/features/teams/discord.ts';

export const BOT = '999999999999999999';

export const discordError = (code: number) =>
	new DiscordAPIError({ code, message: 'nope' }, code, 403, 'PUT', '', {
		body: undefined,
		files: undefined
	});

/** Everything setup needs, as a server's @everyone would normally grant it. */
export const EVERYDAY =
	PermissionFlagsBits.ViewChannel |
	PermissionFlagsBits.SendMessages |
	PermissionFlagsBits.SendMessagesInThreads |
	PermissionFlagsBits.ReadMessageHistory |
	PermissionFlagsBits.EmbedLinks |
	PermissionFlagsBits.AttachFiles |
	PermissionFlagsBits.AddReactions;

export const MANAGEMENT =
	PermissionFlagsBits.ManageRoles |
	PermissionFlagsBits.ManageChannels |
	PermissionFlagsBits.ManageWebhooks |
	PermissionFlagsBits.ManageThreads |
	PermissionFlagsBits.CreateInstantInvite;

export type FakeChannel = ChannelState & { parentId: string | null };

export interface FakeServer {
	name: string;
	ownerId: string;
	/** @everyone has the server's ID and position 0. */
	roles: RoleState[];
	members: Map<string, MemberState>;
	channels: Map<string, FakeChannel>;
	/** Webhook ID to channel ID. */
	webhooks: Map<string, string>;
	/** Invite URL to channel ID. */
	invites: Map<string, string>;
	posted: { channelId: string; content: string }[];
}

export function fakeTeamDiscord() {
	const servers = new Map<string, FakeServer>();
	let next = 0;
	const newId = () => String(500000000000000000n + BigInt(++next));

	const server = (guildId: string) => {
		const found = servers.get(guildId);
		if (!found) throw discordError(RESTJSONErrorCodes.UnknownGuild);
		return found;
	};
	const channelServer = (channelId: string) => {
		const found = [...servers.values()].find((s) => s.channels.has(channelId));
		if (!found) throw discordError(RESTJSONErrorCodes.UnknownChannel);
		return found;
	};

	/** A new role goes just above @everyone and pushes the others up, as on Discord. */
	function addServerRole(guildId: string, name: string, permissions = 0n): string {
		const guild = server(guildId);
		for (const role of guild.roles) if (role.position > 0) role.position++;
		const id = newId();
		guild.roles.push({ id, name, position: 1, permissions });
		return id;
	}

	const highest = (guild: FakeServer, userId: string) =>
		Math.max(
			0,
			...guild.roles
				.filter((role) => guild.members.get(userId)?.roles.includes(role.id))
				.map((role) => role.position)
		);

	function changeRole(guildId: string, userId: string, roleId: string): MemberState {
		const guild = server(guildId);
		const member = guild.members.get(userId);
		if (!member) throw discordError(RESTJSONErrorCodes.UnknownMember);
		const role = guild.roles.find((r) => r.id === roleId);
		if (!role) throw discordError(RESTJSONErrorCodes.UnknownRole);
		if (highest(guild, BOT) <= role.position) {
			throw discordError(RESTJSONErrorCodes.MissingPermissions);
		}
		return member;
	}

	const port = {
		botId: BOT,
		guild: vi.fn<TeamDiscord['guild']>(async (guildId) => {
			const guild = servers.get(guildId);
			return guild
				? { name: guild.name, ownerId: guild.ownerId, roles: structuredClone(guild.roles) }
				: null;
		}),
		member: vi.fn<TeamDiscord['member']>(async (guildId, userId) =>
			structuredClone(server(guildId).members.get(userId) ?? null)
		),
		channels: vi.fn<TeamDiscord['channels']>(async (guildId) =>
			structuredClone([...server(guildId).channels.values()])
		),
		createRole: vi.fn<TeamDiscord['createRole']>(async (guildId, name) =>
			addServerRole(guildId, name)
		),
		createChannel: vi.fn<TeamDiscord['createChannel']>(async (guildId, channel) => {
			const id = newId();
			server(guildId).channels.set(id, {
				id,
				name: channel.name,
				type: channel.type,
				parentId: channel.parentId ?? null,
				overwrites: structuredClone(channel.overwrites)
			});
			return id;
		}),
		setOverwrite: vi.fn<TeamDiscord['setOverwrite']>(async (channelId, overwrite) => {
			const channel = channelServer(channelId).channels.get(channelId)!;
			channel.overwrites = [
				...channel.overwrites.filter((o) => o.id !== overwrite.id),
				structuredClone(overwrite)
			];
		}),
		createWebhook: vi.fn<TeamDiscord['createWebhook']>(async (channelId) => {
			const id = newId();
			channelServer(channelId).webhooks.set(id, channelId);
			return { id, token: `token-${id}` };
		}),
		webhookChannel: vi.fn<TeamDiscord['webhookChannel']>(async (webhookId) => {
			for (const guild of servers.values()) {
				const channelId = guild.webhooks.get(webhookId);
				if (channelId) return channelId;
			}
			return null;
		}),
		createInvite: vi.fn<TeamDiscord['createInvite']>(async (channelId) => {
			const url = `https://discord.gg/code${newId()}`;
			channelServer(channelId).invites.set(url, channelId);
			return url;
		}),
		inviteExists: vi.fn<TeamDiscord['inviteExists']>(async (url) =>
			[...servers.values()].some((guild) => guild.invites.has(url))
		),
		addRole: vi.fn<TeamDiscord['addRole']>(async (guildId, userId, roleId) => {
			const member = changeRole(guildId, userId, roleId);
			if (!member.roles.includes(roleId)) member.roles.push(roleId);
		}),
		removeRole: vi.fn<TeamDiscord['removeRole']>(async (guildId, userId, roleId) => {
			const member = changeRole(guildId, userId, roleId);
			member.roles = member.roles.filter((id) => id !== roleId);
		}),
		post: vi.fn<TeamDiscord['post']>(async (channelId, content) => {
			channelServer(channelId).posted.push({ channelId, content });
		})
	} satisfies TeamDiscord;

	return {
		...port,
		servers,
		server,
		addServerRole,
		/**
		 * A server owned by `ownerId`. The bot is in it with a role of its own above @everyone
		 * that grants what setup needs.
		 */
		addServer(guildId: string, { name = 'Stars', ownerId = '1', everyone = EVERYDAY } = {}) {
			const guild: FakeServer = {
				name,
				ownerId,
				roles: [{ id: guildId, name: '@everyone', position: 0, permissions: everyone }],
				members: new Map(),
				channels: new Map(),
				webhooks: new Map(),
				invites: new Map(),
				posted: []
			};
			servers.set(guildId, guild);
			const botRole = addServerRole(guildId, 'Rionnag', MANAGEMENT);
			this.join(guildId, BOT, 'Rionnag', [botRole]);
			return botRole;
		},
		join(guildId: string, userId: string, displayName = 'Player', roles: string[] = []) {
			server(guildId).members.set(userId, {
				id: userId,
				username: displayName.toLowerCase(),
				displayName,
				avatarHash: null,
				roles: [...roles]
			});
		},
		leave(guildId: string, userId: string) {
			server(guildId).members.delete(userId);
		},
		/** Moves a role by hand, as in Server Settings. */
		moveRole(guildId: string, roleId: string, position: number) {
			server(guildId).roles.find((role) => role.id === roleId)!.position = position;
		},
		deleteRole(guildId: string, roleId: string) {
			const guild = server(guildId);
			guild.roles = guild.roles.filter((role) => role.id !== roleId);
			for (const member of guild.members.values()) {
				member.roles = member.roles.filter((id) => id !== roleId);
			}
			for (const channel of guild.channels.values()) {
				channel.overwrites = channel.overwrites.filter((o) => o.id !== roleId);
			}
		},
		deleteChannel(guildId: string, channelId: string) {
			const guild = server(guildId);
			guild.channels.delete(channelId);
			for (const map of [guild.webhooks, guild.invites]) {
				for (const [key, value] of map) if (value === channelId) map.delete(key);
			}
		},
		/** A member's roles, by name, in alphabetical order. */
		roleNames(guildId: string, userId: string) {
			const guild = server(guildId);
			const held = guild.members.get(userId)?.roles ?? [];
			return guild.roles
				.filter((role) => held.includes(role.id))
				.map((role) => role.name)
				.sort();
		}
	};
}

export type FakeTeamDiscord = ReturnType<typeof fakeTeamDiscord>;
