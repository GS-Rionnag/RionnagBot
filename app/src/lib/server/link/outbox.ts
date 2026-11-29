/**
 * What the app asks the assistant account to do. A row is the record: the sidecar runs rows in
 * order and writes the outcome back (see sidecar/README.md). The app may change or cancel a row
 * only while it is still queued. Queue inside the transaction that decides, then wake the
 * sidecar once it has committed.
 */
import { randomBytes } from 'node:crypto';
import type { Db } from '../db/index.ts';

export interface OutboxPayloads {
	dm_send: {
		user_id: string;
		content: string;
		nonce: string;
		attachments?: { url: string; filename: string }[];
	};
	react: { channel_id: string; message_id: string; emoji: string };
	advert_post: { channel_id: string; content: string; nonce: string };
	advert_edit: { channel_id: string; message_id: string; content: string };
	advert_delete: { channel_id: string; message_id: string };
}

export type OutboxKind = keyof OutboxPayloads;
export type OutboxStatus = 'queued' | 'sending' | 'done' | 'failed' | 'uncertain';

export interface OutboxRow<K extends OutboxKind = OutboxKind> {
	id: number;
	kind: K;
	payload: OutboxPayloads[K];
	status: OutboxStatus;
	/** `{channel_id, message_id}` for dm_send, `{message_id}` for advert_post, else `{}`. */
	result: { channel_id?: string; message_id?: string } | null;
	/** Why a row failed: the sidecar's codes, or `cancelled` and `expired` from the app. */
	error: string | null;
	createdAt: number;
	updatedAt: number;
}

/** A message or reaction still queued after this long is no longer worth sending. */
export const OUTBOX_EXPIRY_SECONDS = 3600;

const unixNow = () => Math.floor(Date.now() / 1000);

export const isFinished = (status: OutboxStatus) => status === 'done' || status === 'failed';

/** 24 URL-safe characters; the sidecar takes 1 to 25, unique per row. */
export const newNonce = (): string => randomBytes(18).toString('base64url');

export function enqueue<K extends OutboxKind>(
	db: Db,
	kind: K,
	payload: OutboxPayloads[K],
	now = unixNow()
): number {
	const added = db
		.prepare(
			`INSERT INTO sidecar_outbox(kind, payload, created_at, updated_at) VALUES (?, ?, ?, ?)`
		)
		.run(kind, JSON.stringify(payload), now, now);
	return Number(added.lastInsertRowid);
}

export function outboxRow<K extends OutboxKind = OutboxKind>(
	db: Db,
	id: number
): OutboxRow<K> | undefined {
	const row = db
		.prepare(
			`SELECT id, kind, payload, status, result, error, created_at AS createdAt,
				updated_at AS updatedAt FROM sidecar_outbox WHERE id = ?`
		)
		.get(id) as (Omit<OutboxRow<K>, 'payload' | 'result'> & {
		payload: string;
		result: string | null;
	}) | undefined;
	return (
		row && {
			...row,
			payload: JSON.parse(row.payload),
			result: row.result === null ? null : JSON.parse(row.result)
		}
	);
}

/** False when the sidecar has taken the row, or it is finished. */
export function updateQueued<K extends OutboxKind>(
	db: Db,
	id: number,
	payload: OutboxPayloads[K],
	now = unixNow()
): boolean {
	return (
		db
			.prepare(
				`UPDATE sidecar_outbox SET payload = ?, updated_at = ?
				WHERE id = ? AND status = 'queued'`
			)
			.run(JSON.stringify(payload), now, id).changes > 0
	);
}

/** Withdraws an action the sidecar has not taken. */
export function cancelQueued(db: Db, id: number, now = unixNow()): boolean {
	return (
		db
			.prepare(
				`UPDATE sidecar_outbox SET status = 'failed', error = 'cancelled', updated_at = ?
				WHERE id = ? AND status = 'queued'`
			)
			.run(now, id).changes > 0
	);
}

/**
 * Fails messages and reactions that have waited too long, for example while sending was switched
 * off. Advert actions are kept current by the advert board instead.
 */
export function expireQueued(db: Db, now = unixNow(), maxAge = OUTBOX_EXPIRY_SECONDS): number {
	return db
		.prepare(
			`UPDATE sidecar_outbox SET status = 'failed', error = 'expired', updated_at = ?
			WHERE status = 'queued' AND kind IN ('dm_send', 'react') AND created_at < ?`
		)
		.run(now, now - maxAge).changes;
}
