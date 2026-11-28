/**
 * A person's profile for one game: account, roles and weekly times. It belongs to the Discord
 * account, so every team they are on uses it.
 */
import type { Block } from '../../availability.ts';
import type { Db } from '../db/index.ts';
import type { SavedAnswers, SignupInput } from '../forms/signup.ts';

export interface Profile extends SavedAnswers {
	updatedAt: number;
}

export type SaveResult =
	| { ok: true }
	| { ok: false; reason: 'account_taken' | 'unknown_member' };

export function getProfile(db: Db, discordId: string, game: string): Profile | null {
	const row = db
		.prepare(
			`SELECT account_uid AS accountUid, account_name AS accountName, time_zone AS timeZone,
			best_role AS bestRole, second_role AS secondRole, answers, updated_at AS updatedAt
			FROM profiles WHERE discord_id=? AND game=?`
		)
		.get(discordId, game) as (Omit<Profile, 'answers'> & { answers: string }) | undefined;
	if (!row) return null;
	const availability = db
		.prepare(
			`SELECT day, start_minute AS start, end_minute AS "end" FROM availability
			WHERE discord_id=? AND game=? ORDER BY day, start_minute`
		)
		.all(discordId, game) as Block[];
	return { ...row, answers: JSON.parse(row.answers), availability };
}

/** Writes the answers and the weekly times in one transaction. */
export function saveProfile(
	db: Db,
	{ discordId, game, input }: { discordId: string; game: string; input: SignupInput },
	nowS: number
): SaveResult {
	const { account } = input;
	const save = db.transaction((): SaveResult => {
		if (!db.prepare('SELECT 1 FROM members WHERE discord_id=?').get(discordId)) {
			return { ok: false, reason: 'unknown_member' };
		}
		const taken = db
			.prepare('SELECT 1 FROM profiles WHERE game=? AND account_uid=? AND discord_id<>?')
			.get(game, account.uid, discordId);
		if (taken) return { ok: false, reason: 'account_taken' };

		db.prepare(
			`INSERT INTO profiles(discord_id, game, account_uid, account_name, time_zone, best_role,
				second_role, answers, updated_at)
			VALUES(@discordId, @game, @uid, @name, @timeZone, @bestRole, @secondRole, @answers, @now)
			ON CONFLICT(discord_id, game) DO UPDATE SET account_uid=excluded.account_uid,
				account_name=excluded.account_name, time_zone=excluded.time_zone,
				best_role=excluded.best_role, second_role=excluded.second_role,
				answers=excluded.answers, updated_at=excluded.updated_at`
		).run({
			discordId,
			game,
			uid: account.uid,
			name: account.name,
			timeZone: input.timeZone,
			bestRole: input.bestRole,
			secondRole: input.secondRole,
			answers: JSON.stringify(input.answers),
			now: nowS
		});

		db.prepare('DELETE FROM availability WHERE discord_id=? AND game=?').run(discordId, game);
		const addTime = db.prepare(
			`INSERT INTO availability(discord_id, game, day, start_minute, end_minute)
			VALUES(?,?,?,?,?)`
		);
		for (const block of input.availability) {
			addTime.run(discordId, game, block.day, block.start, block.end);
		}
		return { ok: true };
	});

	// Take the write lock first, so the check and the writes see the same data.
	return save.immediate();
}
