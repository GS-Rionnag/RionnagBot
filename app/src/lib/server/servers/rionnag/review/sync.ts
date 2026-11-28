/** Makes each game's review channel match the stored applications. */
import type { Db } from '../../../db/index.ts';
import { getGame } from '../../../forms/games.ts';
import { nonceFor, type RionnagDiscord } from '../discord.ts';
import type { Warn } from '../warn.ts';
import { reviewMessage } from './message.ts';
import { reviewApplication, reviewsToShow, type ReviewRow } from './store.ts';

export interface ReviewDeps {
	db: Db;
	discord: RionnagDiscord;
	/** Review channel by game key. */
	channels: Record<string, string>;
	publicOrigin: string;
	warn: Warn;
	/** Without a verified owner, reconcile privacy and defer publishing or editing posts. */
	canPublish?: boolean;
}

/** What a post shows: pending posts change with every edit, decided ones only once. */
const shown = ({ status, revision }: ReviewRow) =>
	status === 'pending' ? `pending:${revision}` : status;

const forget = (db: Db, row: ReviewRow) =>
	db
		.prepare(
			`UPDATE applications SET review_channel_id = NULL, review_message_id = NULL,
				review_state = NULL WHERE id = ? AND review_message_id = ?`
		)
		.run(row.id, row.reviewMessageId);

export async function syncReviews(deps: ReviewDeps): Promise<void> {
	const { db, discord, channels, publicOrigin, warn, canPublish = true } = deps;
	const checked = new Map<string, Promise<string | null>>();
	const safe = async (channelId: string, managerRole: string) => {
		const key = `${channelId}:${managerRole}`;
		const check = checked.get(key) ?? discord.reviewChannelProblem(channelId, managerRole);
		checked.set(key, check);
		const problem = await check;
		if (problem) {
			warn(`channel:${channelId}`, `Review channel ${channelId} is not used: ${problem}`);
		}
		return !problem;
	};

	for (const listed of reviewsToShow(db)) {
		try {
			const row = listed;
			const game = getGame(row.game);
			const channel = Object.hasOwn(channels, row.game) ? channels[row.game] : undefined;

			if (row.reviewMessageId && (!game || row.reviewChannelId !== channel)) {
				// A removed or changed configuration retires the old post for any application status.
				forget(db, row);
			}
			if (!game) continue;
			const { managerRole } = game.discord;

			if (row.reviewMessageId && channel && row.reviewChannelId === channel) {
				if (!(await safe(channel, managerRole))) {
					forget(db, row);
					continue;
				}
				const current = reviewApplication(db, row.id);
				if (!canPublish || current?.reviewMessageId !== row.reviewMessageId ||
					current.reviewState === shown(current)) continue;
				const message = reviewMessage(db, row.id, publicOrigin);
				if (!message) continue;
				if (await discord.edit(channel, row.reviewMessageId, message)) {
					db.prepare(
						'UPDATE applications SET review_state = ? WHERE id = ? AND review_message_id = ?'
					).run(shown(current), row.id, row.reviewMessageId);
				} else forget(db, row);
				continue;
			}

			if (canPublish && row.status === 'pending' && !channel) {
				const key = `${row.game.toUpperCase().replaceAll('-', '_')}_REVIEW_CHANNEL_ID`;
				warn(`unset:${row.game}`, `Applications are waiting: set ${key} to post them for review`);
			}
			if (!canPublish || row.status !== 'pending' || !channel || !(await safe(channel, managerRole))) continue;
			const current = reviewApplication(db, row.id);
			if (current?.status !== 'pending' || current.reviewMessageId ||
				current.discordId !== row.discordId || current.game !== row.game) continue;
			const message = reviewMessage(db, row.id, publicOrigin);
			if (!message) continue;
			const messageId = await discord.post(
				channel,
				message,
				nonceFor('review', row.id, current.discordId, current.submittedAt, current.revision, channel)
			);
			// Discord can return a previously posted message for a repeated nonce. Let an
			// unsafe post already queued for cleanup be removed before tracking a replacement.
			if (db.prepare('SELECT 1 FROM discord_trash WHERE message_id = ?').get(messageId)) continue;
			const kept = db
				.prepare(
					`UPDATE applications SET review_channel_id = ?, review_message_id = ?, review_state = ?
					WHERE id = ? AND discord_id = ? AND status = 'pending' AND review_message_id IS NULL`
				)
				.run(channel, messageId, shown(current), row.id, row.discordId);
			if (!kept.changes) {
				// The applicant left or was decided while this was being sent.
				db.prepare(
					'INSERT OR IGNORE INTO discord_trash(channel_id, message_id) VALUES (?, ?)'
				).run(channel, messageId);
			}
		} catch (error) {
			warn(`review:${listed.id}`, `Could not update review post ${listed.id}; it will be retried`, error);
		}
	}
}
