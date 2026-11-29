/** 24 hours without a message either way ends a conversation; the person is never told. */
import { afterEach, beforeEach, expect, test } from 'vitest';
import { createExpiry } from '../src/lib/server/features/conversations/expiry.ts';
import { createDmLimits } from '../src/lib/server/features/conversations/limits.ts';
import { createOwnerRelay, type OwnerRelay } from '../src/lib/server/features/conversations/owner.ts';
import {
	addForumTeam,
	conversationHarness,
	EXPIRY,
	PERSON,
	type ConversationHarness
} from './conversation-harness.ts';
import { silentLogger } from './helpers.ts';
import { GUILD } from './scrim-fixtures.ts';

const OWNER = '400000000000000001';
const OTHER = '300000000000000002';
const OWNER_DM = `dmchannel-${OWNER}`;

let h: ConversationHarness;
let owner: OwnerRelay;
let expiry: ReturnType<typeof createExpiry>;

beforeEach(() => {
	// The real owner side, put in place of the harness's fake before anything runs.
	const sides = { real: undefined as OwnerRelay | undefined };
	h = conversationHarness({
		owner: {
			fallback: (p, m) => sides.real!.fallback(p, m),
			waiting: (p) => sides.real!.waiting(p),
			relay: (c, m) => sides.real!.relay(c, m),
			closed: (c, r) => sides.real!.closed(c, r),
			forget: (p) => sides.real!.forget(p),
			tell: (t) => sides.real!.tell(t)
		}
	});
	owner = sides.real = createOwnerRelay({
		db: h.db,
		store: h.store,
		core: h.core,
		discord: h.fake.discord,
		ownerId: OWNER,
		expirySeconds: EXPIRY,
		wakeSidecar: () => {},
		log: silentLogger,
		now: () => h.clock.now
	});
	addForumTeam(h.db, h.fake);
	expiry = createExpiry({
		store: h.store,
		core: h.core,
		owner,
		limits: createDmLimits(h.db),
		expirySeconds: EXPIRY
	});
});
afterEach(() => h.db.close());

const sends = () => h.outbox('dm_send').length;

/** DMs naming a listed item and agreeing to it, each handled in turn. */
async function accept(number: number) {
	for (const text of [`#${number}`, 'yes']) {
		h.dm(text);
		await h.intake.processInbox();
	}
}

test('a quiet forum conversation closes, locks its post, logs "expired" and tells nobody', async () => {
	const item = h.list(GUILD, 30);
	await accept(item.number);
	const conversation = h.store.openFor(PERSON)!;
	const before = sends();

	h.clock.now += EXPIRY - 1;
	expect(await expiry.run(h.clock.now)).toBe(0);
	h.clock.now += 1;
	expect(await expiry.run(h.clock.now)).toBe(1);

	expect(h.store.byId(conversation.id)!.status).toBe('expired');
	expect(h.fake.state.threads.get(conversation.threadId!)!.closed).toBe(true);
	expect(h.teamLog().at(-1)).toBe(`A scrim request conversation for <t:${item.startsAt}:F> expired.`);
	expect(sends()).toBe(before);
});

test('activity on either side keeps it open', async () => {
	const item = h.list(GUILD, 30);
	await accept(item.number);
	const conversation = h.store.openFor(PERSON)!;
	h.clock.now += EXPIRY - 10;
	await h.forum.onThreadMessage({
		id: 'm1',
		channelId: conversation.threadId!,
		guildId: GUILD,
		authorId: '100000000000000099',
		fromHuman: true,
		content: 'still on?',
		attachments: []
	});
	h.clock.now += 20;
	expect(await expiry.run(h.clock.now)).toBe(0);
});

test('a linked owner conversation ends the same way, and the next notice arrives', async () => {
	h.dm('hello');
	h.dm('hi', { personId: OTHER, name: 'Bob' });
	await h.intake.processInbox();
	await owner.press('link', PERSON, OWNER);
	const before = sends();
	h.clock.now += EXPIRY;
	await expiry.run(h.clock.now);
	expect(h.store.openFor(PERSON)).toBeUndefined();
	const toOwner = h.fake.state.sent.filter((s) => s.channelId === OWNER_DM).map((s) => s.message.content);
	expect(toOwner).toContain(`The conversation with Opponent (${PERSON}) ended after 24 hours without messages.`);
	expect(toOwner.at(-1)).toBe(`New message from Bob (${OTHER}): hi`);
	// The person is never told.
	expect(sends()).toBe(before);
});

test('an unlinked notice expires and the next waiting person is told', async () => {
	h.dm('hello');
	await h.intake.processInbox();
	h.clock.now += EXPIRY - 100;
	h.dm('hi', { personId: OTHER, name: 'Bob' });
	await h.intake.processInbox();
	h.clock.now += 100;
	await expiry.run(h.clock.now);
	const toOwner = h.fake.state.sent.filter((s) => s.channelId === OWNER_DM).map((s) => s.message.content);
	expect(toOwner).toContain('That notice expired.');
	expect(toOwner.at(-1)).toBe(`New message from Bob (${OTHER}): hi`);
	expect(await owner.press('link', PERSON, OWNER)).toBe('This notice has expired.');
});
