/**
 * A member's saved sign-up: profile, weekly times and application. They are written in one
 * transaction, so the application's game account always matches the profile's (the advert
 * sender relies on that).
 */
import type { Block } from '../../availability.ts';
import { SCRIM_GAME } from '../../scrims.ts';
import type { Db } from '../db/index.ts';
import type { SavedAnswers, SignupInput } from '../forms/signup.ts';
import { checkReadyAfterProfileEdit } from '../servers/rionnag/scrims/booking.ts';

export type ApplicationStatus = 'pending' | 'accepted' | 'rejected';

export interface Profile extends SavedAnswers {
	updatedAt: number;
}

export interface Application {
	id: number;
	status: ApplicationStatus;
	/** Goes up with every saved change. */
	revision: number;
	accountUid: string;
	submittedAt: number;
	updatedAt: number;
	decidedAt: number | null;
}

export type SaveResult =
	| { ok: true; outcome: 'applied' | 'updated' }
	| { ok: false; reason: 'account_taken' | 'status_changed' | 'not_member' };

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

export function getApplication(db: Db, discordId: string, game: string): Application | null {
	const row = db
		.prepare(
			`SELECT id, status, revision, account_uid AS accountUid, submitted_at AS submittedAt,
			updated_at AS updatedAt, decided_at AS decidedAt
			FROM applications WHERE discord_id=? AND game=?`
		)
		.get(discordId, game);
	return (row as Application | undefined) ?? null;
}

export function saveSignup(
	db: Db,
	request: {
		discordId: string;
		game: string;
		/** The status the member saw while filling in the form. */
		expectedStatus: ApplicationStatus | 'none';
		input: SignupInput;
	},
	nowS: number
): SaveResult {
	const { discordId, game, expectedStatus, input } = request;
	const { account } = input;
	const refused = (reason: 'account_taken' | 'status_changed' | 'not_member') => ({
		ok: false as const,
		reason
	});

	const save = db.transaction((): SaveResult => {
		if (!db.prepare('SELECT 1 FROM members WHERE discord_id=?').get(discordId)) {
			return refused('not_member');
		}
		const status = getApplication(db, discordId, game)?.status ?? 'none';
		if (status !== expectedStatus) return refused('status_changed');
		const taken = db
			.prepare(
				`SELECT 1 FROM applications WHERE game=? AND account_uid=? AND discord_id<>?
				AND status IN ('pending', 'accepted')`
			)
			.get(game, account.uid, discordId);
		if (taken) return refused('account_taken');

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

		if (status === 'pending' || status === 'accepted') {
			db.prepare(
				`UPDATE applications SET account_uid=?, updated_at=?, revision=revision+1
				WHERE discord_id=? AND game=?`
			).run(account.uid, nowS, discordId, game);
			if (status === 'accepted' && game === SCRIM_GAME) checkReadyAfterProfileEdit(db, discordId, nowS);
			return { ok: true, outcome: 'updated' };
		}
		// New, or applying again after a rejection: a fresh application for review.
		db.prepare(
			`INSERT INTO applications(discord_id, game, status, account_uid, submitted_at, updated_at)
			VALUES(@discordId, @game, 'pending', @uid, @now, @now)
			ON CONFLICT(discord_id, game) DO UPDATE SET status='pending',
				account_uid=excluded.account_uid, submitted_at=excluded.submitted_at,
				updated_at=excluded.updated_at, decided_at=NULL, decided_by=NULL,
				review_channel_id=NULL, review_message_id=NULL, review_state=NULL,
				role_pending=0, revision=applications.revision+1`
		).run({ discordId, game, uid: account.uid, now: nowS });
		return { ok: true, outcome: 'applied' };
	});

	// Take the write lock first, so the checks and the writes see the same data.
	return save.immediate();
}
