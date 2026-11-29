import { SCRIM_GAME, SCRIM_ROLES, SESSION_SECONDS, SLOT_SECONDS, type ScrimRole } from '../src/lib/scrims.ts';
import type { Block } from '../src/lib/availability.ts';
import type { Db } from '../src/lib/server/db/index.ts';
import { lineupKey, setVote } from '../src/lib/server/features/scrims/booking.ts';
import { volunteersAt } from '../src/lib/server/features/scrims/eligibility.ts';
import { selectLineup } from '../src/lib/server/features/scrims/lineup.ts';
import { saveProfile } from '../src/lib/server/profiles/store.ts';
import { upsertMember } from '../src/lib/server/web/members.ts';

export const NOW = Date.parse('2026-11-28T18:00:00Z') / 1000;
export const START = NOW + SLOT_SECONDS;
export const GUILD = '200000000000000001';
export const OTHER_GUILD = '200000000000000002';
export const MANAGER = '100000000000000099';
export const playerId = (index: number) => String(100000000000000000n + BigInt(index));

export type Tier = 'tryout' | 'member' | 'manager';

export function addTeam(db: Db, guildId = GUILD) {
	db.prepare(
		`INSERT INTO teams(guild_id, game, name, rank_min, rank_max, invite_code, created_by, created_at)
		VALUES (?, ?, 'Team', 'Diamond I', 'Grandmaster III', ?, ?, ?) ON CONFLICT DO NOTHING`
	).run(guildId, SCRIM_GAME, `invite-${guildId}`, MANAGER, NOW);
	return guildId;
}

export function joinTeam(db: Db, discordId: string, tier: Tier = 'member', guildId = GUILD) {
	addTeam(db, guildId);
	db.prepare(
		'INSERT INTO team_members(guild_id, discord_id, tier, joined_at) VALUES (?, ?, ?, ?)'
	).run(guildId, discordId, tier, NOW);
}

export function addPlayer(db: Db, index: number, options: {
	bestRole?: ScrimRole;
	secondRole?: ScrimRole;
	availability?: Block[];
	/** Null leaves the player off the team. */
	tier?: Tier | null;
	guildId?: string;
} = {}) {
	const { tier = 'member', guildId = GUILD } = options;
	const id = playerId(index);
	upsertMember(db, { id, username: `player${index}`, displayName: `Player ${index}`, avatar: null }, NOW);
	saveProfile(db, {
		discordId: id,
		game: SCRIM_GAME,
		input: {
			account: { uid: String(index), name: `Account ${index}` },
			timeZone: 'UTC',
			bestRole: options.bestRole ?? 'vanguard',
			secondRole: options.secondRole ?? null,
			availability: options.availability ?? [{ day: 5, start: 18 * 60, end: 22 * 60 }],
			answers: {}
		}
	}, NOW);
	addTeam(db, guildId);
	if (tier) joinTeam(db, id, tier, guildId);
	return id;
}

export function readyTeam(db: Db, start = START, guildId = GUILD) {
	const ids = Array.from({ length: 6 }, (_, index) =>
		addPlayer(db, index + 1, { bestRole: SCRIM_ROLES[Math.floor(index / 2)], guildId })
	);
	for (const id of ids) setVote(db, guildId, id, start, true, NOW);
	return ids;
}

export const currentKey = (db: Db, start = START, guildId = GUILD) =>
	lineupKey(selectLineup(volunteersAt(db, guildId, start)));

export function addOffer(db: Db, messageId: string, start = START, end: number | null = start + SESSION_SECONDS, options: {
	url?: string;
	position?: number;
	author?: string;
	ranks?: [minimum: string, maximum: string];
} = {}) {
	const url = options.url ?? `https://discord.com/channels/10/11/${messageId}`;
	const [minimum, maximum] = options.ranks ?? ['Diamond', 'Grandmaster'];
	db.prepare(`INSERT OR IGNORE INTO feed_messages
		(message_id, channel_id, guild_id, author_id, created_at, content, url, updated_at)
		VALUES (?, '11', '10', ?, ?, 'LFS', ?, ?)`)
		.run(messageId, options.author ?? '12', NOW, url, NOW);
	db.prepare(`INSERT INTO feed_offers
		(message_id, position, rank_minimum, rank_maximum, starts_at, ends_at)
		VALUES (?, ?, ?, ?, ?, ?)`)
		.run(messageId, options.position ?? 0, minimum, maximum, start, end);
	return url;
}
