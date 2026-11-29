/**
 * Limits on what one person's DMs can cost: AI calls per person and overall, "Which one?"
 * replies, and a mute for anyone sending a flood of messages.
 */
import type { DmLimitSettings } from '../../config.ts';
import type { Db } from '../../db/index.ts';

const HOUR = 3600;
const DAY = 86_400;

export const DEFAULT_DM_LIMITS: DmLimitSettings = {
	aiPerPersonHour: 5,
	aiPerPersonDay: 20,
	aiPerDay: 300,
	unclearPerHour: 1,
	muteMessages: 10,
	muteWindowSeconds: 60,
	muteSeconds: 3600
};

export type MessageCheck = 'ok' | 'muted' | 'newly_muted';

export function createDmLimits(db: Db, settings: Partial<DmLimitSettings> = {}) {
	const limits = { ...DEFAULT_DM_LIMITS, ...settings };

	const used = (personId: string | null, kind: 'ai' | 'unclear' | 'msg', since: number) =>
		db
			.prepare(
				`SELECT COUNT(*) FROM dm_limits
				WHERE kind = ? AND at > ? AND (? IS NULL OR person_id = ?)`
			)
			.pluck()
			.get(kind, since, personId, personId) as number;

	const record = (personId: string, kind: 'ai' | 'unclear' | 'msg', now: number) =>
		db.prepare('INSERT INTO dm_limits(person_id, kind, at) VALUES (?, ?, ?)').run(personId, kind, now);

	function muted(personId: string, now: number): boolean {
		return Boolean(
			db.prepare('SELECT 1 FROM dm_mutes WHERE person_id = ? AND until > ?').get(personId, now)
		);
	}

	return {
		muted,

		/**
		 * Whether one more AI call (`ai`) or "Which one?" reply (`unclear`) is within the limits.
		 * When it is, it is counted.
		 */
		allow(personId: string, kind: 'ai' | 'unclear', now: number): boolean {
			return db
				.transaction((): boolean => {
					const within =
						kind === 'ai'
							? used(personId, 'ai', now - HOUR) < limits.aiPerPersonHour &&
								used(personId, 'ai', now - DAY) < limits.aiPerPersonDay &&
								used(null, 'ai', now - DAY) < limits.aiPerDay
							: used(personId, 'unclear', now - HOUR) < limits.unclearPerHour;
					if (within) record(personId, kind, now);
					return within;
				})
				.immediate();
		},

		/**
		 * Counts an incoming message, sent at `sentAt`. `newly_muted` once, when this message makes
		 * too many in the window; `muted` while the mute lasts.
		 */
		noteMessage(personId: string, now: number, sentAt = now): MessageCheck {
			return db
				.transaction((): MessageCheck => {
					if (muted(personId, now)) return 'muted';
					record(personId, 'msg', sentAt);
					if (used(personId, 'msg', sentAt - limits.muteWindowSeconds) <= limits.muteMessages) {
						return 'ok';
					}
					db.prepare(
						`INSERT INTO dm_mutes(person_id, until) VALUES (?, ?)
						ON CONFLICT(person_id) DO UPDATE SET until = excluded.until`
					).run(personId, now + limits.muteSeconds);
					return 'newly_muted';
				})
				.immediate();
		},

		/** Uncounts a message that was given back to the inbox, to be counted when handled. */
		forgetMessage(personId: string, sentAt: number): void {
			db.prepare(
				`DELETE FROM dm_limits WHERE rowid = (SELECT rowid FROM dm_limits
					WHERE person_id = ? AND kind = 'msg' AND at = ? LIMIT 1)`
			).run(personId, sentAt);
		},

		/** Forgets counts no limit looks at any more, and mutes that have ended. */
		prune(now: number): void {
			const keep = Math.max(DAY, limits.muteWindowSeconds);
			db.prepare('DELETE FROM dm_limits WHERE at <= ?').run(now - keep);
			db.prepare('DELETE FROM dm_mutes WHERE until <= ?').run(now);
		}
	};
}

export type DmLimits = ReturnType<typeof createDmLimits>;
