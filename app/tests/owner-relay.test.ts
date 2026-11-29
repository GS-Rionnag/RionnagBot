/** The owner fallback: one notice at a time, Link, the relay both ways, End and the next. */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { SESSION_SECONDS } from '../src/lib/scrims.ts';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { createBoard, type Board } from '../src/lib/server/features/adverts/board.ts';
import {
	createConversations,
	type Conversations
} from '../src/lib/server/features/conversations/index.ts';
import { createTeamStore } from '../src/lib/server/features/teams/store.ts';
import { addForumTeam } from './conversation-harness.ts';
import { silentLogger } from './helpers.ts';
import { fakeRelayDiscord } from './relay-fake.ts';
import { GUILD, NOW } from './scrim-fixtures.ts';

const OWNER = '400000000000000001';
const ALICE = '300000000000000001';
const BOB = '300000000000000002';
const OWNER_DM = `dmchannel-${OWNER}`;

let db: Db;
let fake: ReturnType<typeof fakeRelayDiscord>;
let board: Board;
let conversations: Conversations;
let clock: number;
let dmCount = 0;

beforeEach(() => {
	db = openDatabase(':memory:');
	fake = fakeRelayDiscord();
	addForumTeam(db, fake);
	board = createBoard(db);
	clock = NOW;
	const teams = createTeamStore(db, () => clock);
	conversations = createConversations({
		db,
		scrims: {
			board,
			confirmScrim: vi.fn(() => 'ok' as const),
			cancelScrim: vi.fn(() => 'ok' as const),
			endOutreach: vi.fn()
		},
		teamLog: teams.log,
		discord: fake.discord,
		dms: {
			timeZone: 'America/New_York',
			debounce: { firstSeconds: 0, seconds: 0, maxSeconds: 0 },
			limits: {
				aiPerPersonHour: 5,
				aiPerPersonDay: 20,
				aiPerDay: 300,
				unclearPerHour: 2,
				muteMessages: 10,
				muteWindowSeconds: 60,
				muteSeconds: 3600
			}
		},
		responder: null,
		ownerId: OWNER,
		expirySeconds: 86_400,
		assistant: { name: 'Assistant', avatarUrl: null },
		wakeSidecar: () => {},
		log: silentLogger,
		now: () => clock
	});
});
afterEach(() => db.close());

async function dm(personId: string, content: string, name = personId === ALICE ? 'Alice' : 'Bob') {
	const id = `dm${String(++dmCount).padStart(6, '0')}`;
	db.prepare(
		`INSERT INTO dm_inbox(message_id, channel_id, author_id, author_name, content, attachments,
			created_at) VALUES (?, ?, ?, ?, ?, '[]', ?)`
	).run(id, `dmch-${personId}`, personId, name, content, clock);
	await conversations.intake.processInbox();
	return id;
}

/** DMs naming a listed item and agreeing to it. */
async function accept(personId: string, number: number) {
	await dm(personId, `#${number}`);
	return dm(personId, 'yes');
}

const toOwner = () => fake.state.sent.filter((s) => s.channelId === OWNER_DM);
const outbox = (kind: string) =>
	(
		db
			.prepare('SELECT id, payload FROM sidecar_outbox WHERE kind = ? ORDER BY id')
			.all(kind) as { id: number; payload: string }[]
	).map((r) => ({ id: r.id, payload: JSON.parse(r.payload) }));

/** What the assistant has been asked to send, in order. */
const sent = () => outbox('dm_send').map((row) => row.payload.content as string);
const ASKED_OWNER = 'Requesting a link with the owner, please wait for a reply.';
const LINKED = 'Owner conversation linked. Messages are not AI for now.';

async function link(personId: string) {
	return conversations.owner.press('link', personId, OWNER);
}

/** A button press as Discord delivers it, noting when it was answered and with what. */
function press(customId: string, userId: string, channelId: string, guildId: string | null) {
	const [, name, ...args] = customId.split(':');
	const steps: string[] = [];
	const interaction = {
		user: { id: userId },
		guildId,
		channelId,
		deferReply: vi.fn(async () => void steps.push('deferred')),
		editReply: vi.fn(async (m: { content: string }) => void steps.push(`edit ${m.content}`)),
		reply: vi.fn(async (m: { content: string }) => void steps.push(`reply ${m.content}`))
	};
	// Every Discord call the button makes is noted beside the answers.
	for (const call of ['send', 'edit', 'closeThread', 'createForumPost'] as const) {
		const real = fake.discord[call] as (...a: unknown[]) => Promise<unknown>;
		(fake.discord as unknown as Record<string, unknown>)[call] = async (...a: unknown[]) => {
			steps.push(call);
			return real(...a);
		};
	}
	const button = conversations.feature.components.find((c) => c.name === name)!;
	return { steps, done: button.execute(interaction as never, args) };
}

describe('a captcha on the assistant account', () => {
	const fail = (error: string) =>
		db
			.prepare(
				`INSERT INTO sidecar_outbox(kind, payload, status, error, created_at, updated_at)
				VALUES ('dm_send', '{}', 'failed', ?, ?, ?)`
			)
			.run(error, clock, clock);

	test('is told to the owner once', async () => {
		fail('dm_closed');
		await conversations.settle();
		expect(toOwner()).toEqual([]);
		fail('captcha_required');
		await conversations.settle();
		await conversations.settle();
		expect(toOwner().map((s) => s.message.content)).toEqual([
			'Discord asked the assistant account for a captcha, so it has stopped sending. ' +
				'Solve it in that account, then restart the sidecar.'
		]);
	});
});

describe('buttons that take a while', () => {
	// Discord gives three seconds for the first answer.
	test('Close is acknowledged before the post is worked on', async () => {
		const startsAt = NOW + 5 * 3600;
		const item = board.listItem(
			{
				guildId: GUILD,
				startsAt,
				endsAt: startsAt + SESSION_SECONDS,
				rankMin: 'Diamond I',
				rankMax: 'Diamond I'
			},
			clock
		)!;
		await accept(ALICE, item.number);
		const conversation = conversations.store.openFor(ALICE)!;
		const { steps, done } = press(
			`conversations:close:${conversation.id}`,
			'100000000000000099',
			conversation.threadId!,
			GUILD
		);
		await done;
		expect(steps[0]).toBe('deferred');
		expect(steps).toContain('closeThread');
		expect(steps.at(-1)).toBe('edit Conversation closed.');
	});

	test('Link and End are acknowledged before anything is sent', async () => {
		await dm(ALICE, 'hello');
		const linking = press(`conversations:link:${ALICE}`, OWNER, OWNER_DM, null);
		await linking.done;
		expect(linking.steps[0]).toBe('deferred');
		expect(linking.steps.at(-1)).toMatch(/^edit Linked with Alice/);
		const { id } = conversations.store.openFor(ALICE)!;
		const ending = press(`conversations:end:${id}`, OWNER, OWNER_DM, null);
		await ending.done;
		expect(ending.steps[0]).toBe('deferred');
		expect(ending.steps.at(-1)).toBe('edit Ended.');
	});

	test('a failed message is retried by the sweep', async () => {
		const startsAt = NOW + 5 * 3600;
		const item = board.listItem(
			{
				guildId: GUILD,
				startsAt,
				endsAt: startsAt + SESSION_SECONDS,
				rankMin: 'Diamond I',
				rankMax: 'Diamond I'
			},
			clock
		)!;
		await accept(ALICE, item.number);
		const thread = fake.state.threads.get(conversations.store.openFor(ALICE)!.threadId!)!;
		const working = fake.discord.executeWebhook;
		fake.discord.executeWebhook = async () => {
			throw new Error('timed out');
		};
		await dm(ALICE, 'still there?');
		fake.discord.executeWebhook = working;
		await conversations.sweep(clock);
		expect(thread.posts.at(-1)!.content).toBe('still there?');
	});
});

describe('notices', () => {
	test('the owner gets "New message from <name> (<id>): <text>" with a Link button', async () => {
		await dm(ALICE, 'can I join your team?');
		const [notice] = toOwner();
		expect(notice.message.content).toBe(`New message from Alice (${ALICE}): can I join your team?`);
		expect(notice.message.buttons).toEqual([
			{ customId: `conversations:link:${ALICE}`, label: 'Link conversation', style: 'primary' }
		]);
	});

	test('one person at a time; more from them follows the notice', async () => {
		await dm(ALICE, 'hello');
		await dm(BOB, 'hi there');
		await dm(ALICE, 'are you there');
		expect(toOwner().map((s) => s.message.content)).toEqual([
			`New message from Alice (${ALICE}): hello`,
			`More from Alice (${ALICE}): are you there`
		]);
	});

	test('only the owner can link', async () => {
		await dm(ALICE, 'hello');
		expect(await conversations.owner.press('link', ALICE, BOB)).toBe('Only the owner can do that.');
		expect(conversations.store.openFor(ALICE)).toBeUndefined();
	});

	test('someone matched to a team meanwhile is taken off, and the next is told', async () => {
		await dm(ALICE, 'hello');
		await dm(BOB, 'hi there');
		const item = board.listItem(
			{
				guildId: GUILD,
				startsAt: NOW + 5 * 3600,
				endsAt: NOW + 5 * 3600 + SESSION_SECONDS,
				rankMin: 'Diamond I',
				rankMax: 'Grandmaster III'
			},
			clock
		)!;
		await accept(ALICE, item.number);
		expect(conversations.store.openFor(ALICE)).toMatchObject({ kind: 'forum' });
		expect(fake.state.edits.at(-1)).toMatchObject({ channelId: OWNER_DM, message: { buttons: [] } });
		expect(toOwner().at(-1)!.message.content).toBe(`New message from Bob (${BOB}): hi there`);
	});
});

describe('a linked conversation', () => {
	test('tells the person, once, that the owner is linked', async () => {
		await dm(ALICE, 'hello');
		await link(ALICE);
		await link(ALICE);
		expect(sent()).toEqual([ASKED_OWNER, LINKED]);
		const told = outbox('dm_send').at(-1)!;
		expect(told.payload.user_id).toBe(ALICE);
		// It is part of the conversation, and not passed back to the owner as theirs.
		const { id } = conversations.store.openFor(ALICE)!;
		expect(conversations.store.messages(id).at(-1)!.content).toBe(LINKED);
		expect(toOwner().map((s) => s.message.content)).not.toContain(LINKED);
	});

	test('relays both ways with ticks; ; notes stay', async () => {
		const first = await dm(ALICE, 'hello');
		expect(await link(ALICE)).toContain('Linked with Alice');
		const conversation = conversations.store.openFor(ALICE)!;
		expect(conversation.kind).toBe('owner');
		const theirs = conversations.store
			.messages(conversation.id)
			.filter((m) => m.direction === 'in');
		expect(theirs.map((m) => m.dmMessageId)).toEqual([first]);

		const second = await dm(ALICE, 'so?');
		expect(toOwner().at(-1)!.message.content).toBe('**Alice:** so?');
		expect(outbox('react').at(-1)!.payload).toEqual({
			channel_id: `dmch-${ALICE}`,
			message_id: second,
			emoji: '✅'
		});

		const owner = (id: string, content: string) =>
			conversations.owner.onOwnerMessage({ id, channelId: OWNER_DM, authorId: OWNER, content, attachments: [] });
		await owner('o1', 'hi, what do you need?');
		await owner('o2', '; looks like a recruit');
		const sends = outbox('dm_send').slice(-1);
		expect(sent()).toEqual([ASKED_OWNER, LINKED, 'hi, what do you need?']);
		expect(sends[0].payload.user_id).toBe(ALICE);
		db.prepare(`UPDATE sidecar_outbox SET status = 'done', updated_at = ? WHERE id = ?`).run(clock, sends[0].id);
		await conversations.settle();
		expect(fake.state.reactions).toContain(`${OWNER_DM}/o1 ✅`);
	});

	test('someone else’s DM to the bot is ignored', async () => {
		await dm(ALICE, 'hello');
		await link(ALICE);
		await conversations.owner.onOwnerMessage({
			id: 'x',
			channelId: 'dmchannel-other',
			authorId: BOB,
			content: 'relay me',
			attachments: []
		});
		expect(sent()).toEqual([ASKED_OWNER, LINKED]);
	});

	test('End brings the next waiting person, with everything they sent', async () => {
		await dm(ALICE, 'hello');
		await dm(BOB, 'first');
		await dm(BOB, 'second');
		await link(ALICE);
		const conversation = conversations.store.openFor(ALICE)!;
		expect(await conversations.owner.press('end', String(conversation.id), OWNER)).toBe('Ended.');
		expect(conversations.store.byId(conversation.id)!.status).toBe('closed');
		expect(toOwner().at(-1)!.message.content).toBe(`New message from Bob (${BOB}): first\nsecond`);
		// Only the person whose link ended is told the AI is back.
		expect(sent()).toEqual([
			ASKED_OWNER,
			ASKED_OWNER,
			LINKED,
			'Owner conversation ended. Messages are handled by AI again.'
		]);
		expect(outbox('dm_send').at(-1)!.payload.user_id).toBe(ALICE);
		await dm(ALICE, 'hello again');
		expect(conversations.store.openFor(ALICE)).toBeUndefined();
	});
});
