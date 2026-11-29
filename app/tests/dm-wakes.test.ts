/** The inbox as it runs: woken by the link, and stopped when the app shuts down. */
import { afterEach, describe, expect, test, vi } from 'vitest';
import { SESSION_SECONDS } from '../src/lib/scrims.ts';
import { openDatabase } from '../src/lib/server/db/index.ts';
import { createBoard } from '../src/lib/server/features/adverts/board.ts';
import type {
	Classification,
	Classifier
} from '../src/lib/server/features/conversations/ai.ts';
import { createConversations } from '../src/lib/server/features/conversations/index.ts';
import { DEFAULT_DM_LIMITS } from '../src/lib/server/features/conversations/limits.ts';
import { createLink } from '../src/lib/server/link/index.ts';
import { createTeamStore } from '../src/lib/server/features/teams/store.ts';
import { silentLogger } from './helpers.ts';
import { fakeRelayDiscord } from './relay-fake.ts';
import { GUILD, NOW } from './scrim-fixtures.ts';
import { addForumTeam } from './conversation-harness.ts';

const SLOW = '300000000000000001';
const QUICK = '300000000000000002';

const closers: (() => unknown)[] = [];
afterEach(async () => {
	for (const close of closers.splice(0).reverse()) await close();
});

function running() {
	const db = openDatabase(':memory:');
	closers.push(() => db.close());
	const fake = fakeRelayDiscord();
	addForumTeam(db, fake);
	const board = createBoard(db);
	const item = board.listItem(
		{
			guildId: GUILD,
			startsAt: NOW + 5 * 3600,
			endsAt: NOW + 5 * 3600 + SESSION_SECONDS,
			rankMin: 'Diamond I',
			rankMax: 'Grandmaster III'
		},
		NOW
	)!;
	let answer!: (value: Classification) => void;
	const classifier = {
		classify: vi.fn(() => new Promise<Classification>((resolve) => (answer = resolve))),
		close: vi.fn(async () => answer?.({ kind: 'unclear', item: null }))
	} satisfies Classifier;
	const conversations = createConversations({
		db,
		scrims: {
			board,
			confirmScrim: vi.fn(() => 'ok' as const),
			cancelScrim: vi.fn(() => 'ok' as const),
			endOutreach: vi.fn()
		},
		teamLog: createTeamStore(db, () => NOW).log,
		discord: fake.discord,
		dms: { timeZone: 'America/New_York', limits: DEFAULT_DM_LIMITS, debounce: { firstSeconds: 0, seconds: 0, maxSeconds: 0 } },
		classifier,
		ownerId: null,
		expirySeconds: 86_400,
		assistant: { name: 'Assistant', avatarUrl: null },
		wakeSidecar: () => {},
		log: silentLogger,
		now: () => NOW
	});
	const link = createLink({
		db,
		secret: undefined,
		sidecarPort: 1,
		log: silentLogger,
		sweepMs: 5
	});
	closers.push(() => link.stop());
	let count = 0;
	const dm = (personId: string, content: string) =>
		db
			.prepare(
				`INSERT INTO dm_inbox(message_id, channel_id, author_id, author_name, author_avatar_url,
					content, attachments, created_at) VALUES (?, ?, ?, 'Opponent', NULL, ?, '[]', ?)`
			)
			.run(`dm-${++count}`, `dmch-${personId}`, personId, content, NOW);
	return { db, conversations, link, classifier, dm, item };
}

describe('the running inbox', () => {
	test('a later wake answers others while one person is being classified', async () => {
		const { db, conversations, link, classifier, dm, item } = running();
		const stop = conversations.start(link);
		await link.start(0);
		dm(SLOW, 'any scrim?');
		await vi.waitFor(() => expect(classifier.classify).toHaveBeenCalled());
		dm(QUICK, `#${item.number}`);
		await vi.waitFor(() => expect(conversations.store.openFor(QUICK)).toBeDefined());
		expect(conversations.store.openFor(SLOW)).toBeUndefined();

		await stop();
		expect(classifier.close).toHaveBeenCalledTimes(1);
		const left = db
			.prepare('SELECT author_id FROM dm_inbox WHERE processed_at IS NULL')
			.pluck()
			.all();
		expect(left).toEqual([SLOW]);
	});
});
