/**
 * Everything the Rionnag features do on Discord goes through this port, so it is bound to one
 * guild, never mentions anyone, and tests can stand in for Discord.
 */
import {
	ChannelType,
	DiscordAPIError,
	PermissionFlagsBits,
	RESTJSONErrorCodes,
	Routes,
	type REST,
	type RESTPostAPIChannelMessageJSONBody
} from 'discord.js';
import { createHash } from 'node:crypto';

export type Message = Pick<RESTPostAPIChannelMessageJSONBody, 'content' | 'embeds' | 'components'>;

export interface SentMessage {
	channelId: string;
	messageId: string;
}

export interface RionnagDiscord {
	/** Null when member answers may be posted there; otherwise why not. */
	reviewChannelProblem(channelId: string, managerRole: string): Promise<string | null>;
	post(channelId: string, message: Message, nonce: string): Promise<string>;
	/** False when the message no longer exists. */
	edit(channelId: string, messageId: string, message: Message): Promise<boolean>;
	/** Succeeds when the message is already gone. */
	remove(channelId: string, messageId: string): Promise<void>;
	/** Null when this person cannot be sent DMs. */
	sendDm(userId: string, message: Message, nonce: string): Promise<SentMessage | null>;
	/** Null when they are not in the server. */
	memberRoles(userId: string): Promise<string[] | null>;
	addRole(userId: string, roleId: string, reason: string): Promise<void>;
	removeRole(userId: string, roleId: string, reason: string): Promise<void>;
}

const GONE = [RESTJSONErrorCodes.UnknownMessage, RESTJSONErrorCodes.UnknownChannel];
const REFUSED = [
	RESTJSONErrorCodes.CannotSendMessagesToThisUser,
	RESTJSONErrorCodes.CannotSendMessagesToThisUserDueToHavingNoMutualGuilds,
	RESTJSONErrorCodes.UnknownUser
];
const ABSENT = [RESTJSONErrorCodes.UnknownMember, RESTJSONErrorCodes.UnknownUser];

const isCode = (error: unknown, codes: readonly number[]) =>
	error instanceof DiscordAPIError && codes.includes(Number(error.code));

/** Lets Discord drop a repeat of the same message, for example after a lost response. */
export function nonceFor(...parts: (string | number)[]): string {
	return createHash('sha256').update(parts.join(':')).digest('base64url').slice(0, 25);
}

type Rest = Pick<REST, 'get' | 'post' | 'patch' | 'put' | 'delete'>;

export function restDiscord(rest: Rest, guildId: string, botId: string): RionnagDiscord {
	const send = async (channelId: string, message: Message, nonce: string) => {
		const sent = (await rest.post(Routes.channelMessages(channelId), {
			body: { ...message, allowed_mentions: { parse: [] }, nonce, enforce_nonce: true }
		})) as { id: string };
		return sent.id;
	};

	return {
		async reviewChannelProblem(channelId, managerRole) {
			try {
				const channel = (await rest.get(Routes.channel(channelId))) as {
					guild_id?: string;
					type: number;
					permission_overwrites?: { id: string; type: number; allow: string; deny: string }[];
				};
				if (channel.guild_id !== guildId) return 'it is not in the RIONNAG server';
				if (channel.type !== ChannelType.GuildText) return 'it is not a text channel';
				const roles = (await rest.get(Routes.guildRoles(guildId))) as {
					id: string;
					permissions: string;
				}[];
				// The @everyone role has the server's ID.
				const overwrites = channel.permission_overwrites ?? [];
				const own = overwrites.find((overwrite) => overwrite.id === guildId && overwrite.type === 0);
				const view = PermissionFlagsBits.ViewChannel;
				const has = (bits: string | undefined) => (BigInt(bits ?? 0) & view) !== 0n;
				const base = roles.find((role) => role.id === guildId);
				if (!base) return 'the server roles cannot be read';
				if ((BigInt(base.permissions) & PermissionFlagsBits.Administrator) !== 0n ||
					has(own?.allow) || (!has(own?.deny) &&
						roles.some(({ id, permissions }) => id !== managerRole && has(permissions)))) {
					return 'members outside the manager role can see it; make it a private staff channel';
				}
				const extraViewer = overwrites.some(({ id, type, allow }) =>
					has(allow) && !(type === 0 ? id === managerRole : id === botId)
				);
				return extraViewer ? 'a channel permission grants access outside the manager role and bot' : null;
			} catch (error) {
				if (!(error instanceof DiscordAPIError)) throw error;
				return 'the bot cannot read it';
			}
		},
		post: send,
		async edit(channelId, messageId, message) {
			try {
				await rest.patch(Routes.channelMessage(channelId, messageId), {
					body: { ...message, allowed_mentions: { parse: [] } }
				});
				return true;
			} catch (error) {
				if (isCode(error, GONE)) return false;
				throw error;
			}
		},
		async remove(channelId, messageId) {
			try {
				const channel = (await rest.get(Routes.channel(channelId))) as {
					id: string;
					guild_id?: string;
					type: ChannelType;
				};
				if (
					channel.id !== channelId ||
					!(channel.type === ChannelType.DM ||
						(channel.guild_id === guildId && channel.type === ChannelType.GuildText))
				) return;
				const route = Routes.channelMessage(channelId, messageId);
				const message = (await rest.get(route)) as {
					id: string;
					channel_id: string;
					author: { id: string };
				};
				if (message.id !== messageId || message.channel_id !== channelId || message.author.id !== botId) {
					return;
				}
				await rest.delete(route);
			} catch (error) {
				if (!isCode(error, GONE)) throw error;
			}
		},
		async sendDm(userId, message, nonce) {
			try {
				const channel = (await rest.post(Routes.userChannels(), {
					body: { recipient_id: userId }
				})) as { id: string };
				return { channelId: channel.id, messageId: await send(channel.id, message, nonce) };
			} catch (error) {
				if (isCode(error, REFUSED)) return null;
				throw error;
			}
		},
		async memberRoles(userId) {
			try {
				const member = (await rest.get(Routes.guildMember(guildId, userId))) as { roles: string[] };
				return member.roles;
			} catch (error) {
				if (isCode(error, ABSENT)) return null;
				throw error;
			}
		},
		async addRole(userId, roleId, reason) {
			await rest.put(Routes.guildMemberRole(guildId, userId, roleId), { reason });
		},
		async removeRole(userId, roleId, reason) {
			await rest.delete(Routes.guildMemberRole(guildId, userId, roleId), { reason });
		}
	};
}
