import { createHash } from 'node:crypto';
import {
	HORIZON_SECONDS, SCRIM_GAME, SESSION_SECONDS, isCandidateStart
} from '../../../../scrims.ts';
import type { Db } from '../../../db/index.ts';
import { advertContent } from './advert.ts';
import { availableNonJoiners, eligibleMember, volunteersAt } from './eligibility.ts';
import { fullTeam, selectLineup, type Player } from './lineup.ts';
import { opponentSnapshot } from './opponents.ts';

export type BookingResult =
	| 'ok'
	| 'invalid_time'
	| 'ineligible'
	| 'booked'
	| 'not_ready'
	| 'lineup_changed'
	| 'invalid_rank'
	| 'opponents_changed'
	| 'advert_claimed'
	| 'not_booked';

export function lineupKey(players: readonly Player[]): string {
	const value = players.map(({ discordId, role }) => `${discordId}:${role}`).sort().join(',');
	return createHash('sha256').update(value).digest('base64url');
}

export type Session = {
	id: number;
	startsAt: number;
	endsAt: number;
	status: 'confirmed' | 'cancelled';
	opponentUrl: string | null;
};
export type SessionPlayer = Player & { status: 'playing' | 'withdrawn' };
export type AdvertStatus =
	| 'queued' | 'sending' | 'sent' | 'uncertain' | 'failed' | 'cancelled'
	| 'delete_pending' | 'deleted';
export type OwnerSession = Session & {
	players: SessionPlayer[];
	advertStatus: AdvertStatus | null;
	advertMayBePosted: boolean;
	advertGuildId: string | null;
	advertChannelId: string | null;
	advertMessageId: string | null;
};

const SESSION_COLUMNS = `s.id, s.starts_at AS startsAt, s.ends_at AS endsAt,
	s.status, s.opponent_url AS opponentUrl`;
const ADVERT_MAY_BE_POSTED = "a.status IN ('sending', 'uncertain', 'sent', 'delete_pending')";

export function confirmedAt(db: Db, start: number): Session | undefined {
	return db.prepare(`SELECT ${SESSION_COLUMNS} FROM scrim_sessions s
		WHERE s.game = ? AND s.starts_at = ? AND s.status = 'confirmed'`)
		.get(SCRIM_GAME, start) as Session | undefined;
}

export function votedStarts(db: Db, now: number): number[] {
	return db.prepare(`SELECT DISTINCT starts_at FROM host_votes
		WHERE game = ? AND starts_at > ? AND starts_at < ? ORDER BY starts_at`)
		.pluck().all(SCRIM_GAME, now, now + HORIZON_SECONDS) as number[];
}

export function recordReady(db: Db, start: number, now: number): void {
	if (!isCandidateStart(start, now) || confirmedAt(db, start)) return;
	if (!fullTeam(selectLineup(volunteersAt(db, start)))) return;
	db.prepare(`INSERT INTO scrim_owner_events(kind, starts_at, created_at)
		VALUES ('ready', ?, ?) ON CONFLICT DO NOTHING`).run(start, now);
}

/** Call inside the accepted profile save so changing roles can make an existing vote ready. */
export function checkReadyAfterProfileEdit(db: Db, discordId: string, now: number): void {
	const starts = db.prepare(`SELECT starts_at FROM host_votes
		WHERE game = ? AND discord_id = ? AND starts_at > ? AND starts_at < ?`)
		.pluck().all(SCRIM_GAME, discordId, now, now + HORIZON_SECONDS) as number[];
	for (const start of starts) recordReady(db, start, now);
}

export function setVote(
	db: Db, discordId: string, start: number, join: boolean, now: number
): BookingResult {
	return db.transaction((): BookingResult => {
		if (!isCandidateStart(start, now)) return 'invalid_time';
		if (confirmedAt(db, start)) return 'booked';
		if (!join) {
			db.prepare('DELETE FROM host_votes WHERE game = ? AND starts_at = ? AND discord_id = ?')
				.run(SCRIM_GAME, start, discordId);
			return 'ok';
		}
		if (!eligibleMember(db, discordId)) return 'ineligible';
		db.prepare(`INSERT INTO host_votes(game, starts_at, discord_id, created_at)
			VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`).run(SCRIM_GAME, start, discordId, now);
		recordReady(db, start, now);
		return 'ok';
	}).immediate();
}

/** Matching inputs for G5 after it observes an advert newly attached to this start. */
export function opponentAudience(db: Db, start: number, now: number) {
	if (!isCandidateStart(start, now) || confirmedAt(db, start) ||
		!opponentSnapshot(db, now).has(start)) return null;
	const lineup = selectLineup(volunteersAt(db, start));
	if (fullTeam(lineup)) return null;
	return { filled: lineup.length, discordIds: availableNonJoiners(db, start, now) };
}

/** The web boundary verifies the current guild owner before calling this transaction. */
export function confirmBooking(
	db: Db, ownerId: string, start: number, choice: { messageId: string } | { minimum: string; maximum: string },
	expectedLineup: string, now: number
): BookingResult {
	return db.transaction((): BookingResult => {
		if (!isCandidateStart(start, now)) return 'invalid_time';
		const content = 'minimum' in choice ? advertContent(start, choice.minimum, choice.maximum) : null;
		if ('minimum' in choice && !content) return 'invalid_rank';
		if (confirmedAt(db, start)) return 'booked';
		const lineup = selectLineup(volunteersAt(db, start));
		if (!fullTeam(lineup)) return 'not_ready';
		if (lineupKey(lineup) !== expectedLineup) return 'lineup_changed';

		const opponents = opponentSnapshot(db, now).get(start) ?? [];
		const opponent = 'messageId' in choice
			? opponents.find(({ messageId }) => messageId === choice.messageId)
			: undefined;
		if ('messageId' in choice ? !opponent : opponents.length > 0) return 'opponents_changed';

		const { lastInsertRowid: sessionId } = db.prepare(`
			INSERT INTO scrim_sessions(game, starts_at, ends_at, status, confirmed_by, confirmed_at,
				opponent_url) VALUES (?, ?, ?, 'confirmed', ?, ?, ?)
		`).run(SCRIM_GAME, start, start + SESSION_SECONDS, ownerId, now, opponent?.url ?? null);
		const insert = db.prepare(`INSERT INTO session_players(session_id, discord_id, role,
			status, updated_at) VALUES (?, ?, ?, 'playing', ?)`);
		for (const { discordId, role } of lineup) insert.run(sessionId, discordId, role, now);
		if (content) {
			const roles = Object.fromEntries(lineup.map(({ discordId, role }) => [discordId, role]));
			db.prepare(`INSERT INTO advert_queue(session_id, content, lineup, requested_by,
				requested_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)`)
				.run(sessionId, content, JSON.stringify(roles), ownerId, now, now);
		}
		db.prepare('DELETE FROM host_votes WHERE game = ? AND starts_at = ?').run(SCRIM_GAME, start);
		return 'ok';
	}).immediate();
}

export function stopQueuedAdvert(db: Db, sessionId: number, now: number): void {
	db.prepare(`UPDATE advert_queue SET status = 'cancelled', updated_at = ?
		WHERE session_id = ? AND status = 'queued'`).run(now, sessionId);
}

export function cancelBooking(
	db: Db, sessionId: number, now: number, acknowledgedAdvert = false
): BookingResult {
	return db.transaction((): BookingResult => {
		const claimed = db.prepare(`SELECT COALESCE(${ADVERT_MAY_BE_POSTED}, 0)
			FROM scrim_sessions s LEFT JOIN advert_queue a ON a.session_id = s.id
			WHERE s.game = ? AND s.id = ? AND s.status = 'confirmed' AND s.ends_at > ?`)
			.pluck().get(SCRIM_GAME, sessionId, now);
		if (claimed === undefined) return 'not_booked';
		if (claimed && !acknowledgedAdvert) return 'advert_claimed';
		db.prepare("UPDATE scrim_sessions SET status = 'cancelled', cancelled_at = ? WHERE id = ?")
			.run(now, sessionId);
		stopQueuedAdvert(db, sessionId, now);
		return 'ok';
	}).immediate();
}

function playingSessions(db: Db, discordId: string, now: number): Session[] {
	return db.prepare(`SELECT ${SESSION_COLUMNS} FROM scrim_sessions s
		JOIN session_players p ON p.session_id = s.id
		WHERE s.game = ? AND s.status = 'confirmed' AND s.ends_at > ?
			AND p.discord_id = ? AND p.status = 'playing'`).all(SCRIM_GAME, now, discordId) as Session[];
}

function recordBreak(db: Db, session: Session, now: number): void {
	const players = db.prepare(`SELECT role FROM session_players
		WHERE session_id = ? AND status = 'playing'`).all(session.id) as Pick<Player, 'role'>[];
	if (!fullTeam(players)) return;
	db.prepare(`INSERT INTO scrim_owner_events(kind, starts_at, session_id, created_at)
		VALUES ('team_broken', ?, ?, ?) ON CONFLICT DO NOTHING`).run(session.startsAt, session.id, now);
}

/** Call before the member cascade so the original confirmed lineup is still available. */
export function recordDeparture(db: Db, discordId: string, now: number): void {
	for (const session of playingSessions(db, discordId, now)) {
		recordBreak(db, session, now);
		stopQueuedAdvert(db, session.id, now);
	}
}

export function withdraw(db: Db, discordId: string, sessionId: number, now: number): BookingResult {
	return db.transaction((): BookingResult => {
		const session = playingSessions(db, discordId, now).find(({ id }) => id === sessionId);
		if (!session) return 'not_booked';
		recordBreak(db, session, now);
		db.prepare(`UPDATE session_players SET status = 'withdrawn', updated_at = ?
			WHERE session_id = ? AND discord_id = ?`).run(now, sessionId, discordId);
		stopQueuedAdvert(db, sessionId, now);
		return 'ok';
	}).immediate();
}

export function memberBookings(db: Db, discordId: string, now: number) {
	return db.prepare(`SELECT s.id, s.starts_at AS startsAt, s.ends_at AS endsAt, s.status,
		p.role, p.status AS playerStatus
		FROM scrim_sessions s JOIN session_players p ON p.session_id = s.id
		WHERE s.game = ? AND p.discord_id = ? AND s.ends_at > ? ORDER BY s.starts_at, s.id
	`).all(SCRIM_GAME, discordId, now) as
		(Omit<Session, 'opponentUrl'> & { role: Player['role']; playerStatus: SessionPlayer['status'] })[];
}

export function publicBookings(db: Db, now: number) {
	return db.prepare(`SELECT ${SESSION_COLUMNS}, p.role FROM scrim_sessions s
		LEFT JOIN session_players p ON p.session_id = s.id AND p.status = 'playing'
		WHERE s.game = ? AND s.status = 'confirmed' AND s.ends_at > ? ORDER BY s.starts_at
	`).all(SCRIM_GAME, now) as (Session & { role: Player['role'] | null })[];
}

export function ownerBookings(db: Db, now: number): OwnerSession[] {
	const sessions = db.prepare(`SELECT ${SESSION_COLUMNS}, a.status AS advertStatus,
		COALESCE(${ADVERT_MAY_BE_POSTED}, 0) AS advertMayBePosted, a.destination_guild_id AS advertGuildId,
		a.destination_channel_id AS advertChannelId, a.message_id AS advertMessageId
		FROM scrim_sessions s LEFT JOIN advert_queue a ON a.session_id = s.id
		WHERE s.game = ? AND (s.ends_at > ? OR (s.status = 'cancelled' AND ${ADVERT_MAY_BE_POSTED}))
		ORDER BY s.starts_at, s.id
	`).all(SCRIM_GAME, now) as (Omit<OwnerSession, 'players' | 'advertMayBePosted'> & {
		advertMayBePosted: number;
	})[];
	const roster = db.prepare(`SELECT m.discord_id AS discordId, m.display_name AS displayName,
		p.role, p.status FROM session_players p JOIN members m USING (discord_id)
		WHERE p.session_id = ? ORDER BY m.display_name, m.discord_id`);
	return sessions.map((session) => ({
		...session,
		advertMayBePosted: Boolean(session.advertMayBePosted),
		players: roster.all(session.id) as SessionPlayer[]
	}));
}
