/** Makes each game's review channel match the stored applications. */
import type { Db } from '../../../db/index.ts';
import { getGame } from '../../../forms/games.ts';
import { nonceFor, type RionnagDiscord } from '../discord.ts';
import type { Warn } from '../warn.ts';
import { reviewMessage } from './message.ts';
import { reviewsToShow, type ReviewRow } from './store.ts';

export interface ReviewDeps {
	db: Db;
	discord: RionnagDiscord;
	/** Review channel by game key. */
	channels: Record<string, string>;
	publicOrigin: string;
	warn: Warn;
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
	const { db, discord, channels, publicOrigin, warn } = deps;
	const checked = new Map<string, string | null>();
	const safe = async (channelId: string, managerRole: string) => {
		const key = `${channelId}:${managerRole}`;
		if (!checked.has(key)) {
			checked.set(key, await discord.reviewChannelProblem(channelId, managerRole));
		}
		const problem = checked.get(key);
		if (problem) {
			warn(`channel:${channelId}`, `Review channel ${channelId} is not used: ${problem}`);
		}
		return !problem;
	};

	for (const listed of reviewsToShow(db)) {
		try {
			let row = listed;
			const game = getGame(row.game);
			if (!game) continue;
			const { managerRole } = game.discord;
			const pending = row.status === 'pending';
			const channel = Object.hasOwn(channels, row.game) ? channels[row.game] : undefined;
			if (pending && channel && row.reviewMessageId && row.reviewChannelId !== channel) {
				// The channel was changed: the old post is queued for deletion and a new one made.
				forget(db, row);
				row = { ...row, reviewMessageId: null, reviewChannelId: null };
			}

			if (row.reviewMessageId && row.reviewChannelId) {
				const current = db
					.prepare('SELECT review_state FROM applications WHERE id = ?')
					.pluck()
					.get(row.id);
				if (current === shown(row)) continue;
				if (!(await safe(row.reviewChannelId, managerRole))) continue;
				const message = reviewMessage(db, row.id, publicOrigin);
				if (!message) continue;
				if (await discord.edit(row.reviewChannelId, row.reviewMessageId, message)) {
					db.prepare(
						'UPDATE applications SET review_state = ? WHERE id = ? AND review_message_id = ?'
					).run(shown(row), row.id, row.reviewMessageId);
				} else forget(db, row);
				continue;
			}

			if (pending && !channel) {
				const key = `${row.game.toUpperCase().replaceAll('-', '_')}_REVIEW_CHANNEL_ID`;
				warn(`unset:${row.game}`, `Applications are waiting: set ${key} to post them for review`);
			}
			if (!pending || !channel || !(await safe(channel, managerRole))) continue;
			const message = reviewMessage(db, row.id, publicOrigin);
			if (!message) continue;
			const messageId = await discord.post(
				channel,
				message,
				nonceFor('review', row.id, row.revision, channel)
			);
			const kept = db
				.prepare(
					`UPDATE applications SET review_channel_id = ?, review_message_id = ?, review_state = ?
					WHERE id = ? AND discord_id = ? AND status = 'pending' AND review_message_id IS NULL`
				)
				.run(channel, messageId, shown(row), row.id, row.discordId);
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
