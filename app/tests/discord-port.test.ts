/** The only way scrim DMs touch Discord, against a fake REST client. */
import { ChannelType, DiscordAPIError, Routes } from 'discord.js';
import { describe, expect, test, vi } from 'vitest';
import { nonceFor, restDiscord } from '../src/lib/server/features/scrims/notify/discord.ts';

const CHANNEL = '200000000000000001';
const USER = '100000000000000001';
const BOT = '100000000000000009';

const apiError = (code: number) =>
	new DiscordAPIError({ code, message: 'nope' }, code, 400, 'POST', '', {
		body: undefined,
		files: undefined
	});

function fake() {
	const rest = { get: vi.fn(), post: vi.fn(), patch: vi.fn(), delete: vi.fn() };
	return { rest, discord: restDiscord(rest, BOT) };
}

/** What Discord answers about the channel and message being removed. */
function removalTarget(
	rest: ReturnType<typeof fake>['rest'],
	{ type = ChannelType.DM, authorId = BOT } = {}
) {
	rest.get.mockImplementation(async (route: string) => {
		if (route === Routes.channel(CHANNEL)) return { id: CHANNEL, type };
		return { channel_id: CHANNEL, id: '9', author: { id: authorId } };
	});
}

describe('messages', () => {
	test('edits without mentions and reports a deleted message', async () => {
		const { rest, discord } = fake();
		rest.patch.mockResolvedValue({});
		expect(await discord.edit(CHANNEL, '9', { components: [] })).toBe(true);
		expect(rest.patch).toHaveBeenCalledWith(Routes.channelMessage(CHANNEL, '9'), {
			body: { components: [], allowed_mentions: { parse: [] } }
		});
		for (const code of [10008, 10003]) {
			rest.patch.mockRejectedValueOnce(apiError(code));
			expect(await discord.edit(CHANNEL, '9', {})).toBe(false);
		}
		rest.patch.mockRejectedValueOnce(apiError(50013));
		await expect(discord.edit(CHANNEL, '9', {})).rejects.toThrow();
	});

	test('removes its own direct messages, treating a deleted one as done', async () => {
		const { rest, discord } = fake();
		removalTarget(rest);
		rest.delete.mockRejectedValueOnce(apiError(10008)).mockRejectedValueOnce(apiError(50001));
		await expect(discord.remove(CHANNEL, '9')).resolves.toBeUndefined();
		await expect(discord.remove(CHANNEL, '9')).rejects.toThrow();
		expect(rest.delete).toHaveBeenCalledWith(Routes.channelMessage(CHANNEL, '9'));
	});

	test('never removes a server message or someone else’s message', async () => {
		const { rest, discord } = fake();
		removalTarget(rest, { type: ChannelType.GuildText });
		await discord.remove(CHANNEL, '9');
		removalTarget(rest, { authorId: USER });
		await discord.remove(CHANNEL, '9');
		expect(rest.delete).not.toHaveBeenCalled();
	});

	test('opens a DM, sends without mentions and reports where the message went', async () => {
		const { rest, discord } = fake();
		rest.post.mockResolvedValueOnce({ id: CHANNEL }).mockResolvedValueOnce({ id: '9' });
		expect(await discord.sendDm(USER, { content: '@everyone' }, 'n2'))
			.toEqual({ channelId: CHANNEL, messageId: '9' });
		expect(rest.post.mock.calls[0]).toEqual([Routes.userChannels(), { body: { recipient_id: USER } }]);
		expect(rest.post.mock.calls[1]).toEqual([Routes.channelMessages(CHANNEL), {
			body: { content: '@everyone', allowed_mentions: { parse: [] }, nonce: 'n2', enforce_nonce: true }
		}]);
	});

	test.each([50007, 50278, 10013])('reports a refused DM (%i)', async (code) => {
		const { rest, discord } = fake();
		rest.post.mockResolvedValueOnce({ id: CHANNEL }).mockRejectedValueOnce(apiError(code));
		expect(await discord.sendDm(USER, { content: 'hi' }, 'n')).toBeNull();
	});

	test('lets a temporary DM failure throw so it is tried again', async () => {
		const { rest, discord } = fake();
		rest.post.mockRejectedValue(new Error('timeout'));
		await expect(discord.sendDm(USER, { content: 'hi' }, 'n')).rejects.toThrow('timeout');
	});

	test('makes short stable nonces', () => {
		expect(nonceFor(USER, 'scrim:1')).toBe(nonceFor(USER, 'scrim:1'));
		expect(nonceFor(USER, 'scrim:1')).not.toBe(nonceFor(USER, 'scrim:2'));
		expect(nonceFor(USER, 'scrim:1').length).toBeLessThanOrEqual(25);
	});
});
