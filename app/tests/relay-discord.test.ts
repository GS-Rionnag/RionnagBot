/** The REST port of the relays, against a stand-in for the REST client. */
import { describe, expect, test, vi } from 'vitest';
import { restRelayDiscord } from '../src/lib/server/features/conversations/discord.ts';

test('only the configured manager role can be pinged from a forum starter', async () => {
	const managerRoleId = '100000000000000001';
	const post = vi.fn<(route: string, options: { body: unknown }) => Promise<{ id: string }>>();
	post.mockResolvedValue({ id: '1' });
	const discord = restRelayDiscord({ post, get: vi.fn(), put: vi.fn(), patch: vi.fn() });
	const embeds = [{ description: '@everyone <@&100000000000000002>' }];
	await discord.createForumPost('forum', 'Scrim request', { embeds, managerRoleId });
	expect(post.mock.calls[0]?.[1].body).toMatchObject({
		message: {
			content: `<@&${managerRoleId}>`,
			embeds,
			allowed_mentions: { parse: [], roles: [managerRoleId] }
		}
	});
	await discord.createForumPost('forum', 'Scrim request', { embeds });
	expect(post.mock.calls[1]?.[1].body).toMatchObject({
		message: { content: undefined, allowed_mentions: { parse: [] } }
	});
});

async function postedAs(name: string): Promise<string> {
	const post = vi.fn(async () => ({ id: '1' }));
	const rest = { post, get: vi.fn(), put: vi.fn(), patch: vi.fn() };
	await restRelayDiscord(rest).executeWebhook({ id: 'hook', token: 'token' }, 'thread', {
		content: 'hi',
		username: name,
		avatarUrl: null
	});
	const [, options] = post.mock.calls[0] as unknown as [string, { body: { username: string } }];
	return options.body.username;
}

describe('removing buttons', () => {
	test('sends no components at all, not an empty row Discord rejects', async () => {
		const patch = vi.fn(async () => ({}));
		const rest = { post: vi.fn(), get: vi.fn(), put: vi.fn(), patch };
		await restRelayDiscord(rest).edit('thread', 'message', { buttons: [] });
		const [, options] = patch.mock.calls[0] as unknown as [string, { body: { components: unknown[] } }];
		expect(options.body.components).toEqual([]);
	});
});

describe('webhook names', () => {
	test.each(['Clyde', 'discord_dan', 'The DISCORD', 'discordiscord'])(
		'%s is rewritten so Discord accepts it, and stays readable',
		async (name) => {
			const sent = await postedAs(name);
			expect(sent).not.toMatch(/discord|clyde/i);
			expect(sent.replaceAll('·', '')).toBe(name);
		}
	);

	test.each(['everyone', 'Here'])('%s alone is not used as it is', async (name) => {
		const sent = await postedAs(name);
		expect(sent.toLowerCase()).not.toBe(name.toLowerCase());
		expect(sent).toContain(name);
	});

	test('an ordinary name is unchanged, a blank one gets a name and a long one is cut', async () => {
		expect(await postedAs('Rival Captain')).toBe('Rival Captain');
		expect(await postedAs('  ')).toBe('Unknown');
		expect(await postedAs('a'.repeat(100))).toHaveLength(80);
		expect(await postedAs('discord'.repeat(20))).toHaveLength(80);
	});
});
