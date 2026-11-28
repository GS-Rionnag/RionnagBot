/** An in-memory stand-in for the DM port. Nothing here reaches the network. */
import { vi } from 'vitest';
import type { DmDiscord, Message } from '../src/lib/server/features/scrims/notify/discord.ts';

export function fakeDiscord() {
	/** Live messages by ID. DM channels are named `dm-<user>`. */
	const messages = new Map<string, { channelId: string; message: Message }>();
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
		dms: (userId: string) => within(`dm-${userId}`),
		edit: vi.fn<DmDiscord['edit']>(async (channelId, messageId, message) => {
			if (!messages.has(messageId)) return false;
			messages.set(messageId, { channelId, message });
			return true;
		}),
		remove: vi.fn<DmDiscord['remove']>(async (_, messageId) => {
			messages.delete(messageId);
		}),
		sendDm: vi.fn<DmDiscord['sendDm']>(async (userId, message) => {
			const channelId = `dm-${userId}`;
			return { channelId, messageId: add(channelId, message) };
		})
	} satisfies DmDiscord & Record<string, unknown>;
}

export type FakeDiscord = ReturnType<typeof fakeDiscord>;

/** The visible text of a message, for assertions. */
export const textOf = (message: Message | undefined) => JSON.stringify(message ?? null);
