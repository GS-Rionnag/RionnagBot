/**
 * The intake session of someone without a conversation (spec section 10): whether they were asked
 * about one listed item, or are talking with the AI. It ends when a conversation opens for them
 * (the conversation store removes it), when they are handed to the owner, or after being idle.
 */
import type { Db } from '../../db/index.ts';

/** A listing, named well enough that a reused number is not mistaken for it. */
export interface ListedItemRef {
	number: number;
	guildId: string;
	startsAt: number;
}

export interface IntakeSession {
	stage: 'confirming' | 'ai';
	/** The item asked about while `confirming`. */
	item: ListedItemRef | null;
	/** The stored message the intake conversation began with. */
	firstMessageId: number;
}

interface Row {
	stage: IntakeSession['stage'];
	number: number | null;
	guildId: string;
	startsAt: number;
	firstMessageId: number;
}

export function createIntakeSessions(db: Db, idleSeconds: number) {
	function save(
		personId: string,
		stage: IntakeSession['stage'],
		item: ListedItemRef | null,
		firstMessageId: number,
		at: number
	): void {
		db.prepare(
			`INSERT OR REPLACE INTO intake_sessions(person_id, stage, item_number, guild_id, starts_at,
				first_message_id, updated_at)
			VALUES (?, ?, ?, ?, ?, ?, ?)`
		).run(
			personId,
			stage,
			item?.number ?? null,
			item?.guildId ?? null,
			item?.startsAt ?? null,
			firstMessageId,
			at
		);
	}

	return {
		/** The person's session, unless it has been idle too long by `at`. */
		get(personId: string, at: number): IntakeSession | undefined {
			const row = db
				.prepare(
					`SELECT stage, item_number AS number, guild_id AS guildId, starts_at AS startsAt,
						first_message_id AS firstMessageId
					FROM intake_sessions WHERE person_id = ? AND updated_at > ?`
				)
				.get(personId, at - idleSeconds) as Row | undefined;
			if (!row) return undefined;
			const { stage, number, guildId, startsAt, firstMessageId } = row;
			const item = number === null ? null : { number, guildId, startsAt };
			return { stage, item, firstMessageId };
		},

		/** The person was asked whether they want this item. */
		confirming(personId: string, item: ListedItemRef, firstMessageId: number, at: number): void {
			save(personId, 'confirming', item, firstMessageId, at);
		},

		/** The AI answers the person from now on. */
		ai(personId: string, firstMessageId: number, at: number): void {
			save(personId, 'ai', null, firstMessageId, at);
		},

		/** Ends a session that began with a message since given back to the inbox. */
		forgetBegunBy(personId: string, messageId: number): void {
			db.prepare('DELETE FROM intake_sessions WHERE person_id = ? AND first_message_id = ?').run(
				personId,
				messageId
			);
		},

		reset(personId: string): void {
			db.prepare('DELETE FROM intake_sessions WHERE person_id = ?').run(personId);
		}
	};
}

export type IntakeSessions = ReturnType<typeof createIntakeSessions>;
