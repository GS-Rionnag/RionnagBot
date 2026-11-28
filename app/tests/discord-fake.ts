/** An in-memory stand-in for the Rionnag Discord port. Nothing here reaches the network. */
import { vi } from 'vitest';
import type { Message, RionnagDiscord } from '../src/lib/server/servers/rionnag/discord.ts';

export const REVIEWS = '200000000000000001';

export function fakeDiscord() {
	/** Live messages by ID. DM channels are named `dm-<user>`. */
	const messages = new Map<string, { channelId: string; message: Message }>();
	/** Roles by member; a missing member is not in the server. */
	const roles = new Map<string, Set<string>>();
	let next = 0;
	const add = (channelId: string, message: Message) => {
		const id = String(900000000000000000n + BigInt(++next));
		messages.set(id, { channelId, message });
		return id;
	};
	const within = (channelId: string) =>
		[...messages.values()].filter((m) => m.channelId === channelId).map((m) => m.message);
	return {
		messages,
		roles,
		in: within,
		dms: (userId: string) => within(`dm-${userId}`),
		reviewChannelProblem: vi.fn<RionnagDiscord['reviewChannelProblem']>(async () => null),
		auditPrivateChannels: vi.fn<RionnagDiscord['auditPrivateChannels']>(async () => []),
		post: vi.fn<RionnagDiscord['post']>(async (channelId, message) => add(channelId, message)),
		edit: vi.fn<RionnagDiscord['edit']>(async (channelId, messageId, message) => {
			if (!messages.has(messageId)) return false;
			messages.set(messageId, { channelId, message });
			return true;
		}),
		remove: vi.fn<RionnagDiscord['remove']>(async (_, messageId) => {
			messages.delete(messageId);
		}),
		sendDm: vi.fn<RionnagDiscord['sendDm']>(async (userId, message) => {
			const channelId = `dm-${userId}`;
			return { channelId, messageId: add(channelId, message) };
		}),
		memberRoles: vi.fn<RionnagDiscord['memberRoles']>(async (userId) => {
			const held = roles.get(userId);
			return held ? [...held] : null;
		}),
		addRole: vi.fn<RionnagDiscord['addRole']>(async (userId, roleId) => {
			roles.get(userId)?.add(roleId);
		}),
		removeRole: vi.fn<RionnagDiscord['removeRole']>(async (userId, roleId) => {
			roles.get(userId)?.delete(roleId);
		})
	} satisfies RionnagDiscord & Record<string, unknown>;
}

export type FakeDiscord = ReturnType<typeof fakeDiscord>;

/** The visible text of a message, for assertions. */
export const textOf = (message: Message | undefined) => JSON.stringify(message ?? null);
