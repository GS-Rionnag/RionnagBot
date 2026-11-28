/**
 * Replaces a locked member's message with an uwuified copy sent through the bot's webhook.
 * The original is deleted only after the copy is up. Message text, attachment links and
 * webhook tokens are never stored or logged.
 */
import {
	AttachmentBuilder,
	ChannelType,
	MessageType,
	PermissionFlagsBits,
	type Message,
	type NewsChannel,
	type TextChannel,
	type Webhook
} from 'discord.js';
import type { Logger } from '../../log.ts';
import type { UwuLocks } from './locks.ts';
import { onlyUrls } from './text.ts';
import { uwuify } from './uwuify.ts';

export type Download = (url: string) => Promise<Buffer>;

export const downloadFile: Download = async (url) => {
	const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
	if (!response.ok) throw new Error('Attachment download failed');
	return Buffer.from(await response.arrayBuffer());
};

const HOOK_NAME = 'UwU lock';
const MAX_TEXT = 2000;
const MAX_FILES = 10;

export function createReposter(deps: {
	locks: UwuLocks;
	log: Logger;
	download: Download;
}): (message: Message) => Promise<void> {
	const { locks, log, download } = deps;
	const locked = (message: Message) =>
		message.guildId !== null && locks.has(message.guildId, message.author.id);
	const webhooks = new Map<string, Webhook>();
	/** The last replacement in each channel, so copies keep the order of the originals. */
	const queues = new Map<string, Promise<void>>();

	async function webhookFor(channel: TextChannel | NewsChannel, botId: string): Promise<Webhook> {
		let hook = webhooks.get(channel.id);
		if (!hook) {
			const existing = [...(await channel.fetchWebhooks()).values()].find(
				(h) => h.name === HOOK_NAME && h.owner?.id === botId && h.token
			);
			hook = (existing ??
				(await channel.createWebhook({
					name: HOOK_NAME,
					reason: 'UwU lock command'
				}))) as Webhook;
			webhooks.set(channel.id, hook);
		}
		return hook;
	}

	async function replace(
		message: Message,
		channel: TextChannel | NewsChannel,
		threadId: string | undefined
	) {
		// Unlocked while an earlier message was being replaced.
		if (!locked(message)) return;
		try {
			const files: AttachmentBuilder[] = [];
			for (const attachment of message.attachments.values()) {
				files.push(
					new AttachmentBuilder(await download(attachment.url), {
						name: attachment.name,
						description: attachment.description ?? undefined
					})
				);
			}
			const hook = await webhookFor(channel, message.client.user.id);
			let text = uwuify(message.content);
			if ([...text].length > MAX_TEXT) {
				files.push(new AttachmentBuilder(Buffer.from(text, 'utf8'), { name: 'uwu-message.txt' }));
				text = 'UwUified message attached (too long for Discord).';
			}
			if (files.length > MAX_FILES) return;
			const author = message.member ?? message.author;
			const copy = await hook.send({
				content: text || undefined,
				username: [...author.displayName].slice(0, 80).join(''),
				avatarURL: author.displayAvatarURL({ extension: 'png' }),
				allowedMentions: { parse: [] },
				files,
				threadId
			});
			try {
				await message.delete();
			} catch (error) {
				// Do not leave two copies behind.
				await hook.deleteMessage(copy, threadId);
				throw error;
			}
		} catch (error) {
			webhooks.delete(channel.id);
			// Only the error's kind: its text can quote the message or the webhook address.
			const kind = error instanceof Error ? error.name : 'unknown error';
			log.warn(`UwU replacement failed in channel ${channel.id} (${kind})`);
		}
	}

	return async (message) => {
		if (message.author.bot || message.webhookId || !message.guild) return;
		if (!locked(message)) return;
		if (message.type !== MessageType.Default && message.type !== MessageType.Reply) return;
		if (message.stickers.size || message.poll) return;
		if (!message.content && !message.attachments.size) return;
		if (onlyUrls(message.content)) return;

		const source = message.channel;
		const thread = source.isThread() ? source : null;
		const channel = thread ? thread.parent : source;
		if (
			!channel ||
			(channel.type !== ChannelType.GuildText && channel.type !== ChannelType.GuildAnnouncement)
		) {
			return;
		}
		const me = message.guild.members.me;
		// `source` is that text channel or a thread in it, so it has guild permissions.
		const permissions = me && (source as TextChannel).permissionsFor(me);
		if (
			!permissions?.has([
				PermissionFlagsBits.ViewChannel,
				PermissionFlagsBits.ManageMessages,
				PermissionFlagsBits.ManageWebhooks,
				thread ? PermissionFlagsBits.SendMessagesInThreads : PermissionFlagsBits.SendMessages
			])
		) {
			return;
		}

		const queue = (queues.get(message.channelId) ?? Promise.resolve()).then(() =>
			replace(message, channel as TextChannel | NewsChannel, thread?.id)
		);
		const settled = queue.catch(() => {});
		queues.set(message.channelId, settled);
		await queue;
		if (queues.get(message.channelId) === settled) queues.delete(message.channelId);
	};
}
