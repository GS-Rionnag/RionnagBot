/**
 * DMs from someone without a conversation wait until the person pauses, and are then handled
 * together: 5 seconds before the intake has a session with them, 2 seconds after, and never more
 * than 20 seconds from the first.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { createBoard } from '../src/lib/server/features/adverts/board.ts';
import { createCore, type Sides } from '../src/lib/server/features/conversations/core.ts';
import { createIntake } from '../src/lib/server/features/conversations/intake.ts';
import { createDmLimits } from '../src/lib/server/features/conversations/limits.ts';
import { createIntakeSessions } from '../src/lib/server/features/conversations/session.ts';
import { createConversationStore } from '../src/lib/server/features/conversations/store.ts';
import { silentLogger } from './helpers.ts';
import { NOW } from './scrim-fixtures.ts';

const PERSON = '300000000000000001';
const OTHER = '300000000000000002';
const DAY = 86_400;
const DEBOUNCE = { firstSeconds: 5, seconds: 2, maxSeconds: 20 };

let db: Db;
let clock: number;
/** What the owner was handed, a list of message texts for each time. */
let handled: string[][];
let relayed: string[];
let timers: { run: () => void; ms: number; cancelled: boolean }[];
let hold: Promise<void> | null;

beforeEach(() => {
	db = openDatabase(':memory:');
	clock = NOW;
	handled = [];
	relayed = [];
	timers = [];
	hold = null;
});
afterEach(() => db.close());

/** With no scrim listed, every batch goes to the owner, which shows how they were grouped. */
function build(
	options: { debounce?: typeof DEBOUNCE; later?: 'real'; now?: () => number } = {}
) {
	const store = createConversationStore(db);
	const sides: Sides = {
		forum: { start: async () => true, relay: async () => {}, closed: async () => {} },
		owner: {
			fallback: async (_person, messages) => {
				handled.push(messages.map((m) => m.content));
				await hold;
			},
			waiting: () => false,
			relay: async (_c, m) => void relayed.push(m.content),
			closed: async () => {},
			forget: async () => {},
			tell: async () => {}
		}
	};
	const board = createBoard(db);
	const core = createCore({
		db,
		store,
		sides,
		listed: (at) => board.listed(at),
		endOutreach: () => {},
		wakeSidecar: () => {},
		expirySeconds: DAY,
		log: silentLogger
	});
	const intake = createIntake({
		db,
		store,
		core,
		sides,
		limits: createDmLimits(db),
		responder: null,
		listed: (at) => board.listed(at),
		timeZone: 'America/New_York',
		expirySeconds: DAY,
		debounce: options.debounce ?? DEBOUNCE,
		later:
			options.later === 'real'
				? undefined
				: (run, ms) => {
						const timer = { run, ms, cancelled: false };
						timers.push(timer);
						return () => void (timer.cancelled = true);
					},
		log: silentLogger,
		now: options.now ?? (() => clock)
	});
	return { intake, store };
}

let count = 0;
/** A DM sent `seconds` after the start, seen by the app at that moment. */
function dm(content: string, seconds: number, personId = PERSON) {
	clock = NOW + seconds;
	db.prepare(
		`INSERT INTO dm_inbox(message_id, channel_id, author_id, author_name, content, attachments,
			created_at) VALUES (?, ?, ?, 'Opponent', ?, '[]', ?)`
	).run(`dm-${String(++count).padStart(6, '0')}`, `dmch-${personId}`, personId, content, clock);
}

/** A look at the inbox `seconds` after the start: how many DMs it handled. */
function look(intake: ReturnType<typeof build>['intake'], seconds: number) {
	clock = NOW + seconds;
	return intake.processInbox();
}

const inSession = (at = NOW) => createIntakeSessions(db, DAY).ai(PERSON, 1, at);
const settle = () => new Promise((done) => setTimeout(done, 10));

describe('before the intake has a session with someone', () => {
	test('their DM waits until they have been quiet for 5 seconds', async () => {
		const { intake } = build();
		dm('hi', 0);
		expect(await look(intake, 0)).toBe(0);
		expect(await look(intake, 4)).toBe(0);
		expect(await look(intake, 5)).toBe(1);
		expect(handled).toEqual([['hi']]);
	});

	test('each new DM starts the wait again, and all are handled together in order', async () => {
		const { intake } = build();
		dm('one', 0);
		dm('two', 3);
		expect(await look(intake, 7)).toBe(0);
		dm('three', 7);
		expect(await look(intake, 11)).toBe(0);
		expect(await look(intake, 12)).toBe(3);
		expect(handled).toEqual([['one', 'two', 'three']]);
		expect(await look(intake, 60)).toBe(0);
	});

	test('nothing waits more than 20 seconds from the first DM', async () => {
		const { intake } = build();
		for (const at of [0, 4, 8, 12, 16, 19]) dm(`at ${at}`, at);
		expect(await look(intake, 19)).toBe(0);
		expect(await look(intake, 20)).toBe(6);
		expect(handled).toHaveLength(1);
		expect(handled[0]).toHaveLength(6);
	});

	test('a session idle for a day counts as none', async () => {
		inSession(NOW - DAY);
		const { intake } = build();
		dm('back again', 0);
		expect(await look(intake, 4)).toBe(0);
		expect(await look(intake, 5)).toBe(1);
	});
});

describe('once the intake has a session with someone', () => {
	test('2 seconds of quiet are enough', async () => {
		inSession();
		const { intake } = build();
		dm('yes', 0);
		expect(await look(intake, 1)).toBe(0);
		expect(await look(intake, 2)).toBe(1);
	});

	test('each new DM resets the 2 seconds', async () => {
		inSession();
		const { intake } = build();
		dm('one', 0);
		dm('two', 1);
		expect(await look(intake, 2)).toBe(0);
		dm('three', 2);
		expect(await look(intake, 3)).toBe(0);
		expect(await look(intake, 4)).toBe(3);
		expect(handled).toEqual([['one', 'two', 'three']]);
	});

	test('the cap from the first DM still holds', async () => {
		inSession();
		const { intake } = build({ debounce: { ...DEBOUNCE, maxSeconds: 5 } });
		for (const at of [0, 1, 2, 3, 4]) dm(`at ${at}`, at);
		expect(await look(intake, 4)).toBe(0);
		expect(await look(intake, 5)).toBe(5);
	});
});

describe('waiting', () => {
	test('is for each person on their own', async () => {
		const { intake } = build();
		dm('first', 0);
		dm('second', 3, OTHER);
		expect(await look(intake, 5)).toBe(1);
		expect(handled).toEqual([['first']]);
		expect(await look(intake, 8)).toBe(1);
	});

	test('is not done for someone in an open conversation', async () => {
		const { intake, store } = build();
		store.open({ personId: PERSON, kind: 'owner' }, NOW, NOW);
		dm('hello', 0);
		dm('there', 0);
		expect(await look(intake, 0)).toBe(2);
		expect(relayed).toEqual(['hello', 'there']);
	});

	test('survives a restart: DMs still waiting are handled at the next start', async () => {
		const first = build();
		dm('before the restart', 0);
		expect(await look(first.intake, 1)).toBe(0);
		await first.intake.stop();
		expect(await look(build().intake, 3600)).toBe(1);
		expect(handled).toEqual([['before the restart']]);
	});

	test('sets one timer for the soonest batch, which handles it', async () => {
		const { intake } = build();
		dm('first', 0);
		dm('second', 3, OTHER);
		await look(intake, 3);
		const [timer] = timers.filter((t) => !t.cancelled);
		expect(timers.filter((t) => !t.cancelled)).toHaveLength(1);
		expect(timer.ms).toBeGreaterThanOrEqual(2000);
		expect(timer.ms).toBeLessThan(2500);
		clock = NOW + 5;
		timer.run();
		await vi.waitFor(() => expect(handled).toEqual([['first']]));
		// The next one is waited for in turn.
		await vi.waitFor(() => expect(timers.filter((t) => !t.cancelled).length).toBeGreaterThan(0));
		expect(timers.at(-1)!.ms).toBeGreaterThanOrEqual(3000);
	});

	test('needs no further wake to end', async () => {
		vi.useFakeTimers({ now: NOW * 1000 });
		try {
			const { intake } = build({ later: 'real', now: () => Math.floor(Date.now() / 1000) });
			dm('hi', 0);
			await intake.processInbox();
			await vi.advanceTimersByTimeAsync(4000);
			expect(handled).toEqual([]);
			await vi.advanceTimersByTimeAsync(1500);
			expect(handled).toEqual([['hi']]);
		} finally {
			vi.useRealTimers();
		}
	});

	test('ends with the intake', async () => {
		const { intake } = build();
		dm('hi', 0);
		await look(intake, 0);
		await intake.stop();
		expect(timers.every((t) => t.cancelled)).toBe(true);
	});

	test('DMs sent while a batch is being handled form the next batch', async () => {
		let release!: () => void;
		hold = new Promise<void>((done) => (release = done));
		const { intake } = build();
		dm('first', 0);
		clock = NOW + 5;
		const running = intake.processInbox();
		await vi.waitFor(() => expect(handled).toHaveLength(1));
		dm('second', 6);
		dm('third', 7);
		expect(await look(intake, 9)).toBe(0);
		await settle();
		expect(handled).toHaveLength(1);
		clock = NOW + 12;
		hold = null;
		release();
		expect(await running).toBe(3);
		expect(handled).toEqual([['first'], ['second', 'third']]);
	});

	test('a flood within one batch mutes and the rest is dropped', async () => {
		const { intake } = build();
		for (let i = 0; i < 14; i++) dm(`spam ${i}`, 0);
		expect(await look(intake, 5)).toBe(14);
		expect(handled).toHaveLength(1);
		expect(handled[0]).toHaveLength(10);
		const received = "SELECT COUNT(*) FROM conversation_messages WHERE direction = 'in'";
		expect(db.prepare(received).pluck().get()).toBe(10);
	});
});
