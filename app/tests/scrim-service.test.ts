/** What a team's scrims do when players come and go, and the round that keeps DMs current. */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { confirmBooking, teamBookings } from '../src/lib/server/features/scrims/booking.ts';
import { createScrims, type Scrims } from '../src/lib/server/features/scrims/index.ts';
import { createTeamStore } from '../src/lib/server/features/teams/store.ts';
import { fakeDiscord, textOf } from './discord-fake.ts';
import { silentLogger } from './helpers.ts';
import {
	addTeam, currentKey, GUILD, joinTeam, MANAGER, NOW, OTHER_GUILD, readyTeam, START
} from './scrim-fixtures.ts';

const CHANNEL = '300000000000000001';

let db: Db;
let scrims: Scrims;
let clock: number;
const wakeSidecar = vi.fn(async () => true);

beforeEach(() => {
	db = openDatabase(':memory:');
	clock = NOW;
	wakeSidecar.mockClear();
	scrims = createScrims({
		db,
		store: createTeamStore(db, () => clock),
		log: silentLogger,
		publicOrigin: 'https://esports.example',
		opponentDms: true,
		advert: { channelId: CHANNEL },
		wakeSidecar,
		now: () => clock
	});
});
afterEach(() => db.close());

const lines = (guild = GUILD) =>
	db.prepare('SELECT text FROM team_log WHERE guild_id = ? ORDER BY id').pluck().all(guild) as string[];
const statuses = (guild = GUILD) =>
	teamBookings(db, guild, NOW).flatMap((session) =>
		session.players.map((player) => [player.discordId, player.status])
	);

/** Six players confirmed for START on GUILD; all of them are also on OTHER_GUILD. */
function confirmed(): string[] {
	const ids = readyTeam(db);
	for (const id of ids) joinTeam(db, id, 'member', OTHER_GUILD);
	expect(confirmBooking(db, GUILD, MANAGER, START, currentKey(db), NOW)).toBe('ok');
	return ids;
}

describe('a confirmed scrim losing a player', () => {
	test('tells the team’s Managers in the team log when a player withdraws', () => {
		const [first, second] = confirmed();
		expect(scrims.withdraw(OTHER_GUILD, first, 1)).toBe('not_booked');
		expect(lines()).toEqual([]);
		expect(scrims.withdraw(GUILD, first, 1)).toBe('ok');
		expect(scrims.withdraw(GUILD, first, 1)).toBe('not_booked');
		expect(lines()).toEqual([
			`<@${first}> can no longer play the scrim at <t:${START}:F>. ` +
				'Managers: find a replacement or cancel it.'
		]);
		expect(lines(OTHER_GUILD)).toEqual([]);
		expect(statuses()).toContainEqual([second, 'playing']);
	});

	test('withdraws someone who is taken off the team, once, from that team only', () => {
		const [first, second] = confirmed();
		for (const id of [first, second]) {
			db.prepare(
				'INSERT INTO host_votes(guild_id, starts_at, discord_id, created_at) VALUES (?, ?, ?, ?)'
			).run(OTHER_GUILD, START, id, NOW);
		}
		expect(confirmBooking(db, OTHER_GUILD, MANAGER, START, 'unused', NOW)).toBe('not_ready');
		scrims.memberRemoved(GUILD, first);
		scrims.memberRemoved(GUILD, first);
		expect(statuses()).toContainEqual([first, 'withdrawn']);
		expect(statuses()).toContainEqual([second, 'playing']);
		expect(lines()).toHaveLength(1);
		expect(lines()[0]).toContain(`<@${first}>`);
		expect(lines()[0]).toContain('Managers');
		expect(lines(OTHER_GUILD)).toEqual([]);
	});

	test('says nothing about someone who was not playing or a scrim that is over', () => {
		const [first] = confirmed();
		scrims.memberRemoved(GUILD, MANAGER);
		clock = START + 3 * 3600;
		scrims.memberRemoved(GUILD, first);
		expect(lines()).toEqual([]);
	});
});

describe('the advert', () => {
	const item = (guildId = GUILD) => ({
		guildId,
		startsAt: START + 7200,
		endsAt: START + 14_400,
		rankMin: 'Diamond I',
		rankMax: 'Grandmaster III'
	});
	const queued = () =>
		db
			.prepare("SELECT kind, payload FROM sidecar_outbox WHERE status = 'queued' ORDER BY id")
			.all() as { kind: string; payload: string }[];

	beforeEach(() => {
		addTeam(db, GUILD);
		addTeam(db, OTHER_GUILD);
	});

	test('is queued by the round, which then wakes the sidecar', async () => {
		scrims.board.listItem(item(), NOW);
		const stop = scrims.start({ discord: fakeDiscord(), recipients: [] });
		await scrims.idle();
		expect(queued()).toMatchObject([{ kind: 'advert_post' }]);
		expect(wakeSidecar).toHaveBeenCalledTimes(1);
		scrims.changed();
		await scrims.idle();
		expect(wakeSidecar).toHaveBeenCalledTimes(1);
		await stop();
	});

	test('drops a time once it has started', async () => {
		scrims.board.listItem(item(), NOW);
		clock = START + 7200;
		const stop = scrims.start({ discord: fakeDiscord(), recipients: [] });
		await scrims.idle();
		expect(db.prepare('SELECT status FROM advert_items').pluck().all()).toEqual(['removed']);
		await stop();
	});

	test('follows a team’s new rank range and loses a team that is gone', () => {
		scrims.board.listItem(item(), NOW);
		scrims.board.listItem(item(OTHER_GUILD), NOW);
		db.prepare("UPDATE teams SET rank_min = 'Gold III' WHERE guild_id = ?").run(GUILD);
		scrims.rangeChanged();
		expect(scrims.board.listed(NOW)[0]).toMatchObject({ rankMin: 'Gold III' });
		db.prepare('UPDATE teams SET inactive_since = ? WHERE guild_id = ?').run(NOW, GUILD);
		scrims.teamInactive(GUILD);
		expect(db.prepare('SELECT guild_id, status FROM advert_items ORDER BY guild_id').all())
			.toEqual([
				{ guild_id: GUILD, status: 'removed' },
				{ guild_id: OTHER_GUILD, status: 'listed' }
			]);
	});
});

describe('the background round', () => {
	const run = async (discord = fakeDiscord(), recipients: 'all' | string[] = 'all') => {
		const stop = scrims.start({ discord, recipients });
		await scrims.idle();
		return { discord, stop };
	};

	test('DMs the players of a confirmed scrim, then tells them it was cancelled', async () => {
		const ids = confirmed();
		const { discord, stop } = await run();
		expect(discord.sendDm).toHaveBeenCalledTimes(6);
		expect(textOf(discord.dms(ids[0])[0])).toContain('Scrim confirmed');

		db.prepare("UPDATE scrim_sessions SET status = 'cancelled', cancelled_at = ?").run(NOW);
		scrims.changed();
		await scrims.idle();
		expect(textOf(discord.dms(ids[0])[0])).toContain('Scrim cancelled');
		await stop();
	});

	test('removes DMs once the session is over', async () => {
		const ids = confirmed();
		const { discord, stop } = await run();
		clock = START + 3 * 3600;
		scrims.changed();
		await scrims.idle();
		expect(discord.dms(ids[0])).toEqual([]);
		await stop();
	});

	test('does nothing after it is stopped', async () => {
		confirmed();
		const discord = fakeDiscord();
		const { stop } = await run(discord, []);
		await stop();
		discord.sendDm.mockClear();
		scrims.changed();
		await scrims.idle();
		expect(discord.sendDm).not.toHaveBeenCalled();
	});

	test('carries on with the later steps when one fails', async () => {
		confirmed();
		const discord = fakeDiscord();
		db.prepare("INSERT INTO discord_trash(channel_id, message_id) VALUES ('5', '6')").run();
		db.exec('DROP TABLE scrim_advert_seen');
		const warn = vi.spyOn(silentLogger, 'warn');
		const { stop } = await run(discord);
		expect(discord.remove).toHaveBeenCalledWith('5', '6');
		expect(warn).toHaveBeenCalled();
		warn.mockRestore();
		await stop();
	});
});
