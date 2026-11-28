/**
 * Decides who gets a DM about which scrim time. One row per member and time, ever: what the
 * DM says is worked out when it is delivered. Database only.
 */
import { isCandidateStart, SCRIM_GAME, SESSION_SECONDS } from '../../../../scrims.ts';
import type { Db } from '../../../db/index.ts';
import { opponentAudience } from '../scrims/booking.ts';
import { volunteersAt } from '../scrims/eligibility.ts';
import { fullTeam, selectLineup, type Player } from '../scrims/lineup.ts';
import { opponentSnapshot } from '../scrims/opponents.ts';

export const scrimSubject = (start: number) => `scrim:${start}`;

function addRow(db: Db, discordId: string, start: number, now: number): void {
	db.prepare(
		`INSERT INTO notifications(discord_id, subject, status, expires_at, updated_at)
		VALUES (?, ?, 'pending', ?, ?) ON CONFLICT DO NOTHING`
	).run(discordId, scrimSubject(start), start + SESSION_SECONDS, now);
}

/**
 * Is the member already taken up with a time that overlaps this one? One long advert covers
 * many half-hour starts; without this, each would send its own DM.
 */
function busy(db: Db, discordId: string, start: number, offered: (start: number) => boolean): boolean {
	const window = {
		discordId,
		game: SCRIM_GAME,
		after: start - SESSION_SECONDS,
		before: start + SESSION_SECONDS
	};
	const committed = db
		.prepare(
			`SELECT 1 FROM host_votes WHERE game = @game AND discord_id = @discordId
				AND starts_at > @after AND starts_at < @before
			UNION ALL
			SELECT 1 FROM session_players p JOIN scrim_sessions s ON s.id = p.session_id
			WHERE s.game = @game AND p.discord_id = @discordId AND p.status = 'playing'
				AND s.status = 'confirmed' AND s.starts_at > @after AND s.starts_at < @before`
		)
		.get(window);
	if (committed) return true;
	const told = db
		.prepare(
			`SELECT expires_at - ${SESSION_SECONDS} FROM notifications
			WHERE discord_id = @discordId AND subject LIKE 'scrim:%'
				AND expires_at - ${SESSION_SECONDS} > @after AND expires_at - ${SESSION_SECONDS} < @before`
		)
		.pluck()
		.all({ discordId, after: window.after, before: window.before }) as number[];
	// A DM about a time whose advert has gone no longer offers anything.
	return told.some(offered);
}

/** "Opponent found": each advert is considered once for every time it newly covers. */
function announceOpponents(db: Db, now: number): void {
	db.prepare('DELETE FROM scrim_advert_seen WHERE starts_at <= ?').run(now);
	const adverts = opponentSnapshot(db, now);
	const see = db.prepare(
		'INSERT INTO scrim_advert_seen(starts_at, message_id) VALUES (?, ?) ON CONFLICT DO NOTHING'
	);
	// Earliest first, so the first of several overlapping times is the one announced.
	const starts = [...adverts.keys()].filter((start) => isCandidateStart(start, now)).sort((a, b) => a - b);
	for (const start of starts) {
		let fresh = false;
		for (const { messageId } of adverts.get(start)!) {
			if (see.run(start, messageId).changes) fresh = true;
		}
		if (!fresh) continue;
		for (const discordId of opponentAudience(db, start, now)?.discordIds ?? []) {
			if (!busy(db, discordId, start, (other) => adverts.has(other))) {
				addRow(db, discordId, start, now);
			}
		}
	}
}

/** Everyone on the roster of an upcoming booking hears about it. */
function includePlayers(db: Db, now: number): void {
	const players = db
		.prepare(
			`SELECT p.discord_id AS discordId, s.starts_at AS startsAt
			FROM session_players p JOIN scrim_sessions s ON s.id = p.session_id
			WHERE s.game = ? AND s.ends_at > ? AND p.status = 'playing'`
		)
		.all(SCRIM_GAME, now) as { discordId: string; startsAt: number }[];
	for (const { discordId, startsAt } of players) addRow(db, discordId, startsAt, now);
}

/** The owner's notices come from the events G4 records; stale ones are skipped, not dropped. */
function includeOwner(db: Db, ownerId: string, now: number): void {
	const starts = new Set<number>();
	const ready = db
		.prepare(
			`SELECT e.starts_at FROM scrim_owner_events e
			WHERE e.kind = 'ready' AND e.starts_at > ? AND NOT EXISTS (
				SELECT 1 FROM scrim_sessions s WHERE s.game = ? AND s.starts_at = e.starts_at
					AND s.status = 'confirmed')`
		)
		.pluck()
		.all(now, SCRIM_GAME) as number[];
	for (const start of ready) {
		if (fullTeam(selectLineup(volunteersAt(db, start)))) starts.add(start);
	}
	const broken = db
		.prepare(
			`SELECT s.id, s.starts_at AS startsAt FROM scrim_owner_events e
			JOIN scrim_sessions s ON s.id = e.session_id
			WHERE e.kind = 'team_broken' AND s.status = 'confirmed' AND s.ends_at > ?`
		)
		.all(now) as { id: number; startsAt: number }[];
	const playing = db.prepare(
		"SELECT role FROM session_players WHERE session_id = ? AND status = 'playing'"
	);
	for (const { id, startsAt } of broken) {
		if (!fullTeam(playing.all(id) as Pick<Player, 'role'>[])) starts.add(startsAt);
	}
	if (!starts.size) return;
	// DMs hang off a member row; the owner may not have logged in to the site yet.
	db.prepare(
		`INSERT INTO members(discord_id, username, display_name, created_at, updated_at)
		VALUES (?, 'owner', 'Server owner', ?, ?) ON CONFLICT DO NOTHING`
	).run(ownerId, now, now);
	for (const start of starts) addRow(db, ownerId, start, now);
}

export function planNotifications(db: Db, options: { now: number; ownerId: string | null }): void {
	const { now, ownerId } = options;
	db.transaction(() => {
		announceOpponents(db, now);
		includePlayers(db, now);
		if (ownerId) includeOwner(db, ownerId, now);
	}).immediate();
}
