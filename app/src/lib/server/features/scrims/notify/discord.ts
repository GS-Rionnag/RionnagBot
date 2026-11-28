/**
 * What the scrim DMs do on Discord goes through this port, so they never mention anyone and
 * tests can stand in for Discord.
 */
import {
	ChannelType,
	DiscordAPIError,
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

export interface DmDiscord {
	/** False when the message no longer exists. */
	edit(channelId: string, messageId: string, message: Message): Promise<boolean>;
	/** Removes one of the bot's own DMs. Succeeds when it is already gone. */
	remove(channelId: string, messageId: string): Promise<void>;
	/** Null when this person cannot be sent DMs. */
	sendDm(userId: string, message: Message, nonce: string): Promise<SentMessage | null>;
}

const GONE = [RESTJSONErrorCodes.UnknownMessage, RESTJSONErrorCodes.UnknownChannel];
const REFUSED = [
	RESTJSONErrorCodes.CannotSendMessagesToThisUser,
	RESTJSONErrorCodes.CannotSendMessagesToThisUserDueToHavingNoMutualGuilds,
	RESTJSONErrorCodes.UnknownUser
];

const isCode = (error: unknown, codes: readonly number[]) =>
	error instanceof DiscordAPIError && codes.includes(Number(error.code));

/** Lets Discord drop a repeat of the same message, for example after a lost response. */
export function nonceFor(...parts: (string | number)[]): string {
	return createHash('sha256').update(parts.join(':')).digest('base64url').slice(0, 25);
}

type Rest = Pick<REST, 'get' | 'post' | 'patch' | 'delete'>;

export function restDiscord(rest: Rest, botId: string): DmDiscord {
	return {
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
					type: ChannelType;
				};
				if (channel.id !== channelId || channel.type !== ChannelType.DM) return;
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
				const sent = (await rest.post(Routes.channelMessages(channel.id), {
					body: { ...message, allowed_mentions: { parse: [] }, nonce, enforce_nonce: true }
				})) as { id: string };
				return { channelId: channel.id, messageId: sent.id };
			} catch (error) {
				if (isCode(error, REFUSED)) return null;
				throw error;
			}
		}
	};
}
