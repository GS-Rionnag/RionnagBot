/** Conversations, their messages and the queue of items a person asked about meanwhile. */
import type { Db } from '../../db/index.ts';

export interface Attachment {
	url: string;
	filename: string;
	size?: number;
	content_type?: string | null;
}

export type ConversationKind = 'forum' | 'owner';
export type ConversationStatus = 'open' | 'closed' | 'expired';

export interface Conversation {
	id: number;
	personId: string;
	kind: ConversationKind;
	guildId: string | null;
	itemNumber: number | null;
	startsAt: number | null;
	threadId: string | null;
	status: ConversationStatus;
	openedAt: number;
	lastActivityAt: number;
	personName: string | null;
	personAvatarUrl: string | null;
	starterMessageId: string | null;
}

export interface StoredMessage {
	id: number;
	personId: string;
	conversationId: number | null;
	direction: 'in' | 'out';
	dmMessageId: string | null;
	dmChannelId: string | null;
	relayMessageId: string | null;
	relayChannelId: string | null;
	content: string;
	attachments: Attachment[];
	createdAt: number;
	status: 'pending' | 'delivered' | 'failed';
	outboxId: number | null;
}

const CONVERSATION = `id, person_id AS personId, kind, guild_id AS guildId,
	item_number AS itemNumber, starts_at AS startsAt, thread_id AS threadId, status,
	opened_at AS openedAt, last_activity_at AS lastActivityAt, person_name AS personName,
	person_avatar_url AS personAvatarUrl, starter_message_id AS starterMessageId`;

const messageColumns = (t = '') =>
	`${t}id, ${t}person_id AS personId, ${t}conversation_id AS conversationId, ${t}direction,
	${t}dm_message_id AS dmMessageId, ${t}dm_channel_id AS dmChannelId,
	${t}relay_message_id AS relayMessageId, ${t}relay_channel_id AS relayChannelId, ${t}content,
	${t}attachments, ${t}created_at AS createdAt, ${t}status, ${t}outbox_id AS outboxId`;
const MESSAGE = messageColumns();

type MessageRow = Omit<StoredMessage, 'attachments'> & { attachments: string };
const toMessage = (row: MessageRow): StoredMessage => ({
	...row,
	attachments: JSON.parse(row.attachments)
});

export interface NewMessage {
	personId: string;
	conversationId: number | null;
	direction: 'in' | 'out';
	content: string;
	attachments?: Attachment[];
	dmMessageId?: string | null;
	dmChannelId?: string | null;
	relayMessageId?: string | null;
	relayChannelId?: string | null;
	outboxId?: number | null;
	status?: StoredMessage['status'];
	createdAt: number;
}

export function createConversationStore(db: Db) {
	const one = (where: string, ...args: unknown[]) =>
		db.prepare(`SELECT ${CONVERSATION} FROM conversations WHERE ${where}`).get(...args) as
			| Conversation
			| undefined;

	const message = (id: number) => {
		const row = db.prepare(`SELECT ${MESSAGE} FROM conversation_messages WHERE id = ?`).get(id);
		return row ? toMessage(row as MessageRow) : undefined;
	};

	return {
		byId: (id: number) => one('id = ?', id),
		openFor: (personId: string) => one("person_id = ? AND status = 'open'", personId),
		byThread: (threadId: string) => one("thread_id = ? AND status = 'open'", threadId),

		openList(kind?: ConversationKind): Conversation[] {
			return db
				.prepare(
					`SELECT ${CONVERSATION} FROM conversations
					WHERE status = 'open' AND (? IS NULL OR kind = ?) ORDER BY id`
				)
				.all(kind ?? null, kind ?? null) as Conversation[];
		},

		/**
		 * Opens a conversation and takes into it what the person sent, and was sent, since
		 * `since` that is in no conversation yet.
		 */
		open(
			conversation: Pick<Conversation, 'personId' | 'kind'> &
				Partial<Pick<Conversation, 'guildId' | 'itemNumber' | 'startsAt' | 'personName' | 'personAvatarUrl'>>,
			now: number,
			since: number
		): Conversation {
			const added = db
				.prepare(
					`INSERT INTO conversations(person_id, kind, guild_id, item_number, starts_at, status,
						opened_at, last_activity_at, person_name, person_avatar_url)
					VALUES (?, ?, ?, ?, ?, 'open', ?, ?, ?, ?)`
				)
				.run(
					conversation.personId,
					conversation.kind,
					conversation.guildId ?? null,
					conversation.itemNumber ?? null,
					conversation.startsAt ?? null,
					now,
					now,
					conversation.personName ?? null,
					conversation.personAvatarUrl ?? null
				);
			const id = Number(added.lastInsertRowid);
			// The conversation replaces whatever the intake was doing with them.
			db.prepare('DELETE FROM intake_sessions WHERE person_id = ?').run(conversation.personId);
			db.prepare(
				`UPDATE conversation_messages SET conversation_id = ?
				WHERE person_id = ? AND conversation_id IS NULL AND created_at >= ?`
			).run(id, conversation.personId, since);
			return one('id = ?', id)!;
		},

		setThread(id: number, threadId: string, starterMessageId: string | null): void {
			db.prepare(
				'UPDATE conversations SET thread_id = ?, starter_message_id = ? WHERE id = ?'
			).run(threadId, starterMessageId, id);
		},

		touch(id: number, now: number): void {
			db.prepare(
				'UPDATE conversations SET last_activity_at = max(last_activity_at, ?) WHERE id = ?'
			).run(now, id);
		},

		/** False when it was not open. */
		close(id: number, status: 'closed' | 'expired', now: number): boolean {
			return (
				db
					.prepare(
						`UPDATE conversations SET status = ?, closed_at = ? WHERE id = ? AND status = 'open'`
					)
					.run(status, now, id).changes > 0
			);
		},

		addMessage(m: NewMessage): StoredMessage {
			const added = db
				.prepare(
					`INSERT INTO conversation_messages(person_id, conversation_id, direction,
						dm_message_id, dm_channel_id, relay_message_id, relay_channel_id, content,
						attachments, created_at, status, outbox_id)
					VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
				)
				.run(
					m.personId,
					m.conversationId,
					m.direction,
					m.dmMessageId ?? null,
					m.dmChannelId ?? null,
					m.relayMessageId ?? null,
					m.relayChannelId ?? null,
					m.content,
					JSON.stringify(m.attachments ?? []),
					m.createdAt,
					m.status ?? 'pending',
					m.outboxId ?? null
				);
			return message(Number(added.lastInsertRowid))!;
		},

		message,

		setMessage(
			id: number,
			changes: Partial<Pick<StoredMessage, 'status' | 'relayMessageId' | 'relayChannelId' | 'outboxId'>>
		): void {
			const current = message(id);
			if (!current) return;
			const next = { ...current, ...changes };
			db.prepare(
				`UPDATE conversation_messages SET status = ?, relay_message_id = ?, relay_channel_id = ?,
					outbox_id = ? WHERE id = ?`
			).run(next.status, next.relayMessageId, next.relayChannelId, next.outboxId, id);
		},

		messages(conversationId: number): StoredMessage[] {
			return (
				db
					.prepare(
						`SELECT ${MESSAGE} FROM conversation_messages WHERE conversation_id = ?
						ORDER BY created_at, id`
					)
					.all(conversationId) as MessageRow[]
			).map(toMessage);
		},

		/** What the person sent since `since` that is in no conversation, oldest first. */
		unrouted(personId: string, since: number, direction?: 'in' | 'out'): StoredMessage[] {
			return (
				db
					.prepare(
						`SELECT ${MESSAGE} FROM conversation_messages
						WHERE person_id = ? AND conversation_id IS NULL AND created_at >= ?
							AND (? IS NULL OR direction = ?)
						ORDER BY created_at, id`
					)
					.all(personId, since, direction ?? null, direction ?? null) as MessageRow[]
			).map(toMessage);
		},

		/** What was said, either way, outside any conversation, from that message on, in order. */
		since(personId: string, firstMessageId: number): StoredMessage[] {
			return (
				db
					.prepare(
						`SELECT ${MESSAGE} FROM conversation_messages
						WHERE person_id = ? AND conversation_id IS NULL AND id >= ?
						ORDER BY id`
					)
					.all(personId, firstMessageId) as MessageRow[]
			).map(toMessage);
		},

		/** Messages whose send has finished but whose outcome is not yet applied. */
		settledSends(): (StoredMessage & { outcome: 'done' | 'failed'; error: string | null })[] {
			return (
				db
					.prepare(
						`SELECT ${messageColumns('m.')},
							x.status AS outcome, x.error
						FROM conversation_messages m JOIN sidecar_outbox x ON x.id = m.outbox_id
						WHERE m.status = 'pending' AND m.outbox_id IS NOT NULL
							AND x.status IN ('done', 'failed')
						ORDER BY m.id`
					)
					.all() as (MessageRow & { outcome: 'done' | 'failed'; error: string | null })[]
			).map((row) => ({ ...toMessage(row), outcome: row.outcome, error: row.error }));
		},

		queueItem(personId: string, itemNumber: number, now: number): boolean {
			return (
				db
					.prepare(
						`INSERT OR IGNORE INTO conversation_queue(person_id, item_number, created_at)
						VALUES (?, ?, ?)`
					)
					.run(personId, itemNumber, now).changes > 0
			);
		},

		queued(personId: string): number[] {
			return db
				.prepare(
					`SELECT item_number FROM conversation_queue WHERE person_id = ?
					ORDER BY created_at, item_number`
				)
				.pluck()
				.all(personId) as number[];
		},

		/**
		 * Whether the number still stands for the item that was queued: it has been listed since
		 * before then. A number freed meanwhile is later given to another time, maybe another team's.
		 */
		stillListed(personId: string, itemNumber: number): boolean {
			return Boolean(
				db
					.prepare(
						`SELECT 1 FROM conversation_queue q JOIN advert_items i ON i.number = q.item_number
						WHERE q.person_id = ? AND q.item_number = ? AND i.status = 'listed'
							AND i.listed_at <= q.created_at`
					)
					.get(personId, itemNumber)
			);
		},

		unqueue(personId: string, itemNumber: number): void {
			db.prepare('DELETE FROM conversation_queue WHERE person_id = ? AND item_number = ?').run(
				personId,
				itemNumber
			);
		},

		/** Accepts the person's DMs, even after they leave the post server, until `until`. */
		allow(personId: string, until: number): void {
			db.prepare(
				`INSERT INTO dm_allow(user_id, until) VALUES (?, ?)
				ON CONFLICT(user_id) DO UPDATE SET until = max(until, excluded.until)`
			).run(personId, until);
		}
	};
}

export type ConversationStore = ReturnType<typeof createConversationStore>;
