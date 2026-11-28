/** Each team's votes and confirmed scrims. Every function acts for one team only. */
import { createHash } from 'node:crypto';
import { HORIZON_SECONDS, SESSION_SECONDS, isCandidateStart } from '../../../scrims.ts';
import type { Db } from '../../db/index.ts';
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
	opponentId: string | null;
};
export type SessionPlayer = Player & { status: 'playing' | 'withdrawn' };
export type TeamSession = Session & { players: SessionPlayer[] };

const SESSION_COLUMNS = `s.id, s.starts_at AS startsAt, s.ends_at AS endsAt,
	s.status, s.opponent_discord_id AS opponentId`;

export function confirmedAt(db: Db, guildId: string, start: number): Session | undefined {
	return db.prepare(`SELECT ${SESSION_COLUMNS} FROM scrim_sessions s
		WHERE s.guild_id = ? AND s.starts_at = ? AND s.status = 'confirmed'`)
		.get(guildId, start) as Session | undefined;
}

export function votedStarts(db: Db, guildId: string, now: number): number[] {
	return db.prepare(`SELECT DISTINCT starts_at FROM host_votes
		WHERE guild_id = ? AND starts_at > ? AND starts_at < ? ORDER BY starts_at`)
		.pluck().all(guildId, now, now + HORIZON_SECONDS) as number[];
}

export function setVote(
	db: Db, guildId: string, discordId: string, start: number, join: boolean, now: number
): BookingResult {
	return db.transaction((): BookingResult => {
		if (!isCandidateStart(start, now)) return 'invalid_time';
		if (confirmedAt(db, guildId, start)) return 'booked';
		if (!join) {
			db.prepare('DELETE FROM host_votes WHERE guild_id = ? AND starts_at = ? AND discord_id = ?')
				.run(guildId, start, discordId);
			return 'ok';
		}
		if (!eligibleMember(db, guildId, discordId)) return 'ineligible';
		db.prepare(`INSERT INTO host_votes(guild_id, starts_at, discord_id, created_at)
			VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING`).run(guildId, start, discordId, now);
		return 'ok';
	}).immediate();
}

/** Who to tell about an opponent advert newly attached to this team's time. */
export function opponentAudience(db: Db, guildId: string, start: number, now: number) {
	if (!isCandidateStart(start, now) || confirmedAt(db, guildId, start) ||
		!opponentSnapshot(db, now).has(start)) return null;
	const lineup = selectLineup(volunteersAt(db, guildId, start));
	if (fullTeam(lineup)) return null;
	return { filled: lineup.length, discordIds: availableNonJoiners(db, guildId, start, now) };
}

/** The caller checks that `by` may confirm for this team. */
export function confirmBooking(
	db: Db, guildId: string, by: string, start: number, expectedLineup: string, now: number,
	opponentId: string | null = null
): BookingResult {
	return db.transaction((): BookingResult => {
		if (!isCandidateStart(start, now)) return 'invalid_time';
		if (confirmedAt(db, guildId, start)) return 'booked';
		const lineup = selectLineup(volunteersAt(db, guildId, start));
		if (!fullTeam(lineup)) return 'not_ready';
		if (lineupKey(lineup) !== expectedLineup) return 'lineup_changed';

		const { lastInsertRowid: sessionId } = db.prepare(`
			INSERT INTO scrim_sessions(guild_id, starts_at, ends_at, status, confirmed_by, confirmed_at,
				opponent_discord_id) VALUES (?, ?, ?, 'confirmed', ?, ?, ?)
		`).run(guildId, start, start + SESSION_SECONDS, by, now, opponentId);
		const insert = db.prepare(`INSERT INTO session_players(session_id, discord_id, role,
			status, updated_at) VALUES (?, ?, ?, 'playing', ?)`);
		for (const { discordId, role } of lineup) insert.run(sessionId, discordId, role, now);
		db.prepare('DELETE FROM host_votes WHERE guild_id = ? AND starts_at = ?').run(guildId, start);
		return 'ok';
	}).immediate();
}

export function cancelBooking(db: Db, guildId: string, sessionId: number, now: number): BookingResult {
	const cancelled = db.prepare(`UPDATE scrim_sessions SET status = 'cancelled', cancelled_at = ?
		WHERE guild_id = ? AND id = ? AND status = 'confirmed' AND ends_at > ?`)
		.run(now, guildId, sessionId, now);
	return cancelled.changes ? 'ok' : 'not_booked';
}

export function withdraw(
	db: Db, guildId: string, discordId: string, sessionId: number, now: number
): BookingResult {
	const changed = db.prepare(`UPDATE session_players SET status = 'withdrawn', updated_at = @now
		WHERE session_id = @sessionId AND discord_id = @discordId AND status = 'playing'
			AND EXISTS (SELECT 1 FROM scrim_sessions s WHERE s.id = @sessionId
				AND s.guild_id = @guildId AND s.status = 'confirmed' AND s.ends_at > @now)`)
		.run({ guildId, discordId, sessionId, now });
	return changed.changes ? 'ok' : 'not_booked';
}

export function memberBookings(db: Db, guildId: string, discordId: string, now: number) {
	return db.prepare(`SELECT s.id, s.starts_at AS startsAt, s.ends_at AS endsAt, s.status,
		p.role, p.status AS playerStatus
		FROM scrim_sessions s JOIN session_players p ON p.session_id = s.id
		WHERE s.guild_id = ? AND p.discord_id = ? AND s.ends_at > ? ORDER BY s.starts_at, s.id
	`).all(guildId, discordId, now) as
		(Omit<Session, 'opponentId'> & { role: Player['role']; playerStatus: SessionPlayer['status'] })[];
}

export function publicBookings(db: Db, guildId: string, now: number) {
	return db.prepare(`SELECT ${SESSION_COLUMNS}, p.role FROM scrim_sessions s
		LEFT JOIN session_players p ON p.session_id = s.id AND p.status = 'playing'
		WHERE s.guild_id = ? AND s.status = 'confirmed' AND s.ends_at > ? ORDER BY s.starts_at
	`).all(guildId, now) as (Session & { role: Player['role'] | null })[];
}

/** The team's scrims that have not ended, with their rosters. */
export function teamBookings(db: Db, guildId: string, now: number): TeamSession[] {
	const sessions = db.prepare(`SELECT ${SESSION_COLUMNS} FROM scrim_sessions s
		WHERE s.guild_id = ? AND s.ends_at > ? ORDER BY s.starts_at, s.id`)
		.all(guildId, now) as Session[];
	const roster = db.prepare(`SELECT m.discord_id AS discordId, m.display_name AS displayName,
		p.role, p.status FROM session_players p JOIN members m USING (discord_id)
		WHERE p.session_id = ? ORDER BY m.display_name, m.discord_id`);
	return sessions.map((session) => ({ ...session, players: roster.all(session.id) as SessionPlayer[] }));
}
