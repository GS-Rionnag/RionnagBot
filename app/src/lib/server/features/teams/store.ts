/**
 * Teams, their members and their log lines. One server is one team. The database is the record of
 * who is on a team and at which tier; Discord roles mirror it (see sync.ts).
 */
import { randomBytes } from 'node:crypto';
import { isRankRange } from '../../../ranks.ts';
import type { Db } from '../../db/index.ts';

/** Lowest first. */
export const TIERS = ['tryout', 'member', 'manager'] as const;
export type Tier = (typeof TIERS)[number];
export const TIER_LABELS = {
	tryout: 'Tryout',
	member: 'Member',
	manager: 'Manager'
} satisfies Record<Tier, string>;

/** `blocked` outlives removal: `inactiveSince` says whether the bot is still in the server. */
export type TeamStatus = 'active' | 'inactive' | 'blocked';

/** What `/setup` made in the server. All IDs, so renaming is free. */
export interface TeamResources {
	discordInviteUrl: string | null;
	managerRoleId: string | null;
	memberRoleId: string | null;
	tryoutRoleId: string | null;
	categoryId: string | null;
	logChannelId: string | null;
	chatChannelId: string | null;
	forumChannelId: string | null;
	webhookId: string | null;
	/** Secret: never show or log it. */
	webhookToken: string | null;
}

export interface Team extends TeamResources {
	guildId: string;
	game: string;
	/** The server's name. */
	name: string;
	status: TeamStatus;
	rankMin: string;
	rankMax: string;
	inviteCode: string;
	createdBy: string;
	createdAt: number;
	/** When the bot left the server. Null while it is there. */
	inactiveSince: number | null;
}

export type TeamInput = Pick<
	Team,
	'guildId' | 'game' | 'name' | 'rankMin' | 'rankMax' | 'createdBy'
> &
	Partial<TeamResources>;

export interface TeamMember {
	discordId: string;
	username: string;
	displayName: string;
	avatarHash: string | null;
	tier: Tier;
	joinedAt: number;
}

export type Membership = Pick<Team, 'guildId' | 'name' | 'game' | 'status' | 'inactiveSince'> & {
	tier: Tier;
};

export type TierChange = 'joined' | 'promoted' | 'demoted' | 'unchanged';

/** A team keeps at least one Manager while any member could be one. */
export class LastManagerError extends Error {
	override name = 'LastManagerError';
	constructor() {
		super('This is the team’s only Manager.');
	}
}

const RESOURCE_COLUMNS = {
	discordInviteUrl: 'discord_invite_url',
	managerRoleId: 'manager_role_id',
	memberRoleId: 'member_role_id',
	tryoutRoleId: 'tryout_role_id',
	categoryId: 'category_id',
	logChannelId: 'log_channel_id',
	chatChannelId: 'chat_channel_id',
	forumChannelId: 'forum_channel_id',
	webhookId: 'webhook_id',
	webhookToken: 'webhook_token'
} satisfies Record<keyof TeamResources, string>;

const RESOURCES = Object.keys(RESOURCE_COLUMNS) as (keyof TeamResources)[];

const TEAM_COLUMNS = [
	'guild_id AS guildId',
	'game',
	'name',
	'status',
	'rank_min AS rankMin',
	'rank_max AS rankMax',
	'invite_code AS inviteCode',
	'created_by AS createdBy',
	'created_at AS createdAt',
	'inactive_since AS inactiveSince',
	...RESOURCES.map((key) => `${RESOURCE_COLUMNS[key]} AS ${key}`)
].join(', ');

/** 16 URL-safe characters. */
const newInviteCode = () => randomBytes(12).toString('base64url');

const mention = (userId: string) => `<@${userId}>`;
const byWhom = (by: string | null | undefined, userId: string) =>
	by && by !== userId ? ` by ${mention(by)}` : '';

function checkRange(minimum: string, maximum: string): void {
	if (!isRankRange(minimum, maximum)) {
		throw new RangeError('Pick two known ranks, with the lowest first.');
	}
}

const unixNow = () => Math.floor(Date.now() / 1000);

export function createTeamStore(db: Db, now: () => number = unixNow) {
	const get = (guildId: string): Team | null =>
		(db.prepare(`SELECT ${TEAM_COLUMNS} FROM teams WHERE guild_id = ?`).get(guildId) as
			| Team
			| undefined) ?? null;

	const tierOf = (guildId: string, userId: string): Tier | null =>
		(db
			.prepare('SELECT tier FROM team_members WHERE guild_id = ? AND discord_id = ?')
			.pluck()
			.get(guildId, userId) as Tier | undefined) ?? null;

	/** One line for the team's log channel, posted later by the log poster. */
	function log(guildId: string, text: string): void {
		db.prepare('INSERT INTO team_log(guild_id, text, created_at) VALUES(?, ?, ?)').run(
			guildId,
			text,
			now()
		);
	}

	/** A log line that is not repeated within the hour, for a fault many events can find. */
	function logOnce(guildId: string, text: string): void {
		const recent = db
			.prepare('SELECT 1 FROM team_log WHERE guild_id = ? AND text = ? AND created_at > ?')
			.get(guildId, text, now() - 3600);
		if (!recent) log(guildId, text);
	}

	const isLastManager = (guildId: string, userId: string) =>
		tierOf(guildId, userId) === 'manager' &&
		db
			.prepare("SELECT COUNT(*) FROM team_members WHERE guild_id = ? AND tier = 'manager'")
			.pluck()
			.get(guildId) === 1;

	function saveResources(guildId: string, resources: Partial<TeamResources>): void {
		for (const key of RESOURCES) {
			if (resources[key] === undefined) continue;
			db.prepare(`UPDATE teams SET ${RESOURCE_COLUMNS[key]} = ? WHERE guild_id = ?`).run(
				resources[key],
				guildId
			);
		}
	}

	return {
		get,
		tierOf,
		log,
		logOnce,
		saveResources,

		/** Creates the team or updates it. The invite code, founder and status never change here. */
		upsert(team: TeamInput): Team {
			checkRange(team.rankMin, team.rankMax);
			return db
				.transaction((): Team => {
					db.prepare(
						`INSERT INTO teams(guild_id, game, name, rank_min, rank_max, invite_code,
							created_by, created_at)
						VALUES(@guildId, @game, @name, @rankMin, @rankMax, @inviteCode, @createdBy, @now)
						ON CONFLICT(guild_id) DO UPDATE SET game=excluded.game, name=excluded.name,
							rank_min=excluded.rank_min, rank_max=excluded.rank_max`
					).run({
						guildId: team.guildId,
						game: team.game,
						name: team.name,
						rankMin: team.rankMin,
						rankMax: team.rankMax,
						createdBy: team.createdBy,
						inviteCode: newInviteCode(),
						now: now()
					});
					saveResources(team.guildId, team);
					return get(team.guildId)!;
				})
				.immediate();
		},

		rename(guildId: string, name: string): void {
			db.prepare('UPDATE teams SET name = ? WHERE guild_id = ?').run(name, guildId);
		},

		setRange(guildId: string, minimum: string, maximum: string): void {
			checkRange(minimum, maximum);
			db.prepare('UPDATE teams SET rank_min = ?, rank_max = ? WHERE guild_id = ?').run(
				minimum,
				maximum,
				guildId
			);
		},

		resetInvite(guildId: string): string {
			const code = newInviteCode();
			db.prepare('UPDATE teams SET invite_code = ? WHERE guild_id = ?').run(code, guildId);
			return code;
		},

		/** Every team, by name, including ones the bot has left. */
		all(): Team[] {
			return db
				.prepare(`SELECT ${TEAM_COLUMNS} FROM teams ORDER BY name COLLATE NOCASE, guild_id`)
				.all() as Team[];
		},

		/** The team a person may join with this code. Null while the bot is out of the server. */
		byInvite(code: string): Team | null {
			return (
				(db
					.prepare(
						`SELECT ${TEAM_COLUMNS} FROM teams
						WHERE invite_code = ? AND inactive_since IS NULL`
					)
					.get(code) as Team | undefined) ?? null
			);
		},

		/** The bot is back in the server. */
		restore(guildId: string): void {
			db.prepare(
				`UPDATE teams SET inactive_since = NULL,
					status = CASE status WHEN 'blocked' THEN 'blocked' ELSE 'active' END
				WHERE guild_id = ?`
			).run(guildId);
		},

		setBlocked(guildId: string, blocked: boolean): void {
			const status = blocked
				? "'blocked'"
				: "CASE WHEN inactive_since IS NULL THEN 'active' ELSE 'inactive' END";
			db.prepare(`UPDATE teams SET status = ${status} WHERE guild_id = ?`).run(guildId);
		},

		/** Managers first, then by name. */
		members(guildId: string): TeamMember[] {
			return db
				.prepare(
					`SELECT m.discord_id AS discordId, m.username, m.display_name AS displayName,
						m.avatar_hash AS avatarHash, t.tier, t.joined_at AS joinedAt
					FROM team_members t JOIN members m USING (discord_id)
					WHERE t.guild_id = ?
					ORDER BY CASE t.tier WHEN 'manager' THEN 0 WHEN 'member' THEN 1 ELSE 2 END,
						m.display_name COLLATE NOCASE, m.discord_id`
				)
				.all(guildId) as TeamMember[];
		},

		/** Every team this person is on, including ones the bot has left. */
		teamsOf(userId: string): Membership[] {
			return db
				.prepare(
					`SELECT t.guild_id AS guildId, t.name, t.game, t.status,
						t.inactive_since AS inactiveSince, m.tier
					FROM team_members m JOIN teams t USING (guild_id)
					WHERE m.discord_id = ? ORDER BY t.name COLLATE NOCASE, t.guild_id`
				)
				.all(userId) as Membership[];
		},

		/**
		 * Sets a tier, adding the person if needed. They must already be in `members`.
		 * `by` is who decided, when it was someone on the site.
		 */
		setTier(guildId: string, userId: string, tier: Tier, by: string | null): TierChange {
			return db
				.transaction((): TierChange => {
					const before = tierOf(guildId, userId);
					if (before === tier) return 'unchanged';
					if (!before) {
						db.prepare(
							`INSERT INTO team_members(guild_id, discord_id, tier, joined_at)
							VALUES(?, ?, ?, ?)`
						).run(guildId, userId, tier, now());
						log(guildId, `${mention(userId)} joined the team as ${TIER_LABELS[tier]}.`);
						return 'joined';
					}
					if (isLastManager(guildId, userId)) throw new LastManagerError();
					db.prepare(
						'UPDATE team_members SET tier = ? WHERE guild_id = ? AND discord_id = ?'
					).run(tier, guildId, userId);
					const up = TIERS.indexOf(tier) > TIERS.indexOf(before);
					log(
						guildId,
						`${mention(userId)} was ${up ? 'promoted' : 'demoted'} to ${TIER_LABELS[tier]}` +
							`${byWhom(by, userId)}.`
					);
					return up ? 'promoted' : 'demoted';
				})
				.immediate();
		},

		/**
		 * Takes someone off a team, with their open votes. Their profile stays. `force` is for
		 * departures that cannot be refused: they left the server or deleted their account. A
		 * team the bot has left no longer needs to keep its last Manager.
		 */
		removeMember(
			guildId: string,
			userId: string,
			{ by = null, force = false }: { by?: string | null; force?: boolean } = {}
		): boolean {
			return db
				.transaction((): boolean => {
					if (!tierOf(guildId, userId)) return false;
					const last = isLastManager(guildId, userId);
					if (last && !force && get(guildId)!.inactiveSince === null) {
						throw new LastManagerError();
					}
					db.prepare('DELETE FROM team_members WHERE guild_id = ? AND discord_id = ?').run(
						guildId,
						userId
					);
					db.prepare('DELETE FROM host_votes WHERE guild_id = ? AND discord_id = ?').run(
						guildId,
						userId
					);
					const who = byWhom(by, userId);
					log(
						guildId,
						who
							? `${mention(userId)} was removed from the team${who}.`
							: `${mention(userId)} left the team.`
					);
					if (last) log(guildId, 'The team has no Manager now. Run /setup to become one.');
					return true;
				})
				.immediate();
		}
	};
}

export type TeamStore = ReturnType<typeof createTeamStore>;
