/**
 * Keeps the one advert message in the post server matching the board: posts it, edits it when
 * the list changes, deletes it when the list is empty and posts it again once others have talked
 * past it. At most one advert action is queued at a time, and the next is decided only from its
 * outcome, so a failure never leaves two adverts behind.
 */
import type { Db } from '../../db/index.ts';
import {
	cancelQueued, enqueue, isFinished, newNonce, outboxRow, type OutboxKind, type OutboxPayloads,
	type OutboxRow
} from '../../link/outbox.ts';
import { renderAdvert, type Board } from './board.ts';

export interface AdvertSettings {
	/** The sidecar's `ADVERT_CHANNEL_ID`. Without it there is no advert. */
	channelId: string | null;
	/** Messages from others under our post before it is posted again. */
	bumpAfterMessages?: number;
	/** The least time between two posts. */
	minGapSeconds?: number;
	/** The channel's slowmode, when it is longer than the minimum gap. */
	slowmodeSeconds?: number;
	maxChars?: number;
}

interface Post {
	channelId: string;
	messageId: string | null;
	content: string | null;
	postedAt: number | null;
	others: number;
	outboxId: number | null;
}

export function createAdvertSync(options: { db: Db; board: Board; settings: AdvertSettings }) {
	const { db, board } = options;
	const {
		channelId,
		bumpAfterMessages = 5,
		minGapSeconds = 900,
		slowmodeSeconds = 0,
		maxChars
	} = options.settings;
	const gap = Math.max(minGapSeconds, slowmodeSeconds);

	const read = () =>
		db
			.prepare(
				`SELECT channel_id AS channelId, message_id AS messageId, content,
					posted_at AS postedAt, others_since_post AS others, outbox_id AS outboxId
				FROM advert_post WHERE id = 1`
			)
			.get() as Post | undefined;

	function save(post: Post): void {
		db.prepare(
			`INSERT INTO advert_post(id, channel_id, message_id, content, posted_at,
				others_since_post, outbox_id)
			VALUES (1, @channelId, @messageId, @content, @postedAt, @others, @outboxId)
			ON CONFLICT(id) DO UPDATE SET channel_id = excluded.channel_id,
				message_id = excluded.message_id, content = excluded.content,
				posted_at = excluded.posted_at, others_since_post = excluded.others_since_post,
				outbox_id = excluded.outbox_id`
		).run(post);
	}

	/** The row for the configured channel. A changed channel starts over. */
	function current(channel: string, now: number): Post {
		const post = read();
		if (post?.channelId === channel) return post;
		// The sidecar acts only in its configured channel, so nothing can be done in the old one.
		if (post?.outboxId) cancelQueued(db, post.outboxId, now);
		const fresh: Post = {
			channelId: channel,
			messageId: null,
			content: null,
			postedAt: null,
			others: 0,
			outboxId: null
		};
		save(fresh);
		return fresh;
	}

	/**
	 * Applies a finished action. False while a failed one is still too recent to try anything
	 * else.
	 */
	function settle(post: Post, action: OutboxRow, now: number): boolean {
		const content = (action.payload as { content?: string }).content ?? null;
		const messageId = action.result?.message_id;
		if (action.status === 'done' && (action.kind !== 'advert_post' || messageId)) {
			if (action.kind === 'advert_post') {
				Object.assign(post, {
					messageId,
					content,
					postedAt: action.updatedAt,
					// The sidecar counts from before the post existed; start again from now.
					others: 0
				});
			} else if (action.kind === 'advert_edit') post.content = content;
			else Object.assign(post, { messageId: null, content: null });
		} else if (action.error === 'not_found') {
			Object.assign(post, { messageId: null, content: null });
		} else if (action.error !== 'cancelled' && now < action.updatedAt + gap) {
			return false;
		}
		post.outboxId = null;
		save(post);
		return true;
	}

	function queue<K extends OutboxKind>(
		post: Post,
		kind: K,
		payload: OutboxPayloads[K],
		now: number
	): true {
		save({ ...post, outboxId: enqueue(db, kind, payload, now) });
		return true;
	}

	function step(channel: string, now: number): boolean {
		const post = current(channel, now);
		const wanted = renderAdvert(board.listed(now), maxChars);
		if (post.outboxId !== null) {
			const action = outboxRow(db, post.outboxId);
			if (action && !isFinished(action.status)) {
				// A queued text that is out of date is replaced. Cancelling cannot cross the
				// sidecar taking the row; changing it in place could.
				const stale =
					action.status === 'queued' &&
					action.kind !== 'advert_delete' &&
					(action.payload as { content: string }).content !== wanted;
				if (!stale || !cancelQueued(db, action.id, now)) return false;
				post.outboxId = null;
				save(post);
			} else if (action) {
				if (!settle(post, action, now)) return false;
			} else post.outboxId = null;
		}

		const { messageId, postedAt } = post;
		const rested = postedAt === null || now - postedAt >= gap;
		if (messageId) {
			const bump = post.others >= bumpAfterMessages && rested;
			if (!wanted || bump) {
				return queue(post, 'advert_delete', { channel_id: channel, message_id: messageId }, now);
			}
			if (wanted === post.content) return false;
			return queue(
				post,
				'advert_edit',
				{ channel_id: channel, message_id: messageId, content: wanted },
				now
			);
		}
		if (!wanted || !rested) return false;
		return queue(
			post,
			'advert_post',
			{ channel_id: channel, content: wanted, nonce: newNonce() },
			now
		);
	}

	return {
		/** One step. True when an action was queued, so the sidecar should be woken. */
		sync(now: number): boolean {
			if (!channelId) return false;
			return db.transaction(() => step(channelId, now)).immediate();
		}
	};
}

export type AdvertSync = ReturnType<typeof createAdvertSync>;
