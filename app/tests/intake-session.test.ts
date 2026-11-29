/** What the intake remembers about someone who is not in a conversation yet. */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { createIntakeSessions } from '../src/lib/server/features/conversations/session.ts';
import { createConversationStore } from '../src/lib/server/features/conversations/store.ts';
import { NOW } from './scrim-fixtures.ts';

const PERSON = '300000000000000001';
const OTHER = '300000000000000002';
const DAY = 86_400;
const item = { number: 3, guildId: '200000000000000001', startsAt: NOW + 7200 };

let db: Db;
beforeEach(() => {
	db = openDatabase(':memory:');
});
afterEach(() => db.close());

const sessions = () => createIntakeSessions(db, DAY);

describe('intake sessions', () => {
	test('remember the item being confirmed, per person, across restarts', () => {
		sessions().confirming(PERSON, item, 11, NOW);
		expect(sessions().get(PERSON, NOW + 5)).toEqual({
			stage: 'confirming',
			item,
			firstMessageId: 11
		});
		expect(sessions().get(OTHER, NOW + 5)).toBeUndefined();
	});

	test('move on to the AI, keeping where the conversation began', () => {
		sessions().confirming(PERSON, item, 11, NOW);
		sessions().ai(PERSON, 11, NOW + 10);
		expect(sessions().get(PERSON, NOW + 10)).toEqual({
			stage: 'ai',
			item: null,
			firstMessageId: 11
		});
	});

	test('end after 24 hours without a message', () => {
		sessions().ai(PERSON, 11, NOW);
		expect(sessions().get(PERSON, NOW + DAY - 1)).toBeDefined();
		expect(sessions().get(PERSON, NOW + DAY)).toBeUndefined();
		// Anything saved since starts the day again.
		sessions().ai(PERSON, 11, NOW + DAY - 1);
		expect(sessions().get(PERSON, NOW + DAY)).toBeDefined();
	});

	test('can be forgotten', () => {
		sessions().ai(PERSON, 11, NOW);
		sessions().ai(OTHER, 12, NOW);
		sessions().reset(PERSON);
		expect(sessions().get(PERSON, NOW)).toBeUndefined();
		expect(sessions().get(OTHER, NOW)).toBeDefined();
	});

	test('end when a conversation opens', () => {
		sessions().ai(PERSON, 11, NOW);
		sessions().confirming(OTHER, item, 12, NOW);
		createConversationStore(db).open({ personId: PERSON, kind: 'owner' }, NOW, NOW - DAY);
		expect(sessions().get(PERSON, NOW)).toBeUndefined();
		expect(sessions().get(OTHER, NOW)).toBeDefined();
	});
});
