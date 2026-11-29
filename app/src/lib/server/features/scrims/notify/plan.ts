/**
 * Decides who gets a DM about which team's scrim time. One row per member, team and time,
 * ever: what the DM says is worked out when it is delivered. Database only.
 */
import { isCandidateStart, SESSION_SECONDS } from '../../../../scrims.ts';
import type { Db } from '../../../db/index.ts';
import { opponentAudience } from '../booking.ts';
import { opponentSnapshot } from '../opponents.ts';

export const scrimSubject = (guildId: string, start: number) => `scrim:${guildId}:${start}`;
/** Reads back the team and start time of a subject. */
export const SCRIM_SUBJECT = /^scrim:(\d+):(\d+)$/;

function addRow(db: Db, discordId: string, guildId: string, start: number, now: number): void {
	db.prepare(
		`INSERT INTO notifications(discord_id, subject, status, expires_at, updated_at)
		VALUES (?, ?, 'pending', ?, ?) ON CONFLICT DO NOTHING`
	).run(discordId, scrimSubject(guildId, start), start + SESSION_SECONDS, now);
}

/**
 * Is the member already taken up, with any team, at a time that overlaps this one? One long
 * advert covers many half-hour starts; without this, each would send its own DM.
 */
function busy(db: Db, discordId: string, start: number, offered: (start: number) => boolean): boolean {
	const window = {
		discordId,
		after: start - SESSION_SECONDS,
		before: start + SESSION_SECONDS
	};
	const committed = db
		.prepare(
			`SELECT 1 FROM host_votes WHERE discord_id = @discordId
				AND starts_at > @after AND starts_at < @before
			UNION ALL
			SELECT 1 FROM session_players p JOIN scrim_sessions s ON s.id = p.session_id
			WHERE p.discord_id = @discordId AND p.status = 'playing'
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
		.all(window) as number[];
	// A DM about a time whose advert has gone no longer offers anything.
	return told.some(offered);
}

/** "Opponent found": each advert is considered once for every team time it newly covers. */
function announceOpponents(db: Db, now: number): void {
	db.prepare('DELETE FROM scrim_advert_seen WHERE starts_at <= ?').run(now);
	const adverts = opponentSnapshot(db, now);
	const see = db.prepare(
		`INSERT INTO scrim_advert_seen(guild_id, starts_at, message_id) VALUES (?, ?, ?)
		ON CONFLICT DO NOTHING`
	);
	const teams = db
		.prepare(
			'SELECT guild_id FROM teams WHERE inactive_since IS NULL ORDER BY created_at, guild_id'
		)
		.pluck()
		.all() as string[];
	// Earliest first, so the first of several overlapping times is the one announced.
	const starts = [...adverts.keys()].filter((start) => isCandidateStart(start, now)).sort((a, b) => a - b);
	for (const start of starts) {
		for (const guildId of teams) {
			let fresh = false;
			for (const { messageId } of adverts.get(start)!) {
				if (see.run(guildId, start, messageId).changes) fresh = true;
			}
			if (!fresh) continue;
			for (const discordId of opponentAudience(db, guildId, start, now)?.discordIds ?? []) {
				if (!busy(db, discordId, start, (other) => adverts.has(other))) {
					addRow(db, discordId, guildId, start, now);
				}
			}
		}
	}
}

/** Everyone on the roster of an upcoming booking hears about it. */
function includePlayers(db: Db, now: number): void {
	const players = db
		.prepare(
			`SELECT p.discord_id AS discordId, s.guild_id AS guildId, s.starts_at AS startsAt
			FROM session_players p JOIN scrim_sessions s ON s.id = p.session_id
			WHERE s.ends_at > ? AND p.status = 'playing'`
		)
		.all(now) as { discordId: string; guildId: string; startsAt: number }[];
	for (const { discordId, guildId, startsAt } of players) {
		addRow(db, discordId, guildId, startsAt, now);
	}
}

export function planNotifications(
	db: Db,
	{ now, opponentAlerts = true }: { now: number; opponentAlerts?: boolean }
): void {
	db.transaction(() => {
		if (opponentAlerts) announceOpponents(db, now);
		includePlayers(db, now);
	}).immediate();
}
