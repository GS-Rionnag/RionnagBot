/**
 * Asking the author of an opponent advert, through the assistant account, whether they want to
 * play a team's full time. This is the riskiest thing the account does, so it is limited: a few
 * messages an hour across all teams, one per person a day, never to someone in a conversation,
 * and never twice to the same person about the same time.
 *
 * An outreach is `open` until its time is settled. One whose message was withdrawn before it was
 * sent is deleted, as nothing reached the person. The message is always the fixed text below.
 */
import { rankSpan, ranksOverlap } from '../../../ranks.ts';
import { SESSION_SECONDS, SLOT_SECONDS } from '../../../scrims.ts';
import type { Db } from '../../db/index.ts';
import { cancelQueued, enqueue, newNonce, outboxRow } from '../../link/outbox.ts';

export interface OutreachSettings {
	/** Across all teams. */
	perHour?: number;
	/** The least time between two messages to one person. */
	personSeconds?: number;
	/** How long a sent message may go without an open conversation before it is given up. */
	replySeconds?: number;
	/** Testing only: when set, nobody outside this list is asked. */
	onlyTo?: readonly string[];
}

/** What a new outreach starts, for whoever opens its conversation. */
export interface OutreachSeed {
	outreachId: number;
	guildId: string;
	startsAt: number;
	endsAt: number;
	/** The opponent advert's author. */
	personId: string;
	offer: { messageId: string; url: string; rankMinimum: string; rankMaximum: string };
	/** The team's range, as the message states it. */
	rankMin: string;
	rankMax: string;
	/** The message queued for the person. */
	content: string;
	/** The `sidecar_outbox` row sending it. */
	outboxId: number;
	at: number;
}

export type OutreachEndReason =
	| 'confirmed'
	| 'closed'
	| 'blocked'
	| 'inactive'
	| 'not_ready'
	| 'range_changed'
	| 'past'
	| 'expired'
	| 'failed';

export interface OutreachEnd {
	outreachId: number;
	guildId: string;
	startsAt: number;
	personId: string;
	reason: OutreachEndReason;
	/** The sidecar's code when the message failed. */
	error?: string;
	/** Whether the message is known to have reached the person. */
	sent: boolean;
}

export interface OutreachRow {
	id: number;
	guildId: string;
	startsAt: number;
	personId: string;
	outboxId: number | null;
	sentAt: number | null;
}

export interface OpponentOffer {
	messageId: string;
	url: string;
	authorId: string;
	rankMinimum: string;
	rankMaximum: string;
}

export interface OutreachTeam {
	guildId: string;
	rankMin: string;
	rankMax: string;
}

export const outreachText = (startsAt: number, rankMin: string, rankMax: string) =>
	`Hi! We're looking for a scrim at <t:${startsAt}:F> (${rankMin} - ${rankMax}). Interested?`;

const HOUR = 3600;
const DISCORD_LINK = /^https:\/\/discord\.com\/channels\/\d+\/\d+\/\d+$/;
const ROW = `id, guild_id AS guildId, starts_at AS startsAt, person_id AS personId,
	outbox_id AS outboxId, sent_at AS sentAt`;

export function createOutreach(options: {
	db: Db;
	log: (guildId: string, text: string) => void;
	settings?: OutreachSettings;
}) {
	const { db, log } = options;
	const {
		perHour = 6,
		personSeconds = 86_400,
		replySeconds = 86_400,
		onlyTo
	} = options.settings ?? {};
	const allowed = onlyTo && onlyTo.length > 0 ? new Set(onlyTo) : null;

	const openRows = (guildId?: string): OutreachRow[] =>
		db
			.prepare(
				`SELECT ${ROW} FROM outreach WHERE status = 'open'
					AND (@guildId IS NULL OR guild_id = @guildId) ORDER BY starts_at, id`
			)
			.all({ guildId: guildId ?? null }) as OutreachRow[];

	const openAt = (guildId: string, startsAt: number) =>
		db
			.prepare(
				`SELECT ${ROW} FROM outreach WHERE guild_id = ? AND starts_at = ? AND status = 'open'`
			)
			.get(guildId, startsAt) as OutreachRow | undefined;

	/**
	 * Ends an open outreach. A message still queued is withdrawn, and then the outreach is
	 * forgotten altogether.
	 */
	function end(
		row: OutreachRow,
		reason: OutreachEndReason,
		now: number,
		ends: OutreachEnd[],
		error?: string
	): void {
		const sent =
			row.sentAt !== null ||
			(row.outboxId !== null && outboxRow(db, row.outboxId)?.status === 'done');
		if (row.outboxId !== null && cancelQueued(db, row.outboxId, now)) {
			db.prepare('DELETE FROM outreach WHERE id = ?').run(row.id);
		} else {
			db.prepare("UPDATE outreach SET status = 'done' WHERE id = ?").run(row.id);
		}
		const { id: outreachId, guildId, startsAt, personId } = row;
		ends.push({ outreachId, guildId, startsAt, personId, reason, error, sent });
	}

	/** Applies what the sidecar says about the messages: logged once sent, ended if it failed. */
	function settle(now: number, ends: OutreachEnd[]): void {
		const finished = db
			.prepare(
				`SELECT o.id, o.guild_id AS guildId, o.starts_at AS startsAt,
					o.person_id AS personId, o.outbox_id AS outboxId, o.sent_at AS sentAt,
					o.status, x.status AS delivery, x.error, x.updated_at AS finishedAt
				FROM outreach o JOIN sidecar_outbox x ON x.id = o.outbox_id
				WHERE o.sent_at IS NULL AND x.status IN ('done', 'failed') ORDER BY o.id`
			)
			.all() as (OutreachRow & {
			status: 'open' | 'done';
			delivery: 'done' | 'failed';
			error: string | null;
			finishedAt: number;
		})[];
		for (const row of finished) {
			if (row.delivery === 'done') {
				db.prepare('UPDATE outreach SET sent_at = ? WHERE id = ?').run(row.finishedAt, row.id);
				log(row.guildId, `Asked an opponent about a scrim at <t:${row.startsAt}:F>.`);
				continue;
			}
			db.prepare('UPDATE outreach SET outbox_id = NULL WHERE id = ?').run(row.id);
			log(row.guildId, `Couldn’t message an opponent about the scrim at <t:${row.startsAt}:F>.`);
			if (row.status === 'open') {
				end({ ...row, outboxId: null }, 'failed', now, ends, row.error ?? undefined);
			}
		}
	}

	/** Whether a message that reached its person has gone unanswered for too long. */
	function unanswered(row: OutreachRow, now: number): boolean {
		if (row.sentAt === null || row.sentAt > now - replySeconds) return false;
		return !db
			.prepare(
				`SELECT 1 FROM conversations WHERE person_id = ? AND guild_id = ? AND status = 'open'`
			)
			.get(row.personId, row.guildId);
	}

	const hasRoom = (now: number): boolean =>
		(db.prepare('SELECT COUNT(*) FROM outreach WHERE at > ?').pluck().get(now - HOUR) as number) <
		perHour;

	/**
	 * The newest advert that covers the time, overlaps the team's ranks and whose author may be
	 * asked now.
	 */
	function candidate(
		team: OutreachTeam,
		startsAt: number,
		now: number
	): OpponentOffer | undefined {
		const wanted = rankSpan(team.rankMin, team.rankMax);
		// With messages switched off there is nobody to wait for, so the time is advertised.
		if (!wanted || perHour <= 0) return;
		// A stated interval must cover the whole session. An advert with only a start time is for
		// the session beginning then, as on the site.
		const offers = db
			.prepare(
				`SELECT m.message_id AS messageId, m.url, m.author_id AS authorId,
					f.rank_minimum AS rankMinimum, f.rank_maximum AS rankMaximum
				FROM feed_offers f JOIN feed_messages m USING (message_id)
				WHERE f.starts_at <= @startsAt
					AND CASE WHEN f.ends_at IS NULL THEN f.starts_at > @startsAt - ${SLOT_SECONDS}
						ELSE f.ends_at >= @startsAt + ${SESSION_SECONDS} END
					AND NOT EXISTS (SELECT 1 FROM team_members t
						WHERE t.guild_id = @guildId AND t.discord_id = m.author_id)
					AND NOT EXISTS (SELECT 1 FROM outreach o WHERE o.person_id = m.author_id
						AND (o.at > @recent OR (o.guild_id = @guildId AND o.starts_at = @startsAt)))
					AND NOT EXISTS (SELECT 1 FROM conversations c
						WHERE c.person_id = m.author_id AND c.status = 'open')
					AND NOT EXISTS (SELECT 1 FROM dm_mutes d
						WHERE d.person_id = m.author_id AND d.until > @now)
				ORDER BY m.created_at DESC, m.message_id, f.position`
			)
			.all({
				guildId: team.guildId,
				startsAt,
				now,
				recent: now - personSeconds
			}) as OpponentOffer[];
		return offers.find((offer) => {
			if (allowed && !allowed.has(offer.authorId)) return false;
			const offered = rankSpan(offer.rankMinimum, offer.rankMaximum);
			return DISCORD_LINK.test(offer.url) && offered && ranksOverlap(wanted, offered);
		});
	}

	/** Queues the message and records the outreach. Call inside the deciding transaction. */
	function start(
		team: OutreachTeam,
		startsAt: number,
		offer: OpponentOffer,
		now: number
	): OutreachSeed {
		const { guildId, rankMin, rankMax } = team;
		const { authorId: personId, messageId, url, rankMinimum, rankMaximum } = offer;
		const content = outreachText(startsAt, rankMin, rankMax);
		const outboxId = enqueue(
			db,
			'dm_send',
			{ user_id: personId, content, nonce: newNonce() },
			now
		);
		const added = db
			.prepare(
				`INSERT INTO outreach(guild_id, starts_at, person_id, offer_message_id, status, at,
					outbox_id) VALUES (?, ?, ?, ?, 'open', ?, ?)`
			)
			.run(guildId, startsAt, personId, messageId, now, outboxId);
		// Their replies are taken even though they may not be in the post server.
		db.prepare(
			`INSERT INTO dm_allow(user_id, until) VALUES (?, ?)
			ON CONFLICT(user_id) DO UPDATE SET until = max(until, excluded.until)`
		).run(personId, now + replySeconds);
		return {
			outreachId: Number(added.lastInsertRowid),
			guildId,
			startsAt,
			endsAt: startsAt + SESSION_SECONDS,
			personId,
			offer: { messageId, url, rankMinimum, rankMaximum },
			rankMin,
			rankMax,
			content,
			outboxId,
			at: now
		};
	}

	return { openRows, openAt, end, settle, unanswered, hasRoom, candidate, start };
}

export type Outreach = ReturnType<typeof createOutreach>;
