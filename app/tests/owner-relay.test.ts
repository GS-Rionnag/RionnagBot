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
		classifier: null,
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

const toOwner = () => fake.state.sent.filter((s) => s.channelId === OWNER_DM);
const outbox = (kind: string) =>
	(
		db
			.prepare('SELECT id, payload FROM sidecar_outbox WHERE kind = ? ORDER BY id')
			.all(kind) as { id: number; payload: string }[]
	).map((r) => ({ id: r.id, payload: JSON.parse(r.payload) }));

async function link(personId: string) {
	return conversations.owner.press('link', personId, OWNER);
}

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
		await dm(ALICE, `#${item.number}`);
		expect(conversations.store.openFor(ALICE)).toMatchObject({ kind: 'forum' });
		expect(fake.state.edits.at(-1)).toMatchObject({ channelId: OWNER_DM, message: { buttons: [] } });
		expect(toOwner().at(-1)!.message.content).toBe(`New message from Bob (${BOB}): hi there`);
	});
});

describe('a linked conversation', () => {
	test('relays both ways with ticks; // notes stay', async () => {
		const first = await dm(ALICE, 'hello');
		expect(await link(ALICE)).toContain('Linked with Alice');
		const conversation = conversations.store.openFor(ALICE)!;
		expect(conversation.kind).toBe('owner');
		expect(conversations.store.messages(conversation.id).map((m) => m.dmMessageId)).toEqual([first]);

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
		await owner('o2', '// looks like a recruit');
		const sends = outbox('dm_send');
		expect(sends.map((s) => s.payload.content)).toEqual(['hi, what do you need?']);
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
		expect(outbox('dm_send')).toEqual([]);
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
		// Alice was not told, and her next DM starts afresh.
		expect(outbox('dm_send')).toEqual([]);
		await dm(ALICE, 'hello again');
		expect(conversations.store.openFor(ALICE)).toBeUndefined();
	});
});
