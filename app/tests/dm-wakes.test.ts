/** The inbox as it runs: woken by the link, and stopped when the app shuts down. */
import { afterEach, describe, expect, test, vi } from 'vitest';
import { SESSION_SECONDS } from '../src/lib/scrims.ts';
import { openDatabase } from '../src/lib/server/db/index.ts';
import { createBoard } from '../src/lib/server/features/adverts/board.ts';
import type { Responder, Turn } from '../src/lib/server/features/conversations/ai.ts';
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
	let answer!: (turn: Turn) => void;
	const responder = {
		answer: vi.fn(() => new Promise<Turn>((resolve) => (answer = resolve))),
		close: vi.fn(async () => answer?.({ action: 'owner' }))
	} satisfies Responder;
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
		responder,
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
	/** Who the assistant has sent a DM. */
	const answeredPeople = () =>
		db
			.prepare("SELECT payload ->> 'user_id' FROM sidecar_outbox WHERE kind = 'dm_send'")
			.pluck()
			.all();
	return { db, conversations, link, responder, dm, item, answeredPeople };
}

describe('the running inbox', () => {
	test('DMs waiting when it starts are handled without a wake', async () => {
		const { conversations, link, dm, item, answeredPeople } = running();
		dm(QUICK, `#${item.number}`);
		const stop = conversations.start(link);
		await vi.waitFor(() => expect(answeredPeople()).toEqual([QUICK]));
		await stop();
	});

	test('a later wake answers others while the AI is thinking about one person', async () => {
		const { db, conversations, link, responder, dm, item, answeredPeople } = running();
		const stop = conversations.start(link);
		await link.start(0);
		dm(SLOW, 'any scrim?');
		await vi.waitFor(() => expect(responder.answer).toHaveBeenCalled());
		dm(QUICK, `#${item.number}`);
		await vi.waitFor(() => expect(answeredPeople()).toEqual([QUICK]));

		await stop();
		expect(responder.close).toHaveBeenCalledTimes(1);
		const left = db
			.prepare('SELECT author_id FROM dm_inbox WHERE processed_at IS NULL')
			.pluck()
			.all();
		expect(left).toEqual([SLOW]);
	});
});
