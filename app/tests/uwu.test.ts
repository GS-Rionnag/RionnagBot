/** The Third Eye: the transform matches the Python library, and the repost contract holds. */
import {
	ApplicationCommandOptionType,
	ChannelType,
	GatewayIntentBits,
	MessageFlags,
	MessageType,
	PermissionFlagsBits,
	PermissionsBitField,
	type ChatInputCommandInteraction,
	type ClientEvents
} from 'discord.js';
import type { Logger } from '../src/lib/server/log.ts';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { thirdEyeModule } from '../src/lib/server/servers/third_eye/index.ts';
import { openLocks } from '../src/lib/server/servers/third_eye/locks.ts';
import type { Download } from '../src/lib/server/servers/third_eye/repost.ts';
import { onlyUrls } from '../src/lib/server/servers/third_eye/text.ts';
import { SMILEYS, uwuify } from '../src/lib/server/servers/third_eye/uwuify.ts';
import fixtures from './fixtures/uwu.json' with { type: 'json' };
import { silentLogger } from './helpers.ts';

describe('the transform matches uwuify 1.3.1', () => {
	test('uses the same smileys', () => {
		expect(SMILEYS).toEqual(fixtures.smileys);
	});

	test.each(fixtures.transform)('%j', (input, expected) => {
		let next = 0;
		expect(uwuify(input, (options) => options[next++ % options.length])).toBe(expected);
	});

	test('picks a smiley from the list by default', () => {
		const output = uwuify('hi.');
		expect(SMILEYS.some((smiley) => output.endsWith(smiley))).toBe(true);
	});
});

describe('URL-only messages', () => {
	test.each(fixtures.onlyUrls as [string, boolean][])('%j is %s', (input, expected) => {
		expect(onlyUrls(input)).toBe(expected);
	});
});

const LOCKED = '1311111111111111111';
const BOT = '999999999999999999';

let folder: string;
const fakeLog = () => ({ ...silentLogger, warn: vi.fn<Logger['warn']>(), error: vi.fn<Logger['error']>() });
let log: ReturnType<typeof fakeLog>;
const modules: ReturnType<typeof thirdEyeModule>[] = [];
beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'third-eye-bot-'));
	log = fakeLog();
});
afterEach(() => {
	for (const module of modules.splice(0)) module.close();
	rmSync(folder, { recursive: true, force: true });
});

function lock(id = LOCKED) {
	const locks = openLocks(folder);
	locks.set(id, true);
	locks.close();
}

function setup(download = vi.fn<Download>(async () => Buffer.from('file'))) {
	const module = thirdEyeModule({ dataDir: folder, log, download });
	modules.push(module);
	const hook = {
		name: 'UwU lock',
		owner: { id: BOT },
		token: 'secret-webhook-token',
		send: vi.fn(async () => ({ id: '77' })),
		deleteMessage: vi.fn(async () => {})
	};
	const channel = {
		id: '123',
		type: ChannelType.GuildText as ChannelType,
		isThread: () => false,
		permissionsFor: vi.fn(() => new PermissionsBitField(PermissionsBitField.All)),
		fetchWebhooks: vi.fn(async () => new Map<string, object>()),
		createWebhook: vi.fn(async () => hook)
	};
	const message = (changes: Record<string, unknown> = {}) => ({
		guildId: '1549838808680374293',
		guild: { members: { me: { id: BOT } } },
		client: { user: { id: BOT } },
		channelId: channel.id,
		channel,
		author: { id: LOCKED, bot: false, displayName: 'alice', displayAvatarURL: () => 'https://x/user.png' },
		member: { displayName: 'Alice', displayAvatarURL: () => 'https://cdn.discordapp.com/avatar.png' },
		webhookId: null,
		content: 'hello everyone',
		attachments: new Map<string, object>(),
		stickers: new Map<string, object>(),
		poll: null,
		type: MessageType.Default,
		delete: vi.fn(async () => {}),
		...changes
	});
	const receive = (value: object) =>
		module.events.messageCreate!(value as unknown as ClientEvents['messageCreate'][0]) as Promise<void>;
	const sent = (call = 0) =>
		(hook.send.mock.calls[call] as unknown as [Record<string, unknown>])[0] as {
			content?: string;
			files: { name: string; attachment: Buffer; description: string }[];
			[key: string]: unknown;
		};
	return { module, hook, channel, message, receive, sent, download };
}

/** Every permission but one. Administrator is left out, as it would grant the missing one. */
const allBut = (missing: bigint) =>
	new PermissionsBitField(PermissionsBitField.All & ~(missing | PermissionFlagsBits.Administrator));
const attachment = (name: string) => ({ name, url: `https://cdn.discordapp.com/${name}`, description: 'alt' });
const attachments = (count: number) =>
	new Map(Array.from({ length: count }, (_, i) => [String(i), attachment(`${i}.png`)]));

describe('replacing a locked message', () => {
	test('reposts with the name and avatar, without pings, then deletes the original', async () => {
		lock();
		const { hook, message, receive, sent } = setup();
		const original = message();
		await receive(original);
		expect(sent()).toMatchObject({
			content: expect.stringContaining('hewwo'),
			username: 'Alice',
			avatarURL: 'https://cdn.discordapp.com/avatar.png',
			allowedMentions: { parse: [] }
		});
		expect(sent().threadId).toBeUndefined();
		expect(hook.send.mock.invocationCallOrder[0])
			.toBeLessThan(original.delete.mock.invocationCallOrder[0]);
	});

	test('keeps the original when the repost fails, and logs no content or token', async () => {
		lock();
		const { hook, message, receive } = setup();
		hook.send.mockRejectedValue(new Error('hello everyone secret-webhook-token'));
		const original = message();
		await receive(original);
		expect(original.delete).not.toHaveBeenCalled();
		const logged = JSON.stringify(log.warn.mock.calls);
		expect(logged).toContain('123');
		expect(logged).not.toMatch(/hello|secret-webhook-token/);
		expect(log.warn.mock.calls[0]).toHaveLength(1);
	});

	test('removes the copy again when the original cannot be deleted', async () => {
		lock();
		const { hook, message, receive } = setup();
		await receive(message({ delete: vi.fn().mockRejectedValue(new Error('Missing Permissions')) }));
		expect(hook.deleteMessage).toHaveBeenCalledWith({ id: '77' }, undefined);
		expect(log.warn).toHaveBeenCalled();
	});

	test('uploads attachments again, keeping name and description', async () => {
		lock();
		const { message, receive, sent, download } = setup();
		await receive(message({ content: '', attachments: new Map([['1', attachment('SPOILER_a.png')]]) }));
		expect(download).toHaveBeenCalledWith('https://cdn.discordapp.com/SPOILER_a.png');
		expect(sent().content).toBeUndefined();
		expect(sent().files).toHaveLength(1);
		expect(sent().files[0]).toMatchObject({ name: 'SPOILER_a.png', description: 'alt' });
	});

	test('keeps the original when an attachment cannot be downloaded', async () => {
		lock();
		const { hook, message, receive } = setup(vi.fn().mockRejectedValue(new Error('gone')));
		const original = message({ attachments: attachments(1) });
		await receive(original);
		expect(hook.send).not.toHaveBeenCalled();
		expect(original.delete).not.toHaveBeenCalled();
	});

	test('attaches text that is too long instead of cutting it', async () => {
		lock();
		const { message, receive, sent } = setup();
		await receive(message({ content: 'hello '.repeat(500) }));
		expect(sent().content!.length).toBeLessThanOrEqual(2000);
		expect(sent().files[0].name).toBe('uwu-message.txt');
		expect(sent().files[0].attachment.toString('utf8').length).toBeGreaterThan(2000);
	});

	test('leaves a message alone when the copy would need more than ten files', async () => {
		lock();
		const { hook, message, receive } = setup();
		const original = message({ content: 'hello '.repeat(500), attachments: attachments(10) });
		await receive(original);
		expect(hook.send).not.toHaveBeenCalled();
		expect(original.delete).not.toHaveBeenCalled();
	});

	test.each([
		['a URL on its own', { content: 'https://example.com/hello' }],
		['a bot', { author: { id: LOCKED, bot: true } }],
		['a webhook', { webhookId: '5' }],
		['an unlocked member', { author: { id: '1', bot: false } }],
		['a sticker', { stickers: new Map([['1', {}]]) }],
		['a poll', { poll: {} }],
		['a system message', { type: MessageType.UserJoin }],
		['an empty message', { content: '' }]
	])('ignores %s', async (_, changes) => {
		lock();
		const { hook, channel, message, receive } = setup();
		const original = message(changes);
		await receive(original);
		expect(channel.fetchWebhooks).not.toHaveBeenCalled();
		expect(hook.send).not.toHaveBeenCalled();
		expect(original.delete).not.toHaveBeenCalled();
	});

	test('transforms replies and text that comes with a URL', async () => {
		lock();
		const { hook, message, receive } = setup();
		await receive(message({ content: 'hello https://example.com', type: MessageType.Reply }));
		expect(hook.send).toHaveBeenCalledTimes(1);
	});

	test('ignores voice channel chat', async () => {
		lock();
		const { hook, channel, message, receive } = setup();
		channel.type = ChannelType.GuildVoice;
		await receive(message());
		expect(hook.send).not.toHaveBeenCalled();
	});

	test.each([
		PermissionFlagsBits.ViewChannel,
		PermissionFlagsBits.ManageMessages,
		PermissionFlagsBits.ManageWebhooks,
		PermissionFlagsBits.SendMessages
	])('keeps the original without permission %s', async (missing) => {
		lock();
		const { hook, channel, message, receive } = setup();
		channel.permissionsFor.mockReturnValue(allBut(missing));
		const original = message();
		await receive(original);
		expect(hook.send).not.toHaveBeenCalled();
		expect(original.delete).not.toHaveBeenCalled();
	});

	test('posts into a thread through its text channel, needing the thread permission', async () => {
		lock();
		const { hook, channel, message, receive, sent } = setup();
		const permissions = vi.fn(() => allBut(PermissionFlagsBits.SendMessages));
		const thread = { id: '456', parent: channel, isThread: () => true, permissionsFor: permissions };
		await receive(message({ channel: thread, channelId: '456' }));
		expect(sent().threadId).toBe('456');
		permissions.mockReturnValue(allBut(PermissionFlagsBits.SendMessagesInThreads));
		await receive(message({ channel: thread, channelId: '456' }));
		const forum = { ...thread, parent: { ...channel, type: ChannelType.GuildForum } };
		permissions.mockReturnValue(new PermissionsBitField(PermissionsBitField.All));
		await receive(message({ channel: forum, channelId: '456' }));
		expect(hook.send).toHaveBeenCalledTimes(1);
	});

	test('reuses its own webhook, ignoring others, and forgets it after a failure', async () => {
		lock();
		const { hook, channel, message, receive } = setup();
		const foreign = { ...hook, owner: { id: '1' }, send: vi.fn() };
		channel.fetchWebhooks.mockResolvedValue(new Map([['1', foreign], ['2', hook]]));
		await receive(message());
		await receive(message());
		expect(channel.fetchWebhooks).toHaveBeenCalledTimes(1);
		expect(channel.createWebhook).not.toHaveBeenCalled();
		expect(foreign.send).not.toHaveBeenCalled();
		hook.send.mockRejectedValueOnce(new Error('Unknown Webhook'));
		await receive(message());
		await receive(message());
		expect(channel.fetchWebhooks).toHaveBeenCalledTimes(2);
	});

	test('keeps the order of messages in a channel', async () => {
		lock();
		let release!: (file: Buffer) => void;
		const slow = new Promise<Buffer>((done) => (release = done));
		const { message, receive, sent, hook } = setup(vi.fn(() => slow));
		const first = receive(message({ content: 'first', attachments: attachments(1) }));
		const second = receive(message({ content: 'second' }));
		await new Promise((done) => setTimeout(done, 20));
		expect(hook.send).not.toHaveBeenCalled();
		release(Buffer.from('x'));
		await Promise.all([first, second]);
		expect(sent(0).content).toContain('fiwst');
		expect(sent(1).content).toContain('second');
	});
});

describe('/uwuify', () => {
	function use(
		module: ReturnType<typeof thirdEyeModule>,
		changes: Record<string, unknown> = {},
		target = { id: LOCKED, bot: false }
	) {
		const reply = vi.fn();
		const interaction = {
			memberPermissions: new PermissionsBitField(PermissionFlagsBits.ManageMessages),
			appPermissions: new PermissionsBitField(PermissionsBitField.All),
			options: { getUser: () => target, getMember: () => ({ displayName: 'Bob' }) },
			reply,
			...changes
		};
		module.commands[0].execute(interaction as unknown as ChatInputCommandInteraction);
		return reply.mock.calls[0][0] as { content: string; flags: number };
	}
	const locked = () => {
		const locks = openLocks(folder);
		const answer = locks.has(LOCKED);
		locks.close();
		return answer;
	};

	test('is a moderator command whose only option is the member', () => {
		const { module } = setup();
		expect(module.commands.map((c) => c.definition)).toEqual([
			expect.objectContaining({
				name: 'uwuify',
				default_member_permissions: String(PermissionFlagsBits.ManageMessages),
				options: [expect.objectContaining({
					name: 'member', type: ApplicationCommandOptionType.User, required: true
				})]
			})
		]);
		expect(module.intents).toEqual(expect.arrayContaining(
			[GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent]
		));
		expect(existsSync(join(folder, 'uwu-locks.sqlite3'))).toBe(false);
	});

	test('toggles a saved lock on and off, answering privately', () => {
		const { module } = setup();
		const on = use(module);
		expect(on).toMatchObject({ content: expect.stringContaining('enabled for Bob'), flags: MessageFlags.Ephemeral });
		expect(locked()).toBe(true);
		expect(use(module).content).toContain('disabled for Bob');
		expect(locked()).toBe(false);
	});

	test.each([
		['without Manage Messages', { memberPermissions: new PermissionsBitField() }, undefined],
		['for a bot', {}, { id: LOCKED, bot: true }],
		['for someone not in the server', { options: { getUser: () => ({ id: LOCKED, bot: false }), getMember: () => null } }, undefined],
		['when the bot lacks webhooks', { appPermissions: new PermissionsBitField(PermissionFlagsBits.ManageMessages) }, undefined]
	])('refuses %s', (_, changes, target) => {
		const { module } = setup();
		expect(use(module, changes, target).flags).toBe(MessageFlags.Ephemeral);
		expect(locked()).toBe(false);
	});

	test('can unlock even when the bot lost its permissions', () => {
		lock();
		const { module } = setup();
		expect(use(module, { appPermissions: new PermissionsBitField() }).content).toContain('disabled');
		expect(locked()).toBe(false);
	});

	test('switches off only itself when the saved locks cannot be read', async () => {
		writeFileSync(join(folder, 'locks.sqlite3'), 'not a database '.repeat(20));
		const { module, hook, message, receive } = setup();
		await receive(message());
		expect(use(module).content).toMatch(/unavailable/);
		expect(hook.send).not.toHaveBeenCalled();
		expect(log.error).toHaveBeenCalledTimes(1);
	});
});
