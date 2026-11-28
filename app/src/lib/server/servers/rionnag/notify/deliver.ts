/** Sends, edits and removes the DMs, and deletes messages whose records are gone. */
import { createHash } from 'node:crypto';
import type { DmRecipients } from '../../../config.ts';
import type { Db } from '../../../db/index.ts';
import { getGame } from '../../../forms/games.ts';
import { getApplication } from '../../../profiles/store.ts';
import { nonceFor, type RionnagDiscord } from '../discord.ts';
import type { Warn } from '../warn.ts';
import { decisionMessage, scrimNotice, type Notice } from './message.ts';

export interface DeliveryDeps {
	db: Db;
	discord: RionnagDiscord;
	/** Who may be sent or have edited a DM. Removing our own messages is always allowed. */
	recipients: DmRecipients;
	publicOrigin: string;
	ownerId: string | null;
	now: number;
	warn: Warn;
}

interface Row {
	discordId: string;
	subject: string;
	channelId: string | null;
	messageId: string | null;
	state: string;
	status: 'pending' | 'sent';
}

const SCRIM = /^scrim:(\d+)$/;
const DECISION = /^application:([a-z0-9-]+):\d+:(accepted|rejected)$/;

/** Null when the subject no longer describes anything. */
function noticeFor(deps: DeliveryDeps, row: Row): Notice | null {
	const scrim = SCRIM.exec(row.subject);
	if (scrim) return scrimNotice(deps.db, row.discordId, Number(scrim[1]), deps);
	const [, key, decision] = DECISION.exec(row.subject) ?? [];
	const game = key ? getGame(key) : null;
	if (!game || getApplication(deps.db, row.discordId, game.key)?.status !== decision) return null;
	return {
		notable: true,
		message: decisionMessage(game, decision as 'accepted' | 'rejected', deps.publicOrigin)
	};
}

export async function deliverNotifications(deps: DeliveryDeps): Promise<void> {
	const { db, discord, recipients, now, warn } = deps;
	// Decision DMs are final once sent; scrim DMs follow the scrim until the session ends.
	// `state` holds a hash of what the DM shows, then the alerts already delivered.
	const rows = db
		.prepare(
			`SELECT discord_id AS discordId, subject, channel_id AS channelId,
				message_id AS messageId, state, status FROM notifications
			WHERE (status = 'pending' AND (expires_at IS NULL OR expires_at > @now))
				OR (status = 'sent' AND expires_at > @now)
			ORDER BY updated_at, discord_id, subject`
		)
		.all({ now }) as Row[];
	const update = db.prepare(
		`UPDATE notifications SET channel_id = @channelId, message_id = @messageId, state = @state,
			status = @status, updated_at = @now WHERE discord_id = @discordId AND subject = @subject`
	);
	const retire = (row: Row, status: 'deleted' | 'undeliverable') =>
		update.run({ ...row, channelId: null, messageId: null, state: '', status, now });
	/** Queues a message for deletion. */
	const discard = (channelId: string, messageId: string) =>
		db
			.prepare('INSERT OR IGNORE INTO discord_trash(channel_id, message_id) VALUES (?, ?)')
			.run(channelId, messageId);

	for (const row of rows) {
		if (recipients !== 'all' && !recipients.includes(row.discordId)) continue;
		try {
			const notice = noticeFor(deps, row);
			if (!notice) {
				retire(row, 'deleted');
				continue;
			}
			const hash = createHash('sha256').update(JSON.stringify(notice.message)).digest('base64url');
			const [shown, ...told] = row.state.split(' ');
			const { alert } = notice;
			const fresh = alert !== undefined && !told.includes(alert);
			const state = [hash, ...told, ...(fresh ? [alert] : [])].join(' ');

			if (row.status === 'pending' ? notice.notable : fresh) {
				const sent = await discord.sendDm(
					row.discordId,
					notice.message,
					// Each alert needs its own nonce, or Discord would return the earlier message.
					nonceFor('dm', row.discordId, row.subject, alert ?? '')
				);
				if (sent) {
					db.transaction(() => {
						if (!update.run({ ...row, ...sent, state, status: 'sent', now }).changes) {
							// The member left while this was being sent.
							discard(sent.channelId, sent.messageId);
						} else if (row.channelId && row.messageId) {
							discard(row.channelId, row.messageId);
						}
					})();
					continue;
				}
				if (row.status === 'pending') {
					retire(row, 'undeliverable');
					continue;
				}
				// Refused now: keep the earlier DM current instead.
			}
			if (row.status === 'pending' || (shown === hash && !fresh)) continue;
			if (await discord.edit(row.channelId!, row.messageId!, notice.message)) {
				update.run({ ...row, state, now });
			} else retire(row, 'deleted');
		} catch (error) {
			warn(`dm:${row.discordId}:${row.subject}`, 'Could not deliver a DM; it will be retried', error);
		}
	}
}

/** Scrim DMs are deleted once their session has ended. */
export async function removeExpiredNotifications(
	db: Db,
	discord: RionnagDiscord,
	now: number,
	warn: Warn
): Promise<void> {
	const rows = db
		.prepare(
			`SELECT discord_id AS discordId, subject, channel_id AS channelId, message_id AS messageId
			FROM notifications WHERE expires_at <= ?`
		)
		.all(now) as Pick<Row, 'discordId' | 'subject' | 'channelId' | 'messageId'>[];
	for (const { discordId, subject, channelId, messageId } of rows) {
		try {
			if (channelId && messageId) await discord.remove(channelId, messageId);
			db.transaction(() => {
				const key = [discordId, subject];
				// Cleared first so the delete trigger does not queue it again.
				db.prepare(
					'UPDATE notifications SET message_id = NULL WHERE discord_id = ? AND subject = ?'
				).run(key);
				db.prepare('DELETE FROM notifications WHERE discord_id = ? AND subject = ?').run(key);
			})();
		} catch (error) {
			warn(`expire:${discordId}:${subject}`, 'Could not remove an old DM; it will be retried', error);
		}
	}
}

export async function emptyTrash(db: Db, discord: RionnagDiscord, warn: Warn): Promise<void> {
	const rows = db
		.prepare('SELECT channel_id AS channelId, message_id AS messageId FROM discord_trash ORDER BY message_id')
		.all() as { channelId: string; messageId: string }[];
	for (const { channelId, messageId } of rows) {
		try {
			await discord.remove(channelId, messageId);
			db.prepare('DELETE FROM discord_trash WHERE message_id = ?').run(messageId);
		} catch (error) {
			warn(`trash:${messageId}`, 'Could not delete an old message; it will be retried', error);
		}
	}
}
