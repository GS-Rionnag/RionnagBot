import {
	DAY_SECONDS, HORIZON_SECONDS, SESSION_SECONDS, SLOT_SECONDS, type Opponent
} from '../../../../scrims.ts';
import type { Db } from '../../../db/index.ts';

type Offer = Opponent & { startsAt: number; endsAt: number };
type Snapshot = ReadonlyMap<number, readonly Opponent[]>;

const cache = new WeakMap<Db, { day: number; revision: number; matches: Snapshot }>();
const DISCORD_LINK = /^https:\/\/discord\.com\/channels\/\d+\/\d+\/\d+$/;

/**
 * Indexed by UTC start. The cache covers up to the end of the rolling candidate horizon
 * for the current UTC day. Callers use candidateStarts/isCandidateStart to apply their clock.
 */
export function opponentSnapshot(db: Db, now: number): Snapshot {
	const day = Math.floor(now / DAY_SECONDS) * DAY_SECONDS;
	const revision = db.prepare('SELECT revision FROM scrim_feed_revision').pluck().get() as number;
	const visible = cache.get(db);
	if (visible?.day === day && visible.revision === revision) return visible.matches;

	const until = day + DAY_SECONDS + HORIZON_SECONDS;
	const offers = db.prepare(`
		SELECT m.message_id AS messageId, m.url, f.rank_minimum AS rankMinimum,
			f.rank_maximum AS rankMaximum, f.starts_at AS startsAt,
			coalesce(f.ends_at, f.starts_at + 3600) AS endsAt
		FROM feed_offers f JOIN feed_messages m USING (message_id)
		WHERE f.starts_at < @until
			AND coalesce(f.ends_at, f.starts_at + 3600) >= @day + ${SESSION_SECONDS}
		ORDER BY m.created_at DESC, m.message_id, f.position
	`).all({ day, until }) as Offer[];
	const matches = new Map<number, Opponent[]>();
	for (const { startsAt, endsAt, ...opponent } of offers) {
		if (!DISCORD_LINK.test(opponent.url)) continue;
		const first = Math.max(day, Math.ceil(startsAt / SLOT_SECONDS) * SLOT_SECONDS);
		const last = Math.min(until - SLOT_SECONDS, endsAt - SESSION_SECONDS);
		for (let start = first; start <= last; start += SLOT_SECONDS) {
			const existing = matches.get(start);
			if (!existing) matches.set(start, [opponent]);
			else if (!existing.some(({ messageId }) => messageId === opponent.messageId)) {
				existing.push(opponent);
			}
		}
	}
	cache.set(db, { day, revision, matches });
	return matches;
}
