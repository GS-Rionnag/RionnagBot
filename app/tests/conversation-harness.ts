/** A conversations setup over a temporary database, fake Discord and fake scrim actions. */
import { vi } from 'vitest';
import { SESSION_SECONDS } from '../src/lib/scrims.ts';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { createBoard, type BoardItem } from '../src/lib/server/features/adverts/board.ts';
import type { Responder } from '../src/lib/server/features/conversations/ai.ts';
import {
	createCore,
	type OwnerSide,
	type Sides
} from '../src/lib/server/features/conversations/core.ts';
import { createDelivery } from '../src/lib/server/features/conversations/delivery.ts';
import { createForumRelay } from '../src/lib/server/features/conversations/forum.ts';
import { createIntake } from '../src/lib/server/features/conversations/intake.ts';
import { createDmLimits } from '../src/lib/server/features/conversations/limits.ts';
import { createConversationStore } from '../src/lib/server/features/conversations/store.ts';
import type { BookingResult } from '../src/lib/server/features/scrims/booking.ts';
import { createTeamStore } from '../src/lib/server/features/teams/store.ts';
import { silentLogger } from './helpers.ts';
import { fakeRelayDiscord } from './relay-fake.ts';
import { addTeam, GUILD, NOW } from './scrim-fixtures.ts';

export const PERSON = '300000000000000001';
export const MANAGER_ID = '100000000000000099';
export const HOUR = 3600;
export const EXPIRY = 86_400;

export function fakeOwnerSide(): OwnerSide & { calls: string[] } {
	const calls: string[] = [];
	return {
		calls,
		fallback: vi.fn(
			async (_p: unknown, batch: readonly { content: string }[]) =>
				void calls.push(`fallback ${batch.map((m) => m.content).join(' / ')}`)
		),
		waiting: vi.fn(() => false),
		relay: vi.fn(async (_c, m) => void calls.push(`relay ${m.content}`)),
		closed: vi.fn(async () => {}),
		forget: vi.fn(async () => {}),
		tell: vi.fn(async (text: string) => void calls.push(`tell ${text}`))
	};
}

/** Gives a team its forum and webhook, as setup would. */
export function addForumTeam(db: Db, fake: ReturnType<typeof fakeRelayDiscord>, guildId = GUILD) {
	addTeam(db, guildId);
	const forumId = `forum-${guildId}`;
	fake.state.forums.add(forumId);
	const hook = `hook-${guildId}`;
	fake.state.webhooks.set(hook, forumId);
	db.prepare(
		`UPDATE teams SET forum_channel_id = ?, webhook_id = ?, webhook_token = 'tok',
			log_channel_id = ?, manager_role_id = ? WHERE guild_id = ?`
	).run(forumId, hook, `log-${guildId}`, `manager-${guildId}`, guildId);
	db.prepare(
		`INSERT OR IGNORE INTO members(discord_id, username, display_name, created_at, updated_at)
		VALUES (?, 'manager', 'Manager', ?, ?)`
	).run(MANAGER_ID, NOW, NOW);
	db.prepare(
		`INSERT OR IGNORE INTO team_members(guild_id, discord_id, tier, joined_at)
		VALUES (?, ?, 'manager', ?)`
	).run(guildId, MANAGER_ID, NOW);
	return forumId;
}

export function conversationHarness(
	options: { owner?: OwnerSide; responder?: Responder | null } = {}
) {
	const db = openDatabase(':memory:');
	const fake = fakeRelayDiscord();
	const clock = { now: NOW };
	const now = () => clock.now;
	const teams = createTeamStore(db, now);
	const board = createBoard(db);
	const store = createConversationStore(db);
	const limits = createDmLimits(db);
	const owner = options.owner ?? fakeOwnerSide();
	const sides: Partial<Sides> = { owner };
	const scrims = {
		confirmScrim: vi.fn(
			(): BookingResult => 'ok'
		),
		cancelScrim: vi.fn((): 'ok' | 'not_booked' => 'ok'),
		endOutreach: vi.fn(() => true)
	};
	const core = createCore({
		db,
		store,
		sides,
		listed: (at) => board.listed(at),
		endOutreach: scrims.endOutreach,
		wakeSidecar: () => {},
		expirySeconds: EXPIRY,
		log: silentLogger
	});
	const forum = createForumRelay({
		db,
		store,
		core,
		discord: fake.discord,
		scrims,
		teamLog: teams.log,
		assistant: {
			name: 'Assistant',
			avatarUrl: 'https://cdn.discordapp.com/assistant.png'
		},
		timeZone: 'America/New_York',
		expirySeconds: EXPIRY,
		wakeSidecar: () => {},
		log: silentLogger,
		now
	});
	sides.forum = forum;
	const delivery = createDelivery({
		store,
		discord: fake.discord,
		log: silentLogger
	});
	const intake = createIntake({
		db,
		store,
		core,
		sides,
		limits,
		responder: options.responder ?? null,
		listed: (at) => board.listed(at),
		timeZone: 'America/New_York',
		expirySeconds: EXPIRY,
		debounce: { firstSeconds: 0, seconds: 0, maxSeconds: 0 },
		log: silentLogger,
		now
	});

	let dmCount = 0;
	return {
		db,
		fake,
		clock,
		board,
		store,
		core,
		forum,
		owner,
		delivery,
		intake,
		scrims,
		teams,
		list(guildId: string, hours: number): BoardItem {
			const startsAt = NOW + hours * HOUR;
			return board.listItem(
				{
					guildId,
					startsAt,
					endsAt: startsAt + SESSION_SECONDS,
					rankMin: 'Diamond I',
					rankMax: 'Grandmaster III'
				},
				clock.now
			)!;
		},
		/** A DM from the person, as the sidecar stores it. Returns its message ID. */
		dm(
			content: string,
			options: {
				personId?: string;
				attachments?: object[];
				name?: string;
			} = {}
		) {
			const id = `dm${String(++dmCount).padStart(6, '0')}`;
			const personId = options.personId ?? PERSON;
			db.prepare(
				`INSERT INTO dm_inbox(message_id, channel_id, author_id, author_name, author_avatar_url,
					content, attachments, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
			).run(
				id,
				`dmch-${personId}`,
				personId,
				options.name ?? 'Opponent',
				'https://cdn.discordapp.com/avatars/opponent.png',
				content,
				JSON.stringify(options.attachments ?? []),
				clock.now
			);
			return id;
		},
		outbox(kind?: string) {
			return (
				db
					.prepare(
						`SELECT id, kind, payload, status FROM sidecar_outbox
						WHERE ? IS NULL OR kind = ? ORDER BY id`
					)
					.all(kind ?? null, kind ?? null) as {
					id: number;
					kind: string;
					payload: string;
					status: string;
				}[]
			).map((row) => ({ ...row, payload: JSON.parse(row.payload) }));
		},
		/** The sidecar finishing a queued row. */
		finish(id: number, outcome: 'done' | 'failed', error: string | null = null) {
			db.prepare(
				`UPDATE sidecar_outbox SET status = ?, error = ?, result = ?, updated_at = ? WHERE id = ?`
			).run(
				outcome,
				error,
				outcome === 'done' ? '{"channel_id":"c","message_id":"m"}' : null,
				clock.now,
				id
			);
		},
		teamLog(guildId = GUILD) {
			return db
				.prepare('SELECT text FROM team_log WHERE guild_id = ? ORDER BY id')
				.pluck()
				.all(guildId) as string[];
		}
	};
}

export type ConversationHarness = ReturnType<typeof conversationHarness>;
