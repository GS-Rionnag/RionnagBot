/** Application review in Discord: posting, updating, deciding and who may decide. */
import { MessageFlags, type MessageComponentInteraction } from 'discord.js';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { SCRIM_GAME } from '../src/lib/scrims.ts';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { getGame } from '../src/lib/server/forms/games.ts';
import { getApplication, saveSignup } from '../src/lib/server/profiles/store.ts';
import { reviewButton } from '../src/lib/server/servers/rionnag/review/button.ts';
import { reviewMessage } from '../src/lib/server/servers/rionnag/review/message.ts';
import { acceptOwnerApplications, decide } from '../src/lib/server/servers/rionnag/review/store.ts';
import { syncReviews } from '../src/lib/server/servers/rionnag/review/sync.ts';
import { createWarnOnce } from '../src/lib/server/servers/rionnag/warn.ts';
import { fakeDiscord, REVIEWS, textOf, type FakeDiscord } from './discord-fake.ts';
import { silentLogger } from './helpers.ts';
import { addPlayer, NOW, OWNER, playerId } from './scrim-fixtures.ts';

const game = getGame(SCRIM_GAME)!;
const { managerRole, tryoutRole } = game.discord;
const MANAGER = '100000000000000050';
const SITE = 'https://esports.example';

let db: Db;
let discord: FakeDiscord;
beforeEach(() => {
	db = openDatabase(':memory:');
	discord = fakeDiscord();
});
afterEach(() => db.close());

const channels = { [SCRIM_GAME]: REVIEWS };
const sync = (configured: Record<string, string> = channels) =>
	syncReviews({
		db, discord, channels: configured, publicOrigin: SITE, warn: createWarnOnce(silentLogger)
	});
const applicant = (index = 1) => addPlayer(db, index, { status: 'pending' });
const appId = (discordId: string) =>
	db.prepare('SELECT id FROM applications WHERE discord_id=?').pluck().get(discordId) as number;
const row = (discordId: string) =>
	db.prepare('SELECT * FROM applications WHERE discord_id=?').get(discordId) as Record<string, unknown>;
const trash = () => db.prepare('SELECT message_id FROM discord_trash').pluck().all();

async function postedApplicant(index = 1) {
	const id = applicant(index);
	await sync();
	return id;
}

function edit(discordId: string, name: string) {
	saveSignup(db, {
		discordId, game: SCRIM_GAME, expectedStatus: 'pending',
		input: {
			account: { uid: '1', name }, timeZone: 'America/New_York', bestRole: 'duelist',
			secondRole: 'strategist', availability: [{ day: 0, start: 1140, end: 1260 }], answers: {}
		}
	}, NOW + 5);
}

describe('the review post', () => {
	test('shows the application with Accept and Reject for that exact revision', () => {
		const id = applicant();
		const message = reviewMessage(db, appId(id), SITE)!;
		const text = textOf(message);
		for (const part of ['Marvel Rivals application', `<@${id}>`, 'Account 1', 'UTC',
			'Vanguard', 'Saturday', '6 PM', SITE, 'Waiting for review']) {
			expect(text, part).toContain(part);
		}
		const buttons = (message.components![0] as { components: { custom_id: string; label: string }[] })
			.components;
		expect(buttons.map((b) => [b.label, b.custom_id])).toEqual([
			['Accept', `rionnag:review:accept:${appId(id)}:1`],
			['Reject', `rionnag:review:reject:${appId(id)}:1`]
		]);
	});

	test('escapes formatting in what members typed', () => {
		const id = applicant();
		db.prepare("UPDATE profiles SET account_name='**boss** [x](https://evil.example)'").run();
		const text = textOf(reviewMessage(db, appId(id), SITE)!);
		expect(text).not.toContain('**boss**');
		expect(text).not.toContain('[x](https://evil.example)');
	});

	test('is posted once and edited only after a change', async () => {
		const id = applicant();
		await sync();
		await sync();
		expect(discord.post).toHaveBeenCalledTimes(1);
		expect(discord.edit).not.toHaveBeenCalled();
		expect(row(id)).toMatchObject({ review_channel_id: REVIEWS, review_state: 'pending:1' });

		edit(id, 'Renamed');
		await sync();
		await sync();
		expect(discord.post).toHaveBeenCalledTimes(1);
		expect(discord.edit).toHaveBeenCalledTimes(1);
		expect(textOf(discord.in(REVIEWS)[0])).toContain('Renamed');
		expect(textOf(discord.in(REVIEWS)[0])).toContain(`:accept:${appId(id)}:2`);
	});

	test('shows the decision and drops the buttons', async () => {
		const id = applicant();
		await sync();
		decide(db, { applicationId: appId(id), revision: 1, accept: false, reviewerId: MANAGER }, NOW);
		await sync();
		await sync();
		expect(discord.edit).toHaveBeenCalledTimes(1);
		const [post] = discord.in(REVIEWS);
		expect(post.components).toEqual([]);
		expect(textOf(post)).toContain(`Rejected by <@${MANAGER}>`);
	});

	test('is posted again if someone deleted it while still waiting', async () => {
		const id = applicant();
		await sync();
		discord.messages.clear();
		edit(id, 'Renamed');
		await sync();
		await sync();
		expect(discord.in(REVIEWS)).toHaveLength(1);
	});

	test('moves when the review channel changes', async () => {
		applicant();
		await sync();
		const [first] = discord.messages.keys();
		await sync({ [SCRIM_GAME]: '200000000000000002' });
		expect(discord.in('200000000000000002')).toHaveLength(1);
		expect(trash()).toEqual([first]);
	});

	test('is not posted without a configured, private channel', async () => {
		const id = applicant();
		await sync({});
		discord.reviewChannelProblem.mockResolvedValue('everyone can see it');
		await sync();
		expect(discord.post).not.toHaveBeenCalled();
		expect(row(id).review_message_id).toBeNull();
	});

	test('says in the log why an application is not being posted', async () => {
		applicant();
		const log = { ...silentLogger, warn: vi.fn() };
		const warn = createWarnOnce(log);
		const run = (configured: Record<string, string>) =>
			syncReviews({ db, discord, channels: configured, publicOrigin: SITE, warn });
		await run({});
		await run({});
		expect(log.warn.mock.calls).toEqual([
			[expect.stringContaining('MARVEL_RIVALS_REVIEW_CHANNEL_ID'), undefined]
		]);
	});

	test('does not add new answers to a channel that stopped being private', async () => {
		const id = applicant();
		await sync();
		discord.reviewChannelProblem.mockResolvedValue('everyone can see it');
		edit(id, 'Renamed');
		await sync();
		expect(discord.edit).not.toHaveBeenCalled();
	});

	test.each(['permission drift', 'configuration removed'])('queues unchanged review posts after %s', async (cause) => {
		const pending = applicant(1);
		const decided = applicant(2);
		await sync();
		decide(db, { applicationId: appId(decided), revision: 1, accept: false, reviewerId: MANAGER }, NOW);
		await sync();
		const tracked = [...discord.messages.keys()];
		expect(tracked).toHaveLength(2);
		discord.edit.mockClear();
		if (cause === 'permission drift') discord.reviewChannelProblem.mockResolvedValue('everyone can see it');
		await sync(cause === 'configuration removed' ? {} : channels);
		expect(trash()).toEqual(tracked);
		expect(row(decided).review_message_id).toBeNull();
		expect(row(pending).review_message_id).toBeNull();
		expect(discord.post).toHaveBeenCalledTimes(2);
		expect(discord.edit).not.toHaveBeenCalled();
	});

	test('retains a tracked post when a transient request failure prevents auditing it', async () => {
		const id = applicant();
		await sync();
		const [message] = discord.messages.keys();
		discord.reviewChannelProblem.mockRejectedValueOnce(new Error('timeout'));
		await sync();
		expect(row(id).review_message_id).toBe(message);
		expect(trash()).toEqual([]);
	});

	test('is deleted if the applicant leaves while it is being posted', async () => {
		const id = applicant();
		const original = discord.post.getMockImplementation()!;
		discord.post.mockImplementationOnce(async (...args) => {
			const messageId = await original(...args);
			db.prepare('DELETE FROM members WHERE discord_id=?').run(id);
			return messageId;
		});
		await sync();
		expect(trash()).toEqual([...discord.messages.keys()]);
	});

	test('one failing post does not hold back the next', async () => {
		applicant(1);
		const second = applicant(2);
		discord.post.mockRejectedValueOnce(new Error('rate limited'));
		await sync();
		expect(row(second).review_message_id).toEqual(expect.any(String));
	});
});

describe('deciding', () => {
	test('records one decision and queues the applicant DM', () => {
		const id = applicant();
		const choose = (revision: number) =>
			decide(db, { applicationId: appId(id), revision, accept: true, reviewerId: MANAGER }, NOW);
		expect(choose(2)).toBe('stale');
		expect(getApplication(db, id, SCRIM_GAME)?.status).toBe('pending');
		expect(choose(1)).toBe('ok');
		expect(choose(1)).toBe('already');
		expect(row(id)).toMatchObject({ status: 'accepted', decided_by: MANAGER, decided_at: NOW, role_pending: 1 });
		expect(db.prepare('SELECT discord_id, subject, status, expires_at FROM notifications').all())
			.toEqual([{
				discord_id: id, subject: `application:${SCRIM_GAME}:${NOW}:accepted`,
				status: 'pending', expires_at: null
			}]);
		expect(decide(db, { applicationId: 999, revision: 1, accept: true, reviewerId: MANAGER }, NOW))
			.toBe('missing');
	});

	test('accepts the owner at once, with no DM and no post', async () => {
		const owner = applicant(99);
		const other = applicant(1);
		expect(owner).toBe(OWNER);
		expect(acceptOwnerApplications(db, OWNER, NOW)).toBe(1);
		expect(acceptOwnerApplications(db, OWNER, NOW)).toBe(0);
		expect(row(owner)).toMatchObject({ status: 'accepted', decided_by: OWNER, role_pending: 1 });
		expect(row(other).status).toBe('pending');
		expect(db.prepare('SELECT count(*) FROM notifications').pluck().get()).toBe(0);
		await sync();
		expect(discord.post).toHaveBeenCalledTimes(1);
	});
});

describe('the Accept and Reject buttons', () => {
	function press(userId: string, args: string[], roles: string[] = [], originalMessageId?: string) {
		const messageId = originalMessageId ?? db.prepare('SELECT review_message_id FROM applications WHERE id = ?')
			.pluck().get(Number(args[1]));
		const interaction = {
			isButton: () => true,
			user: { id: userId },
			member: { roles: { cache: new Map(roles.map((role) => [role, {}])) } },
			guild: { ownerId: OWNER },
			channelId: REVIEWS,
			message: { id: messageId },
			reply: vi.fn(),
			deferReply: vi.fn(),
			editReply: vi.fn()
		};
		const changed = vi.fn();
		const handler = reviewButton({ db, discord, warn: createWarnOnce(silentLogger), changed, now: () => NOW });
		return {
			interaction,
			changed,
			done: handler.execute(interaction as unknown as MessageComponentInteraction, args)
		};
	}
	const accept = (id: string) => ['accept', String(appId(id)), '1'];
	const answer = (interaction: ReturnType<typeof press>['interaction']) =>
		textOf((interaction.editReply.mock.calls[0] ?? interaction.reply.mock.calls[0])?.[0]);

	test('let a manager accept another member, who gets the tryout role', async () => {
		const id = await postedApplicant();
		discord.roles.set(id, new Set());
		const { interaction, changed, done } = press(MANAGER, accept(id), [managerRole]);
		await done;
		expect(interaction.deferReply).toHaveBeenCalledWith({ flags: MessageFlags.Ephemeral });
		expect(getApplication(db, id, SCRIM_GAME)?.status).toBe('accepted');
		expect([...discord.roles.get(id)!]).toEqual([tryoutRole]);
		expect(answer(interaction)).toContain('Accepted');
		expect(changed).toHaveBeenCalled();
	});

	test('say so when the role cannot be given yet', async () => {
		const id = await postedApplicant();
		discord.roles.set(id, new Set());
		discord.addRole.mockRejectedValue(new Error('Missing Permissions'));
		const { interaction, done } = press(MANAGER, accept(id), [managerRole]);
		await done;
		expect(getApplication(db, id, SCRIM_GAME)?.status).toBe('accepted');
		expect(row(id).role_pending).toBe(1);
		expect(answer(interaction)).toMatch(/keep trying/);
	});

	test('reject without touching roles', async () => {
		const id = await postedApplicant();
		discord.roles.set(id, new Set());
		await press(MANAGER, ['reject', String(appId(id)), '1'], [managerRole]).done;
		expect(getApplication(db, id, SCRIM_GAME)?.status).toBe('rejected');
		expect(discord.addRole).not.toHaveBeenCalled();
	});

	test.each([
		['a manager reviewing themselves', playerId(1), [managerRole]],
		['someone without the manager role', MANAGER, ['300000000000000001']],
		['the applicant', playerId(1), []]
	])('refuse %s', async (_, reviewer, roles) => {
		const id = await postedApplicant();
		const { interaction, done } = press(reviewer, accept(id), roles);
		await done;
		expect(getApplication(db, id, SCRIM_GAME)?.status).toBe('pending');
		expect(interaction.reply).toHaveBeenCalledWith(
			expect.objectContaining({ flags: MessageFlags.Ephemeral })
		);
		expect(discord.addRole).not.toHaveBeenCalled();
	});

	test('let the owner review anyone, including themselves, without any role', async () => {
		const owner = await postedApplicant(99);
		discord.roles.set(owner, new Set());
		await press(OWNER, accept(owner)).done;
		expect(getApplication(db, owner, SCRIM_GAME)?.status).toBe('accepted');
	});

	test('refuse an out-of-date post and refresh it', async () => {
		const id = await postedApplicant();
		edit(id, 'Renamed');
		const { interaction, changed, done } = press(MANAGER, accept(id), [managerRole]);
		await done;
		expect(getApplication(db, id, SCRIM_GAME)?.status).toBe('pending');
		expect(answer(interaction)).toMatch(/changed/);
		expect(changed).toHaveBeenCalled();
	});

	test('answer a second press and a vanished application plainly', async () => {
		const id = await postedApplicant();
		discord.roles.set(id, new Set());
		const args = accept(id);
		await press(MANAGER, args, [managerRole]).done;
		const again = press(MANAGER, args, [managerRole]);
		await again.done;
		expect(answer(again.interaction)).toMatch(/already/);
		const gone = press(MANAGER, ['accept', '999', '1'], [managerRole]);
		await gone.done;
		expect(answer(gone.interaction)).toMatch(/no longer exists/);
	});

	test('an old post cannot decide a replacement application that reuses the row ID', async () => {
		const first = await postedApplicant(1);
		const args = accept(first);
		const messageId = row(first).review_message_id as string;
		db.prepare('DELETE FROM members WHERE discord_id = ?').run(first);
		const replacement = await postedApplicant(2);
		expect(accept(replacement)).toEqual(args);
		const old = press(MANAGER, args, [managerRole], messageId);
		await old.done;
		expect(answer(old.interaction)).toMatch(/no longer exists/);
		expect(getApplication(db, replacement, SCRIM_GAME)?.status).toBe('pending');
		expect(discord.post.mock.calls[1][2]).not.toBe(discord.post.mock.calls[0][2]);
	});

	test.each([[['approve', '1', '1']], [['accept', 'x', '1']], [['accept', '1']]])(
		'ignore a malformed button %j',
		async (args) => {
			const id = applicant();
			const { interaction, done } = press(OWNER, args);
			await done;
			expect(interaction.reply).toHaveBeenCalled();
			expect(getApplication(db, id, SCRIM_GAME)?.status).toBe('pending');
		}
	);
});
