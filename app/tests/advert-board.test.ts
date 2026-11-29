/** Which times are on the combined advert, under which numbers, and what the advert says. */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { SESSION_SECONDS } from '../src/lib/scrims.ts';
import {
	assignNumber, createBoard, renderAdvert, type Board, type BoardItem
} from '../src/lib/server/features/adverts/board.ts';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { createTeamStore } from '../src/lib/server/features/teams/store.ts';
import { addTeam, GUILD, NOW, OTHER_GUILD } from './scrim-fixtures.ts';

const THIRD = '200000000000000003';
const HOUR = 3600;
const DAY = 86400;

let db: Db;
let board: Board;

beforeEach(() => {
	db = openDatabase(':memory:');
	for (const guild of [GUILD, OTHER_GUILD, THIRD]) addTeam(db, guild);
	const store = createTeamStore(db, () => NOW);
	board = createBoard(db, { log: store.log });
});
afterEach(() => db.close());

const at = (hours: number) => NOW + hours * HOUR;
const item = (guildId: string, hours: number, ranks = ['Diamond I', 'Grandmaster III']) => ({
	guildId,
	startsAt: at(hours),
	endsAt: at(hours) + SESSION_SECONDS,
	rankMin: ranks[0],
	rankMax: ranks[1]
});
const list = (guildId: string, hours: number, now = NOW) =>
	board.listItem(item(guildId, hours), now);
const numbers = (now = NOW) => board.listed(now).map(({ number }) => number);
const lines = (guild = GUILD) =>
	db.prepare('SELECT text FROM team_log WHERE guild_id = ? ORDER BY id').pluck().all(guild);

describe('the advert text', () => {
	const entry = (number: number, hours: number, ranks?: string[]): BoardItem => ({
		number,
		...item(GUILD, hours, ranks)
	});

	test('is exactly one line per time, soonest first, with each time’s number', () => {
		expect(
			renderAdvert([entry(2, 30, ['Platinum II', 'Diamond I']), entry(1, 5)])
		).toBe(
			'Looking for scrim(s):\n' +
				`1. <t:${at(5)}:F> <t:${at(5)}:R> (Diamond I - Grandmaster III)\n` +
				`2. <t:${at(30)}:F> <t:${at(30)}:R> (Platinum II - Diamond I)\n` +
				'\n' +
				"DM if you're interested"
		);
		expect(renderAdvert([entry(7, 1), entry(3, 2)])!.split('\n')[1]).toMatch(/^7\. /);
	});

	test('is nothing at all when no time is listed', () => {
		expect(renderAdvert([])).toBeNull();
	});

	test('keeps the soonest times that fit in one message and never names a team', () => {
		const many = Array.from({ length: 80 }, (_, index) => entry(80 - index, 80 - index));
		const text = renderAdvert(many)!;
		expect(text.length).toBeLessThanOrEqual(2000);
		const rows = text.split('\n').slice(1, -2);
		expect(rows.length).toBeGreaterThan(20);
		expect(rows.length).toBeLessThan(80);
		expect(rows.map((row) => Number(row.split('.')[0]))).toEqual(
			rows.map((_, index) => index + 1)
		);
		expect(text.endsWith("\n\nDM if you're interested")).toBe(true);
		const longer = renderAdvert(many.slice(-(rows.length + 1)), 100_000)!;
		expect(longer.length).toBeGreaterThan(2000);
		expect(text).not.toContain(GUILD);
	});
});

describe('numbers', () => {
	test('are the lowest free one, and stay with their time', () => {
		expect(list(GUILD, 5)).toMatchObject({ number: 1, guildId: GUILD, startsAt: at(5) });
		expect(list(OTHER_GUILD, 2)).toMatchObject({ number: 2 });
		expect(list(THIRD, 1)).toMatchObject({ number: 3 });
		expect(numbers()).toEqual([3, 2, 1]);
		expect(list(GUILD, 5)).toMatchObject({ number: 1 });
		expect(numbers()).toHaveLength(3);
	});

	test('are not used again for a day after they are freed', () => {
		list(GUILD, 100);
		list(OTHER_GUILD, 101);
		list(THIRD, 102);
		expect(board.removeItem(OTHER_GUILD, at(101), NOW)).toBe(true);
		expect(board.removeItem(OTHER_GUILD, at(101), NOW)).toBe(false);
		expect(assignNumber(db, NOW + DAY - 1)).toBe(4);
		expect(list(OTHER_GUILD, 103, NOW + DAY - 1)).toMatchObject({ number: 4 });
		expect(assignNumber(db, NOW + DAY)).toBe(2);
		expect(list(OTHER_GUILD, 104, NOW + DAY)).toMatchObject({ number: 2 });
		expect(numbers(NOW + DAY)).toEqual([1, 3, 4, 2]);
	});

	test('can be held for as long as configured', () => {
		board = createBoard(db, { numberHoldSeconds: 10, log: () => {} });
		list(GUILD, 5);
		board.removeItem(GUILD, at(5), NOW);
		expect(list(GUILD, 6, NOW + 10)).toMatchObject({ number: 1 });
	});
});

describe('listing', () => {
	test('is limited to three times for each team', () => {
		for (const hours of [1, 2, 3]) expect(list(GUILD, hours)).not.toBeNull();
		expect(list(GUILD, 4)).toBeNull();
		expect(list(OTHER_GUILD, 4)).not.toBeNull();
		board.removeItem(GUILD, at(2), NOW);
		expect(list(GUILD, 4)).not.toBeNull();
		expect(list(GUILD, 5)).toBeNull();
		expect(createBoard(db, { itemsPerTeam: 4 }).listItem(item(GUILD, 5), NOW)).not.toBeNull();
	});

	test('ends when a time has started, which frees the team’s place', () => {
		for (const hours of [1, 2, 3]) list(GUILD, hours);
		expect(list(GUILD, 0)).toBeNull();
		expect(numbers(at(1))).toEqual([2, 3]);
		expect(list(GUILD, 4, at(1))).toMatchObject({ number: 4 });
		expect(board.dropStarted(at(2))).toBe(1);
		expect(board.dropStarted(at(2))).toBe(0);
		expect(
			db.prepare("SELECT number FROM advert_items WHERE status = 'removed' ORDER BY number")
				.pluck().all()
		).toEqual([1, 2]);
	});

	test('leaves out blocked teams and teams the bot has left', () => {
		list(GUILD, 1);
		list(OTHER_GUILD, 2);
		list(THIRD, 3);
		db.prepare("UPDATE teams SET status = 'blocked' WHERE guild_id = ?").run(GUILD);
		db.prepare("UPDATE teams SET status = 'inactive', inactive_since = ? WHERE guild_id = ?")
			.run(NOW, OTHER_GUILD);
		expect(board.listed(NOW).map(({ guildId }) => guildId)).toEqual([THIRD]);
		expect(list(GUILD, 4)).toBeNull();
		expect(list(OTHER_GUILD, 4)).toBeNull();
		expect(list('999', 4)).toBeNull();
	});

	test('removes all of one team’s times at once', () => {
		list(GUILD, 1);
		list(GUILD, 2);
		list(OTHER_GUILD, 3);
		expect(board.removeTeam(GUILD, NOW)).toBe(2);
		expect(board.removeTeam(GUILD, NOW)).toBe(0);
		expect(board.listed(NOW).map(({ guildId }) => guildId)).toEqual([OTHER_GUILD]);
	});

	test('follows the team’s rank range', () => {
		list(GUILD, 1);
		list(OTHER_GUILD, 2);
		db.prepare("UPDATE teams SET rank_min = 'Gold III' WHERE guild_id = ?").run(GUILD);
		board.refreshRanks();
		expect(board.listed(NOW).map(({ rankMin }) => rankMin)).toEqual(['Gold III', 'Diamond I']);
	});

	test('is written in the team’s log, once for each change', () => {
		list(GUILD, 1);
		list(GUILD, 1);
		board.removeItem(GUILD, at(1), NOW);
		board.removeItem(GUILD, at(1), NOW);
		expect(lines()).toEqual([
			`Added <t:${at(1)}:F> to the scrim advert as #1.`,
			`Removed <t:${at(1)}:F> (#1) from the scrim advert.`
		]);
		expect(lines(OTHER_GUILD)).toEqual([]);
	});

	test('writes nothing for a team the bot has left', () => {
		list(GUILD, 1);
		db.prepare("UPDATE teams SET status = 'inactive', inactive_since = ? WHERE guild_id = ?")
			.run(NOW, GUILD);
		expect(board.removeTeam(GUILD, NOW)).toBe(1);
		expect(lines()).toHaveLength(1);
	});
});
