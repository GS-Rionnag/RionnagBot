/**
 * The times on the combined advert, across every team: which are listed, under which numbers,
 * and what the advert says. Database only. A number stays with its time while it is listed and
 * is not given out again for a day, so a reply to an older copy of the advert cannot point at
 * another team.
 */
import type { Db } from '../../db/index.ts';

export interface BoardItem {
	number: number;
	guildId: string;
	startsAt: number;
	endsAt: number;
	rankMin: string;
	rankMax: string;
}

export interface BoardOptions {
	itemsPerTeam?: number;
	/** How long a freed number stays unused. */
	numberHoldSeconds?: number;
	/** Writes a line in a team's log. */
	log?: (guildId: string, text: string) => void;
}

const ITEMS_PER_TEAM = 3;
const NUMBER_HOLD_SECONDS = 86_400;
/** Discord's limit for a message. */
const MESSAGE_LIMIT = 2000;

const HEADER = 'Looking for scrim(s):';
const FOOTER = "\n\nDM if you're interested";

/** The lowest number that is neither listed nor freed too recently. */
export function assignNumber(db: Db, now: number, holdSeconds = NUMBER_HOLD_SECONDS): number {
	const taken = new Set(
		db
			.prepare(
				`SELECT number FROM advert_items WHERE status = 'listed' OR removed_at > ?`
			)
			.pluck()
			.all(now - holdSeconds) as number[]
	);
	let number = 1;
	while (taken.has(number)) number++;
	return number;
}

const advertLine = ({ number, startsAt, rankMin, rankMax }: BoardItem) =>
	`\n${number}. <t:${startsAt}:F> <t:${startsAt}:R> (${rankMin} - ${rankMax})`;

/** The items one advert message has room for, soonest first: the latest are left out. */
export function fitting(items: readonly BoardItem[], maxChars = MESSAGE_LIMIT): BoardItem[] {
	let length = HEADER.length + FOOTER.length;
	const sorted = [...items].sort((a, b) => a.startsAt - b.startsAt || a.number - b.number);
	const full = sorted.findIndex((item) => (length += advertLine(item).length) > maxChars);
	return full < 0 ? sorted : sorted.slice(0, full);
}

/** The advert for these items, or null when there is nothing to advertise. */
export function renderAdvert(
	items: readonly BoardItem[],
	maxChars = MESSAGE_LIMIT
): string | null {
	const shown = fitting(items, maxChars);
	return shown.length ? HEADER + shown.map(advertLine).join('') + FOOTER : null;
}

const ITEM_COLUMNS = `i.number, i.guild_id AS guildId, i.starts_at AS startsAt,
	i.ends_at AS endsAt, i.rank_min AS rankMin, i.rank_max AS rankMax`;

export function createBoard(db: Db, options: BoardOptions = {}) {
	const { itemsPerTeam = ITEMS_PER_TEAM, numberHoldSeconds = NUMBER_HOLD_SECONDS } = options;

	/** Lines for a team the bot has left would be posted only if it returned, long after. */
	function log(guildId: string, text: string): void {
		const present = db
			.prepare('SELECT 1 FROM teams WHERE guild_id = ? AND inactive_since IS NULL')
			.get(guildId);
		if (present) options.log?.(guildId, text);
	}

	const listedAt = (guildId: string, startsAt: number) =>
		db
			.prepare(
				`SELECT ${ITEM_COLUMNS} FROM advert_items i
				WHERE i.guild_id = ? AND i.starts_at = ? AND i.status = 'listed'`
			)
			.get(guildId, startsAt) as BoardItem | undefined;

	function removeItem(guildId: string, startsAt: number, now: number): boolean {
		return db
			.transaction((): boolean => {
				const item = listedAt(guildId, startsAt);
				if (!item) return false;
				db.prepare(
					`UPDATE advert_items SET status = 'removed', removed_at = ?
					WHERE guild_id = ? AND starts_at = ? AND status = 'listed'`
				).run(now, guildId, startsAt);
				log(guildId, `Removed <t:${startsAt}:F> (#${item.number}) from the scrim advert.`);
				return true;
			})
			.immediate();
	}

	/** Takes off every time that has started. Returns how many. */
	function dropStarted(now: number): number {
		const started = db
			.prepare(
				`SELECT guild_id AS guildId, starts_at AS startsAt FROM advert_items
				WHERE status = 'listed' AND starts_at <= ? ORDER BY starts_at, number`
			)
			.all(now) as { guildId: string; startsAt: number }[];
		return started.filter(({ guildId, startsAt }) => removeItem(guildId, startsAt, now)).length;
	}

	return {
		removeItem,
		dropStarted,

		/** What the advert offers now: upcoming times of teams that are active, soonest first. */
		listed(now: number): BoardItem[] {
			return db
				.prepare(
					`SELECT ${ITEM_COLUMNS} FROM advert_items i JOIN teams t USING (guild_id)
					WHERE i.status = 'listed' AND i.starts_at > ?
						AND t.status = 'active' AND t.inactive_since IS NULL
					ORDER BY i.starts_at, i.number`
				)
				.all(now) as BoardItem[];
		},

		/**
		 * Lists a team's time, or returns it if it already is. Null when it cannot be: it has
		 * started, the team is not active, or the team has its full share listed.
		 */
		listItem(item: Omit<BoardItem, 'number'>, now: number): BoardItem | null {
			return db
				.transaction((): BoardItem | null => {
					dropStarted(now);
					const { guildId, startsAt, endsAt, rankMin, rankMax } = item;
					const active = db
						.prepare(
							`SELECT 1 FROM teams
							WHERE guild_id = ? AND status = 'active' AND inactive_since IS NULL`
						)
						.get(guildId);
					if (!active || startsAt <= now) return null;
					const existing = listedAt(guildId, startsAt);
					if (existing) return existing;
					const mine = db
						.prepare(
							`SELECT COUNT(*) FROM advert_items WHERE guild_id = ? AND status = 'listed'`
						)
						.pluck()
						.get(guildId) as number;
					if (mine >= itemsPerTeam) return null;
					const number = assignNumber(db, now, numberHoldSeconds);
					db.prepare(
						`INSERT INTO advert_items(number, guild_id, starts_at, ends_at, rank_min, rank_max,
							status, listed_at) VALUES (?, ?, ?, ?, ?, ?, 'listed', ?)`
					).run(number, guildId, startsAt, endsAt, rankMin, rankMax, now);
					log(guildId, `Added <t:${startsAt}:F> to the scrim advert as #${number}.`);
					return { number, guildId, startsAt, endsAt, rankMin, rankMax };
				})
				.immediate();
		},

		/** Takes all of a team's times off. Returns how many. */
		removeTeam(guildId: string, now: number): number {
			const starts = db
				.prepare(
					`SELECT starts_at FROM advert_items WHERE guild_id = ? AND status = 'listed'
					ORDER BY starts_at`
				)
				.pluck()
				.all(guildId) as number[];
			return starts.filter((startsAt) => removeItem(guildId, startsAt, now)).length;
		},

		/** Gives every listed time its team's current rank range. */
		refreshRanks(): void {
			db.prepare(
				`UPDATE advert_items SET rank_min = t.rank_min, rank_max = t.rank_max
				FROM teams t WHERE t.guild_id = advert_items.guild_id AND advert_items.status = 'listed'
					AND (advert_items.rank_min <> t.rank_min OR advert_items.rank_max <> t.rank_max)`
			).run();
		}
	};
}

export type Board = ReturnType<typeof createBoard>;
