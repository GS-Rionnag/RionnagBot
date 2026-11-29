/** A stand-in for what the relays do in Discord, with posts, webhooks and DMs kept in memory. */
import { DiscordAPIError } from 'discord.js';
import type {
	ForumStarter,
	OutgoingMessage,
	RelayDiscord,
	RelayFile
} from '../src/lib/server/features/conversations/discord.ts';

export const discordError = (code: number) =>
	new DiscordAPIError({ code, message: 'nope' }, code, 404, 'POST', '', {
		body: undefined,
		files: undefined
	});

export interface FakeThread {
	forumId: string;
	title: string;
	starter: ForumStarter;
	posts: {
		id: string;
		content: string;
		username: string;
		avatarUrl: string | null;
		files: RelayFile[];
	}[];
	closed: boolean;
}

export function fakeRelayDiscord() {
	let next = 1;
	const id = (prefix: string) => `${prefix}${String(next++).padStart(4, '0')}`;
	const state = {
		forums: new Set<string>(),
		webhooks: new Map<string, string>(),
		threads: new Map<string, FakeThread>(),
		/** Bot messages by channel. */
		sent: [] as { channelId: string; id: string; message: OutgoingMessage }[],
		edits: [] as {
			channelId: string;
			messageId: string;
			message: OutgoingMessage;
		}[],
		reactions: [] as string[],
		users: new Map<string, { name: string; avatarUrl: string | null }>(),
		/** Sizes of downloadable attachments by URL. */
		files: new Map<string, number>()
	};
	const discord: RelayDiscord = {
		async user(userId) {
			return state.users.get(userId) ?? null;
		},
		async createForumPost(forumId, title, starter) {
			if (!state.forums.has(forumId)) throw discordError(10003);
			const threadId = id('thread');
			state.threads.set(threadId, {
				forumId,
				title,
				starter,
				posts: [],
				closed: false
			});
			return threadId;
		},
		async createWebhook(channelId) {
			if (!state.forums.has(channelId)) throw discordError(10003);
			const hook = id('hook');
			state.webhooks.set(hook, channelId);
			return { id: hook, token: `token-${hook}` };
		},
		async executeWebhook(webhook, threadId, message) {
			if (!state.webhooks.has(webhook.id)) throw discordError(10015);
			const thread = state.threads.get(threadId);
			if (!thread || !state.forums.has(thread.forumId)) throw discordError(10003);
			const messageId = id('post');
			thread.posts.push({ id: messageId, files: [], ...message });
			return messageId;
		},
		async send(channelId, message) {
			const thread = state.threads.get(channelId);
			if (channelId.startsWith('thread') && !thread) throw discordError(10003);
			const messageId = id('bot');
			state.sent.push({ channelId, id: messageId, message });
			return messageId;
		},
		async edit(channelId, messageId, message) {
			state.edits.push({ channelId, messageId, message });
		},
		async react(channelId, messageId, emoji) {
			state.reactions.push(`${channelId}/${messageId} ${emoji}`);
		},
		async closeThread(threadId) {
			const thread = state.threads.get(threadId);
			if (!thread) throw discordError(10003);
			thread.closed = true;
		},
		async openDm(userId) {
			return `dmchannel-${userId}`;
		},
		async download(url, maxBytes) {
			const size = state.files.get(url);
			return size === undefined || size > maxBytes ? null : Buffer.alloc(size);
		}
	};
	return { discord, state };
}
