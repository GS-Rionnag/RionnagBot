/**
 * Everything teams do in a Discord server goes through this port, over REST with the bot token,
 * so the website and the bot act the same way and tests can stand in for Discord.
 */
import {
	ChannelType,
	DiscordAPIError,
	OverwriteType,
	RESTJSONErrorCodes,
	Routes,
	type REST
} from 'discord.js';

export interface RoleState {
	id: string;
	name: string;
	position: number;
	permissions: bigint;
}

export interface GuildState {
	name: string;
	/** The server's icon hash, when it has a picture. */
	icon?: string | null;
	ownerId: string;
	/** Includes @everyone, whose ID is the server's. */
	roles: RoleState[];
}

export interface MemberState {
	id: string;
	username: string;
	/** The account's display name, not the server nickname: it is shown across teams. */
	displayName: string;
	avatarHash: string | null;
	/** Without @everyone. */
	roles: string[];
}

export interface Overwrite {
	id: string;
	type: OverwriteType;
	allow: bigint;
	deny: bigint;
}

export interface ChannelState {
	id: string;
	name: string;
	type: ChannelType;
	overwrites: Overwrite[];
}

export interface NewChannel {
	name: string;
	type: ChannelType.GuildCategory | ChannelType.GuildText | ChannelType.GuildForum;
	parentId?: string;
	overwrites: Overwrite[];
}

export interface TeamDiscord {
	/** The bot's own user ID. */
	readonly botId: string;
	/** Null when the bot is not in that server. */
	guild(guildId: string): Promise<GuildState | null>;
	/** Null when that person is not in the server. */
	member(guildId: string, userId: string): Promise<MemberState | null>;
	channels(guildId: string): Promise<ChannelState[]>;
	/** A role with no permissions of its own. */
	createRole(guildId: string, name: string): Promise<string>;
	createChannel(guildId: string, channel: NewChannel): Promise<string>;
	setOverwrite(channelId: string, overwrite: Overwrite): Promise<void>;
	createWebhook(channelId: string, name: string): Promise<{ id: string; token: string }>;
	/** The channel of a webhook, or null when it no longer exists. */
	webhookChannel(webhookId: string): Promise<string | null>;
	/** A permanent invite link to the server. */
	createInvite(channelId: string): Promise<string>;
	inviteExists(url: string): Promise<boolean>;
	addRole(guildId: string, userId: string, roleId: string): Promise<void>;
	removeRole(guildId: string, userId: string, roleId: string): Promise<void>;
	/** Sends a message that mentions nobody. */
	post(channelId: string, content: string): Promise<void>;
}

const isCode = (error: unknown, ...codes: number[]) =>
	error instanceof DiscordAPIError && codes.includes(Number(error.code));

export const isMissingPermissions = (error: unknown): boolean =>
	isCode(error, RESTJSONErrorCodes.MissingPermissions, RESTJSONErrorCodes.MissingAccess);

type Rest = Pick<REST, 'get' | 'post' | 'put' | 'delete'>;

const INVITE = 'https://discord.gg/';

interface ApiMember {
	user: { id: string; username: string; global_name?: string | null; avatar?: string | null };
	roles: string[];
}

export function restTeamDiscord(rest: Rest, botId: string): TeamDiscord {
	/** Null instead of an error when Discord says the thing is not there. */
	async function find<T>(route: `/${string}`, ...gone: number[]): Promise<T | null> {
		try {
			return (await rest.get(route)) as T;
		} catch (error) {
			if (isCode(error, ...gone)) return null;
			throw error;
		}
	}
	const create = async <T>(route: `/${string}`, body: unknown) =>
		(await rest.post(route, { body })) as T;

	return {
		botId,
		async guild(guildId) {
			const found = await find<{
				name: string;
				icon?: string | null;
				owner_id: string;
				roles: { id: string; name: string; position: number; permissions: string }[];
			}>(Routes.guild(guildId), RESTJSONErrorCodes.UnknownGuild, RESTJSONErrorCodes.MissingAccess);
			return (
				found && {
					name: found.name,
					icon: found.icon,
					ownerId: found.owner_id,
					roles: found.roles.map(({ id, name, position, permissions }) => ({
						id,
						name,
						position,
						permissions: BigInt(permissions)
					}))
				}
			);
		},
		async member(guildId, userId) {
			const found = await find<ApiMember>(
				Routes.guildMember(guildId, userId),
				RESTJSONErrorCodes.UnknownMember,
				RESTJSONErrorCodes.UnknownUser
			);
			if (!found) return null;
			const { id, username, global_name: globalName, avatar } = found.user;
			return {
				id,
				username,
				displayName: globalName || username,
				avatarHash: avatar ?? null,
				roles: found.roles
			};
		},
		async channels(guildId) {
			const list = (await rest.get(Routes.guildChannels(guildId))) as {
				id: string;
				name: string;
				type: ChannelType;
				permission_overwrites?: { id: string; type: OverwriteType; allow: string; deny: string }[];
			}[];
			return list.map(({ id, name, type, permission_overwrites: overwrites = [] }) => ({
				id,
				name,
				type,
				overwrites: overwrites.map((o) => ({
					id: o.id,
					type: o.type,
					allow: BigInt(o.allow),
					deny: BigInt(o.deny)
				}))
			}));
		},
		async createRole(guildId, name) {
			const role = await create<{ id: string }>(Routes.guildRoles(guildId), {
				name,
				permissions: '0',
				hoist: false,
				mentionable: false
			});
			return role.id;
		},
		async createChannel(guildId, { name, type, parentId, overwrites }) {
			const channel = await create<{ id: string }>(Routes.guildChannels(guildId), {
				name,
				type,
				parent_id: parentId,
				permission_overwrites: overwrites.map((o) => ({
					id: o.id,
					type: o.type,
					allow: String(o.allow),
					deny: String(o.deny)
				}))
			});
			return channel.id;
		},
		async setOverwrite(channelId, { id, type, allow, deny }) {
			await rest.put(Routes.channelPermission(channelId, id), {
				body: { type, allow: String(allow), deny: String(deny) }
			});
		},
		async createWebhook(channelId, name) {
			const { id, token } = await create<{ id: string; token: string }>(
				Routes.channelWebhooks(channelId),
				{ name }
			);
			return { id, token };
		},
		async webhookChannel(webhookId) {
			const webhook = await find<{ channel_id: string }>(
				Routes.webhook(webhookId),
				RESTJSONErrorCodes.UnknownWebhook
			);
			return webhook?.channel_id ?? null;
		},
		async createInvite(channelId) {
			const { code } = await create<{ code: string }>(Routes.channelInvites(channelId), {
				max_age: 0,
				max_uses: 0,
				unique: true
			});
			return INVITE + code;
		},
		async inviteExists(url) {
			const code = url.slice(url.lastIndexOf('/') + 1);
			return Boolean(await find(Routes.invite(code), RESTJSONErrorCodes.UnknownInvite));
		},
		async addRole(guildId, userId, roleId) {
			await rest.put(Routes.guildMemberRole(guildId, userId, roleId));
		},
		async removeRole(guildId, userId, roleId) {
			await rest.delete(Routes.guildMemberRole(guildId, userId, roleId));
		},
		async post(channelId, content) {
			await rest.post(Routes.channelMessages(channelId), {
				body: { content, allowed_mentions: { parse: [] } }
			});
		}
	};
}
