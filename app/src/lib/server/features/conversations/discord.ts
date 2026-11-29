/**
 * What the relays do in Discord as the bot, over REST, so tests can stand in for Discord.
 * Only forum starters may notify a team's configured manager role.
 */
import { DiscordAPIError, Routes, type REST } from 'discord.js';

export interface RelayFile {
	name: string;
	data: Buffer;
}

export interface Button {
	customId: string;
	label: string;
	style: 'primary' | 'secondary' | 'success' | 'danger';
}

export interface OutgoingMessage {
	content?: string;
	embeds?: object[];
	buttons?: Button[];
}

export interface ForumStarter extends OutgoingMessage {
	managerRoleId?: string;
}

export interface RelayDiscord {
	/** Null when there is no such user. */
	user(userId: string): Promise<{ name: string; avatarUrl: string | null } | null>;
	/** A forum post; its first message has the thread's ID. */
	createForumPost(forumId: string, title: string, message: ForumStarter): Promise<string>;
	createWebhook(channelId: string, name: string): Promise<{ id: string; token: string }>;
	/** Posts in a thread as someone else. Returns the message ID. */
	executeWebhook(
		webhook: { id: string; token: string },
		threadId: string,
		message: {
			content: string;
			username: string;
			avatarUrl: string | null;
			files?: RelayFile[];
		}
	): Promise<string>;
	/** Returns the message ID. */
	send(channelId: string, message: OutgoingMessage): Promise<string>;
	edit(channelId: string, messageId: string, message: OutgoingMessage): Promise<void>;
	react(channelId: string, messageId: string, emoji: string): Promise<void>;
	/** Archives and locks a thread. */
	closeThread(threadId: string): Promise<void>;
	/** The bot's DM channel with a user. */
	openDm(userId: string): Promise<string>;
	/** The file, or null when it is larger than `maxBytes` or cannot be fetched. */
	download(url: string, maxBytes: number): Promise<Buffer | null>;
}

/** Discord's codes for something deleted, out of reach or no longer usable. */
const GONE = new Set([10003, 10004, 10008, 10015, 50001, 50013, 50083, 160005]);
export const UNKNOWN_WEBHOOK = 10015;

export const discordCode = (error: unknown): number | null =>
	error instanceof DiscordAPIError && typeof error.code === 'number' ? error.code : null;

/** Whether retrying cannot help: the thing is gone or the bot may not use it. */
export const isGone = (error: unknown): boolean => GONE.has(discordCode(error) ?? -1);

/**
 * A name Discord accepts for a webhook message. It refuses names containing "discord" or
 * "clyde", so a dot breaks those up, and the bare words "everyone" and "here".
 */
export function webhookName(name: string): string {
	const broken = name.trim().replace(/dis(?=cord)|cl(?=yde)/gi, '$&·');
	if (!broken) return 'Unknown';
	return /^(everyone|here)$/i.test(broken) ? `${broken}.` : broken.slice(0, 80);
}

const CDN = new Set(['cdn.discordapp.com', 'media.discordapp.net']);
const STYLE = { primary: 1, secondary: 2, success: 3, danger: 4 } as const;
const NO_MENTIONS = { parse: [] };

function body({ content, embeds, buttons }: OutgoingMessage) {
	return {
		content,
		embeds,
		// No buttons means no row at all: Discord rejects an empty row.
		components:
			buttons &&
			(buttons.length
				? [
						{
							type: 1,
							components: buttons.map((b) => ({
								type: 2,
								custom_id: b.customId,
								label: b.label,
								style: STYLE[b.style]
							}))
						}
					]
				: []),
		allowed_mentions: NO_MENTIONS
	};
}

type Rest = Pick<REST, 'get' | 'post' | 'put' | 'patch'>;

export function restRelayDiscord(rest: Rest, fetcher: typeof fetch = fetch): RelayDiscord {
	return {
		async user(userId) {
			try {
				const user = (await rest.get(Routes.user(userId))) as {
					username: string;
					global_name?: string | null;
					avatar?: string | null;
				};
				return {
					name: user.global_name || user.username,
					avatarUrl: user.avatar
						? `https://cdn.discordapp.com/avatars/${userId}/${user.avatar}.png`
						: null
				};
			} catch (error) {
				if (discordCode(error) === 10013) return null;
				throw error;
			}
		},
		async createForumPost(forumId, title, { managerRoleId, ...message }) {
			const starter = body(message);
			if (managerRoleId) starter.content = `<@&${managerRoleId}>`;
			const thread = (await rest.post(Routes.threads(forumId), {
				body: {
					name: title,
					message: {
						...starter,
						allowed_mentions: managerRoleId ? { parse: [], roles: [managerRoleId] } : NO_MENTIONS
					}
				}
			})) as { id: string };
			return thread.id;
		},
		async createWebhook(channelId, name) {
			const { id, token } = (await rest.post(Routes.channelWebhooks(channelId), {
				body: { name }
			})) as { id: string; token: string };
			return { id, token };
		},
		async executeWebhook(webhook, threadId, { content, username, avatarUrl, files }) {
			const sent = (await rest.post(Routes.webhook(webhook.id, webhook.token), {
				body: {
					content,
					username: webhookName(username),
					avatar_url: avatarUrl ?? undefined,
					allowed_mentions: NO_MENTIONS
				},
				files: files?.map(({ name, data }) => ({ name, data })),
				query: new URLSearchParams({ wait: 'true', thread_id: threadId }),
				auth: false
			})) as { id: string };
			return sent.id;
		},
		async send(channelId, message) {
			const sent = (await rest.post(Routes.channelMessages(channelId), {
				body: body(message)
			})) as { id: string };
			return sent.id;
		},
		async edit(channelId, messageId, message) {
			await rest.patch(Routes.channelMessage(channelId, messageId), {
				body: body(message)
			});
		},
		async react(channelId, messageId, emoji) {
			await rest.put(
				Routes.channelMessageOwnReaction(channelId, messageId, encodeURIComponent(emoji))
			);
		},
		async closeThread(threadId) {
			await rest.patch(Routes.channel(threadId), {
				body: { archived: true, locked: true }
			});
		},
		async openDm(userId) {
			const channel = (await rest.post(Routes.userChannels(), {
				body: { recipient_id: userId }
			})) as { id: string };
			return channel.id;
		},
		async download(url, maxBytes) {
			let host: string;
			try {
				host = new URL(url).hostname;
			} catch {
				return null;
			}
			if (!CDN.has(host)) return null;
			try {
				const response = await fetcher(url, {
					signal: AbortSignal.timeout(20_000)
				});
				if (!response.ok) return null;
				const length = Number(response.headers.get('content-length'));
				if (length > maxBytes) return null;
				const data = Buffer.from(await response.arrayBuffer());
				return data.length > maxBytes ? null : data;
			} catch {
				return null;
			}
		}
	};
}
