/** Application decisions. Discord is updated afterwards from what is stored here. */
import type { ApplicationStatus } from '../../../profiles/store.ts';
import type { Db } from '../../../db/index.ts';
import type { Game } from '../../../forms/games.ts';

export interface ReviewRow {
	id: number;
	discordId: string;
	game: string;
	status: ApplicationStatus;
	revision: number;
	submittedAt: number;
	decidedAt: number | null;
	decidedBy: string | null;
	reviewChannelId: string | null;
	reviewMessageId: string | null;
	reviewState: string | null;
}

const COLUMNS = `id, discord_id AS discordId, game, status, revision, submitted_at AS submittedAt, decided_at AS decidedAt,
	decided_by AS decidedBy, review_channel_id AS reviewChannelId,
	review_message_id AS reviewMessageId, review_state AS reviewState`;

export const reviewApplication = (db: Db, id: number): ReviewRow | undefined =>
	db.prepare(`SELECT ${COLUMNS} FROM applications WHERE id = ?`).get(id) as ReviewRow | undefined;

/** Pending applications and all tracked posts, including unchanged decisions. */
export function reviewsToShow(db: Db): ReviewRow[] {
	return db
		.prepare(
			`SELECT ${COLUMNS} FROM applications
			WHERE status = 'pending'
				OR review_message_id IS NOT NULL
			ORDER BY submitted_at, id`
		)
		.all() as ReviewRow[];
}

/** The game's managers may review others; the server owner may review anyone. */
export function canReview(
	who: { reviewerId: string; ownerId: string | undefined; roleIds: string[]; applicantId: string },
	game: Game
): boolean {
	if (who.reviewerId === who.ownerId) return true;
	return who.reviewerId !== who.applicantId && who.roleIds.includes(game.discord.managerRole);
}

export type Decision = 'ok' | 'missing' | 'already' | 'stale';
type ReviewPost = { channelId: string; messageId: string };

export function matchesReviewPost(row: ReviewRow, post: ReviewPost): boolean {
	return row.reviewChannelId === post.channelId && row.reviewMessageId === post.messageId;
}

/** Records a reviewer's choice about exactly the revision they saw, and queues the DM. */
export function decide(
	db: Db,
	choice: { applicationId: number; revision: number; accept: boolean; reviewerId: string; post?: ReviewPost },
	now: number
): Decision {
	return db
		.transaction((): Decision => {
			const row = reviewApplication(db, choice.applicationId);
			if (!row || (choice.post && !matchesReviewPost(row, choice.post))) return 'missing';
			if (row.status !== 'pending') return 'already';
			if (row.revision !== choice.revision) return 'stale';
			const status = choice.accept ? 'accepted' : 'rejected';
			db.prepare(
				`UPDATE applications SET status = ?, decided_at = ?, decided_by = ?, role_pending = ?
				WHERE id = ?`
			).run(status, now, choice.reviewerId, Number(choice.accept), row.id);
			db.prepare(
				`INSERT INTO notifications(discord_id, subject, status, updated_at)
				VALUES (?, ?, 'pending', ?) ON CONFLICT DO NOTHING`
			).run(row.discordId, `application:${row.game}:${now}:${status}`, now);
			return 'ok';
		})
		.immediate();
}

/** The owner's own application needs no review, post or DM. */
export function acceptOwnerApplications(db: Db, ownerId: string, now: number): number {
	return db
		.prepare(
			`UPDATE applications SET status = 'accepted', decided_at = @now, decided_by = @ownerId,
				role_pending = 1
			WHERE discord_id = @ownerId AND status = 'pending'`
		)
		.run({ ownerId, now }).changes;
}
