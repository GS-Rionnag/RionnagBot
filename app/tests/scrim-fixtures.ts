import { SCRIM_GAME, SCRIM_ROLES, SESSION_SECONDS, SLOT_SECONDS, type ScrimRole } from '../src/lib/scrims.ts';
import type { Block } from '../src/lib/availability.ts';
import type { Db } from '../src/lib/server/db/index.ts';
import { saveSignup, type ApplicationStatus } from '../src/lib/server/profiles/store.ts';
import { lineupKey, setVote } from '../src/lib/server/servers/rionnag/scrims/booking.ts';
import { volunteersAt } from '../src/lib/server/servers/rionnag/scrims/eligibility.ts';
import { selectLineup } from '../src/lib/server/servers/rionnag/scrims/lineup.ts';
import { upsertMember } from '../src/lib/server/web/members.ts';

export const NOW = Date.parse('2026-11-28T18:00:00Z') / 1000;
export const START = NOW + SLOT_SECONDS;
export const OWNER = '100000000000000099';
export const playerId = (index: number) => String(100000000000000000n + BigInt(index));

export function addPlayer(db: Db, index: number, options: {
	bestRole?: ScrimRole;
	secondRole?: ScrimRole;
	status?: ApplicationStatus;
	availability?: Block[];
} = {}) {
	const id = playerId(index);
	upsertMember(db, { id, username: `player${index}`, displayName: `Player ${index}`, avatar: null }, NOW);
	saveSignup(db, {
		discordId: id,
		game: SCRIM_GAME,
		expectedStatus: 'none',
		input: {
			account: { uid: String(index), name: `Account ${index}` },
			timeZone: 'UTC',
			bestRole: options.bestRole ?? 'vanguard',
			secondRole: options.secondRole ?? null,
			availability: options.availability ?? [{ day: 5, start: 18 * 60, end: 22 * 60 }],
			answers: {}
		}
	}, NOW);
	db.prepare('UPDATE applications SET status = ? WHERE discord_id = ?').run(options.status ?? 'accepted', id);
	return id;
}

export function readyTeam(db: Db, start = START) {
	const ids = Array.from({ length: 6 }, (_, index) =>
		addPlayer(db, index + 1, { bestRole: SCRIM_ROLES[Math.floor(index / 2)] })
	);
	for (const id of ids) setVote(db, id, start, true, NOW);
	return ids;
}

export const currentKey = (db: Db, start = START) => lineupKey(selectLineup(volunteersAt(db, start)));

export function addOffer(db: Db, messageId: string, start = START, end: number | null = start + SESSION_SECONDS, options: {
	url?: string;
	position?: number;
} = {}) {
	const url = options.url ?? `https://discord.com/channels/10/11/${messageId}`;
	db.prepare(`INSERT OR IGNORE INTO feed_messages
		(message_id, channel_id, guild_id, author_id, created_at, content, url, updated_at)
		VALUES (?, '11', '10', '12', ?, 'LFS', ?, ?)`).run(messageId, NOW, url, NOW);
	db.prepare(`INSERT INTO feed_offers
		(message_id, position, rank_minimum, rank_maximum, starts_at, ends_at)
		VALUES (?, ?, 'Diamond', 'Grandmaster', ?, ?)`).run(messageId, options.position ?? 0, start, end);
	return url;
}
