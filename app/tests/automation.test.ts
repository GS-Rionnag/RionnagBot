/**
 * What happens by itself when a team's time fills: an opponent is asked or the time goes on the
 * advert, and what confirming, cancelling and blocking do. The assistant account is stood in for
 * by finishing queued rows the way the sidecar does.
 */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { rankSpan, ranksOverlap } from '../src/lib/ranks.ts';
import { SESSION_SECONDS, SLOT_SECONDS } from '../src/lib/scrims.ts';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import type { OutreachEnd, OutreachSeed } from '../src/lib/server/features/adverts/outreach.ts';
import { setVote, teamBookings } from '../src/lib/server/features/scrims/booking.ts';
import { createScrims, type Scrims } from '../src/lib/server/features/scrims/index.ts';
import { createTeamStore, type TeamStore } from '../src/lib/server/features/teams/store.ts';
import { outboxRow } from '../src/lib/server/link/outbox.ts';
import { fakeDiscord, textOf } from './discord-fake.ts';
import { silentLogger } from './helpers.ts';
import {
	addOffer, addPlayer, addTeam, currentKey, GUILD, joinTeam, MANAGER, NOW, OTHER_GUILD,
	readyTeam, START
} from './scrim-fixtures.ts';

const CHANNEL = '300000000000000001';
const HOUR = 3600;
/** Times far enough apart not to overlap, none of them soon. */
const T = Array.from({ length: 9 }, (_, index) => START + (index + 1) * 3 * HOUR);
const RANGE = '(Diamond I - Grandmaster III)';

let db: Db;
let store: TeamStore;
let scrims: Scrims;
let clock: number;
const wakeSidecar = vi.fn(async () => true);
const asked = vi.fn<(seed: OutreachSeed) => void>();
const ended = vi.fn<(end: OutreachEnd) => void>();

beforeEach(() => {
	db = openDatabase(':memory:');
	clock = NOW;
	store = createTeamStore(db, () => clock);
	scrims = createScrims({
		db,
		store,
		log: silentLogger,
		publicOrigin: 'https://esports.example',
		opponentDms: false,
		advert: { channelId: CHANNEL },
		wakeSidecar,
		now: () => clock
	});
	for (const mock of [wakeSidecar, asked, ended]) mock.mockClear();
	scrims.hooks.onOutreach.add(asked);
	scrims.hooks.onOutreachEnded.add(ended);
	addTeam(db, GUILD);
});
afterEach(() => db.close());

/** Six players of a team join these times. The same six for every call with one team. */
function fill(starts: number[], guildId = GUILD): string[] {
	const ids = readyTeam(db, starts[0], guildId);
	for (const start of starts.slice(1)) {
		for (const id of ids) setVote(db, guildId, id, start, true, NOW);
	}
	return ids;
}

/** A second team with its own six players. */
function fillOther(starts: number[], guildId = OTHER_GUILD): string[] {
	addTeam(db, guildId);
	const ids = Array.from({ length: 6 }, (_, index) =>
		addPlayer(db, Number(guildId.slice(-1)) * 100 + index, {
			bestRole: (['vanguard', 'duelist', 'strategist'] as const)[Math.floor(index / 2)],
			guildId
		})
	);
	for (const start of starts) {
		for (const id of ids) setVote(db, guildId, id, start, true, NOW);
	}
	return ids;
}

const offer = (id: string, start: number, author = `9${id}`, ranks?: [string, string]) =>
	addOffer(db, id, start, start + SESSION_SECONDS, { author, ranks });

const outreach = () =>
	db
		.prepare(
			`SELECT guild_id AS guildId, starts_at AS startsAt, person_id AS personId, status
			FROM outreach ORDER BY id`
		)
		.all() as { guildId: string; startsAt: number; personId: string; status: string }[];
const open = () => outreach().filter((row) => row.status === 'open');
const items = (guildId = GUILD) =>
	scrims.board.listed(clock).filter((item) => item.guildId === guildId).map((i) => i.startsAt);
const dms = () =>
	(db.prepare("SELECT id FROM sidecar_outbox WHERE kind = 'dm_send' ORDER BY id").pluck()
		.all() as number[]).map((id) => outboxRow<'dm_send'>(db, id)!);
const lines = (guildId = GUILD) =>
	db.prepare('SELECT text FROM team_log WHERE guild_id = ? ORDER BY id').pluck()
		.all(guildId) as string[];
const count = (pattern: string, guildId = GUILD) =>
	lines(guildId).filter((line) => line.includes(pattern)).length;

/** What the sidecar writes back about a message. */
function finish(id: number, error: string | null = null) {
	db.prepare(
		'UPDATE sidecar_outbox SET status = ?, error = ?, updated_at = ? WHERE id = ?'
	).run(error ? 'failed' : 'done', error, clock, id);
}
const delivered = () => {
	for (const row of dms().filter((row) => row.status === 'queued')) finish(row.id);
};
const converse = (personId: string, guildId = GUILD, startsAt: number | null = null) =>
	db.prepare(
		`INSERT INTO conversations(person_id, kind, guild_id, starts_at, status, opened_at,
			last_activity_at) VALUES (?, 'forum', ?, ?, 'open', ?, ?)`
	).run(personId, guildId, startsAt, clock, clock);
const advance = () => scrims.advance();

describe('rank ranges', () => {
	test('take a rank without a division to mean all of its divisions', () => {
		expect(ranksOverlap(rankSpan('Diamond', 'Diamond')!, rankSpan('Diamond I', 'Diamond I')!))
			.toBe(true);
		expect(ranksOverlap(rankSpan('Diamond', 'Diamond')!, rankSpan('Diamond III', 'Diamond III')!))
			.toBe(true);
		expect(ranksOverlap(rankSpan('Diamond', 'Eternity')!, rankSpan('Platinum I', 'Platinum I')!))
			.toBe(false);
		expect(rankSpan('Gold', 'One Above All')![1]).toBe(rankSpan('One Above All', 'One Above All')![0]);
		expect(rankSpan('Masters', 'Gold')).toBeNull();
		expect(rankSpan('One', 'One')).toBeNull();
	});
});

describe('a time reaching a full team', () => {
	test('asks the author of a matching opponent advert, once', async () => {
		fill([T[0]]);
		const url = offer('1', T[0], '901');
		await advance();
		await advance();

		const content = `Hi! We're looking for a scrim at <t:${T[0]}:F> ${RANGE}. Interested?`;
		expect(outreach()).toEqual([
			{ guildId: GUILD, startsAt: T[0], personId: '901', status: 'open' }
		]);
		expect(dms()).toMatchObject([
			{ status: 'queued', payload: { user_id: '901', content } }
		]);
		expect(dms()[0].payload.nonce).toMatch(/^.{1,25}$/);
		expect(db.prepare('SELECT * FROM dm_allow').all()).toEqual([
			{ user_id: '901', until: NOW + 86_400 }
		]);
		expect(asked).toHaveBeenCalledTimes(1);
		expect(asked).toHaveBeenCalledWith({
			outreachId: expect.any(Number),
			guildId: GUILD,
			startsAt: T[0],
			endsAt: T[0] + SESSION_SECONDS,
			personId: '901',
			offer: { messageId: '1', url, rankMinimum: 'Diamond', rankMaximum: 'Grandmaster' },
			rankMin: 'Diamond I',
			rankMax: 'Grandmaster III',
			content,
			outboxId: dms()[0].id,
			at: NOW
		});
		expect(items()).toEqual([]);
		expect(wakeSidecar).toHaveBeenCalled();
	});

	test('asks only the listed people when outreach is limited for testing', async () => {
		scrims = createScrims({
			db,
			store,
			log: silentLogger,
			publicOrigin: 'https://esports.example',
			opponentDms: false,
			advert: { channelId: CHANNEL },
			outreach: { onlyTo: ['902'] },
			wakeSidecar,
			now: () => clock
		});
		scrims.hooks.onOutreach.add(asked);
		fill([T[0], T[1]]);
		offer('1', T[0], '901');
		offer('2', T[1], '902');
		await advance();
		await advance();
		expect(outreach().map((row) => row.personId)).toEqual(['902']);
		expect(items()).toEqual([T[0]]);
	});

	test('goes on the advert when no opponent advert matches', async () => {
		fill([T[0]]);
		offer('1', T[0], '901', ['Bronze', 'Gold']);
		offer('2', T[1], '902');
		await advance();
		await advance();
		expect(outreach()).toEqual([]);
		expect(items()).toEqual([T[0]]);
		expect(asked).not.toHaveBeenCalled();
		expect(lines().filter((line) => !line.includes('joined the team'))).toEqual([
			`<t:${T[0]}:F> has a full team (6/6).`,
			`Added <t:${T[0]}:F> to the scrim advert as #1.`
		]);
		expect(db.prepare('SELECT kind FROM sidecar_outbox').pluck().all()).toEqual(['advert_post']);
		expect(wakeSidecar).toHaveBeenCalled();
	});

	test('does nothing while the team is short', async () => {
		const ids = fill([T[0]]);
		setVote(db, GUILD, ids[0], T[0], false, NOW);
		offer('1', T[0]);
		await advance();
		expect([outreach(), items(), lines()]).toEqual([[], [], []]);
	});

	test('never asks someone on the team, in a conversation or muted', async () => {
		const [first] = fill([T[0]]);
		offer('1', T[0], first);
		offer('2', T[0], '902');
		offer('3', T[0], '903');
		converse('902', GUILD);
		db.prepare('INSERT INTO dm_mutes(person_id, until) VALUES (?, ?)').run('903', NOW + 60);
		await advance();
		expect(outreach()).toEqual([]);
		expect(items()).toEqual([T[0]]);
		clock = NOW + 60;
		await advance();
		expect(open()).toMatchObject([{ personId: '903' }]);
		expect(items()).toEqual([]);
	});

	test('asks one person at most once a day, whichever the team', async () => {
		const later = NOW + 2 * 86_400;
		fill([T[0], later]);
		fillOther([T[0]]);
		offer('1', T[0], '901');
		await advance();
		expect(open()).toMatchObject([{ guildId: GUILD, personId: '901' }]);
		expect([items(), items(OTHER_GUILD)]).toEqual([[later], [T[0]]]);
		offer('2', later, '901');
		clock = NOW + 86_400 - 1;
		await advance();
		expect(outreach().filter((row) => row.startsAt === later)).toEqual([]);
		expect(items()).toEqual([later]);
		clock = NOW + 86_400;
		await advance();
		expect(open()).toMatchObject([{ startsAt: later, personId: '901' }]);
		expect(items()).toEqual([]);
	});

	test('asks at most six people an hour, soonest times first', async () => {
		const starts = T.slice(0, 7);
		fill(starts);
		starts.forEach((start, index) => offer(String(index + 1), start));
		await advance();
		expect(outreach().map((row) => row.startsAt)).toEqual(starts.slice(0, 6));
		// The seventh waits its turn rather than going on the advert.
		expect(items()).toEqual([]);
		delivered();
		clock = NOW + HOUR - 1;
		await advance();
		expect(outreach()).toHaveLength(6);
		clock = NOW + HOUR;
		await advance();
		expect(outreach()).toHaveLength(7);
		expect(open().at(-1)!.startsAt).toBe(starts[6]);
	});

	test('leaves a listed time on the advert while an opponent has to wait', async () => {
		const starts = T.slice(0, 7);
		fill(starts);
		await advance();
		expect(items()).toEqual(starts.slice(0, 3));
		starts.forEach((start, index) => offer(String(index + 1), start));
		db.prepare(
			`INSERT INTO outreach(guild_id, starts_at, person_id, offer_message_id, status, at)
			SELECT ?, value, 'x' || value, '0', 'done', ? FROM json_each(?)`
		).run(GUILD, NOW, JSON.stringify([1, 2, 3, 4, 5, 6]));
		await advance();
		expect(open()).toEqual([]);
		expect(items()).toEqual(starts.slice(0, 3));
		clock = NOW + HOUR;
		await advance();
		expect(open()).toHaveLength(6);
		expect(items()).toEqual([]);
	});

	test('goes on the advert when messages to opponents are switched off', async () => {
		scrims = createScrims({
			db,
			store,
			log: silentLogger,
			publicOrigin: 'https://esports.example',
			opponentDms: false,
			advert: { channelId: CHANNEL },
			outreach: { perHour: 0 },
			now: () => clock
		});
		fill([T[0]]);
		offer('1', T[0]);
		await advance();
		expect(outreach()).toEqual([]);
		expect(dms()).toEqual([]);
		expect(items()).toEqual([T[0]]);
	});

	test('asks instead of advertising when a matching advert appears later', async () => {
		fill([T[0]]);
		await advance();
		expect(items()).toEqual([T[0]]);
		offer('1', T[0]);
		await advance();
		expect(items()).toEqual([]);
		expect(open()).toHaveLength(1);
		expect(count('Removed')).toBe(1);
	});

	test('follows the team’s new rank range', async () => {
		fill([T[0]]);
		offer('1', T[0], '901', ['Bronze', 'Bronze']);
		await advance();
		expect(items()).toEqual([T[0]]);
		store.setRange(GUILD, 'Bronze III', 'Gold I');
		scrims.rangeChanged(GUILD);
		await advance();
		expect(dms()[0].payload.content).toContain('(Bronze III - Gold I)');
	});

	test('is left alone when it overlaps a scrim the team has confirmed', async () => {
		fill([T[0], T[0] + SLOT_SECONDS, T[0] + SESSION_SECONDS]);
		expect(scrims.confirmScrim(GUILD, T[0], MANAGER)).toBe('ok');
		offer('1', T[0] + SLOT_SECONDS);
		await advance();
		expect(items()).toEqual([T[0] + SESSION_SECONDS]);
		expect(outreach()).toEqual([]);
	});
});

describe('the message to an opponent', () => {
	test('is logged once it has been delivered', async () => {
		fill([T[0]]);
		offer('1', T[0]);
		await advance();
		expect(count('Asked an opponent')).toBe(0);
		delivered();
		await advance();
		await advance();
		expect(count(`Asked an opponent about a scrim at <t:${T[0]}:F>.`)).toBe(1);
		expect(open()).toHaveLength(1);
	});

	test('that cannot be delivered is followed by the next matching advert', async () => {
		fill([T[0]]);
		offer('1', T[0], '901');
		offer('2', T[0], '902');
		await advance();
		const first = open()[0].personId;
		finish(dms()[0].id, 'dm_closed');
		await advance();
		expect(count('Couldn’t message an opponent')).toBe(1);
		expect(ended).toHaveBeenCalledWith(
			expect.objectContaining({ personId: first, reason: 'failed', error: 'dm_closed', sent: false })
		);
		expect(open()).toHaveLength(1);
		expect(open()[0].personId).not.toBe(first);
		finish(dms()[1].id, 'forbidden');
		await advance();
		expect(open()).toEqual([]);
		expect(items()).toEqual([T[0]]);
		await advance();
		expect(count('Couldn’t message an opponent')).toBe(2);
	});

	test('that waited an hour is given up', async () => {
		fill([T[0]]);
		offer('1', T[0]);
		await advance();
		clock = NOW + HOUR + 1;
		await advance();
		expect(dms()[0]).toMatchObject({ status: 'failed', error: 'expired' });
		expect(open()).toEqual([]);
		expect(items()).toEqual([T[0]]);
	});

	test('is withdrawn if the team falls short before it is sent', async () => {
		const ids = fill([T[0]]);
		offer('1', T[0], '901');
		await advance();
		setVote(db, GUILD, ids[0], T[0], false, NOW);
		await advance();
		expect(dms()[0]).toMatchObject({ status: 'failed', error: 'cancelled' });
		expect(outreach()).toEqual([]);
		expect(ended).toHaveBeenCalledWith(
			expect.objectContaining({ reason: 'not_ready', sent: false })
		);
		// Nothing reached them, so they can still be asked.
		setVote(db, GUILD, ids[0], T[0], true, NOW);
		await advance();
		expect(open()).toMatchObject([{ personId: '901' }]);
		expect(count('has a full team')).toBe(2);
	});

	test('stays open once sent if the team falls short', async () => {
		const ids = fill([T[0]]);
		offer('1', T[0]);
		await advance();
		delivered();
		setVote(db, GUILD, ids[0], T[0], false, NOW);
		await advance();
		expect(open()).toHaveLength(1);
		expect(ended).not.toHaveBeenCalled();
		setVote(db, GUILD, ids[0], T[0], true, NOW);
		await advance();
		expect(dms()).toHaveLength(1);
		expect(items()).toEqual([]);
	});

	test('is rewritten if the team changes its ranks before it is sent', async () => {
		fill([T[0], T[1]]);
		offer('1', T[0], '901');
		offer('2', T[1], '902');
		await advance();
		finish(dms()[0].id);
		store.setRange(GUILD, 'Diamond III', 'Diamond I');
		scrims.rangeChanged(GUILD);
		expect(ended).toHaveBeenCalledTimes(1);
		expect(ended).toHaveBeenCalledWith(
			expect.objectContaining({ startsAt: T[1], reason: 'range_changed', sent: false })
		);
		await advance();
		expect(dms().map((row) => row.status)).toEqual(['done', 'failed', 'queued']);
		expect(dms()[2].payload.content).toContain('(Diamond III - Diamond I)');
		expect(open()).toHaveLength(2);
	});

	test('closed without a scrim is followed by the next, and never the same person', async () => {
		const far = NOW + 3 * 86_400;
		fill([far]);
		offer('1', far, '901');
		offer('2', far, '902');
		await advance();
		delivered();
		expect(scrims.endOutreach(GUILD, far)).toBe(true);
		await advance();
		expect(open()).toMatchObject([{ personId: '902' }]);
		delivered();
		expect(scrims.endOutreach(GUILD, far)).toBe(true);
		expect(scrims.endOutreach(GUILD, far)).toBe(false);
		// Even after a day has passed, neither is asked about this time again.
		clock = NOW + 86_400;
		await advance();
		expect(open()).toEqual([]);
		expect(outreach().map((row) => row.personId)).toEqual(['901', '902']);
		expect(items()).toEqual([far]);
	});

	test('unanswered for a day ends, unless a conversation is still open', async () => {
		const far = NOW + 3 * 86_400;
		fill([far, far + 3 * HOUR]);
		offer('1', far, '901');
		offer('2', far + 3 * HOUR, '902');
		await advance();
		delivered();
		converse('902', GUILD, far + 3 * HOUR);
		await advance();
		clock = NOW + 86_400;
		await advance();
		expect(open().map((row) => row.personId)).toEqual(['902']);
		expect(ended).toHaveBeenCalledWith(
			expect.objectContaining({ personId: '901', reason: 'expired', sent: true })
		);
		expect(items()).toEqual([far]);
	});

	test('ends when its time has started', async () => {
		fill([T[0]]);
		offer('1', T[0]);
		await advance();
		delivered();
		await advance();
		clock = T[0];
		await advance();
		expect(open()).toEqual([]);
		expect(ended).toHaveBeenCalledWith(expect.objectContaining({ reason: 'past' }));
		expect(db.prepare('SELECT count(*) FROM scrim_ready_times').pluck().get()).toBe(0);
	});
});

describe('confirming a scrim', () => {
	test('takes the time off the advert, ends its outreach and tells the players', async () => {
		const ids = fill([T[0], T[1]]);
		offer('1', T[1], '901');
		await advance();
		expect(scrims.confirmScrim(GUILD, T[0], MANAGER)).toBe('ok');
		expect(scrims.confirmScrim(GUILD, T[2], MANAGER)).toBe('not_ready');
		expect(scrims.confirmScrim(GUILD, T[1], MANAGER, '901')).toBe('ok');
		expect(scrims.confirmScrim(GUILD, T[1], MANAGER)).toBe('booked');

		expect(items()).toEqual([]);
		expect(open()).toEqual([]);
		expect(dms()[0]).toMatchObject({ status: 'failed', error: 'cancelled' });
		expect(ended).toHaveBeenCalledWith(
			expect.objectContaining({ startsAt: T[1], reason: 'confirmed' })
		);
		expect(teamBookings(db, GUILD, clock)).toMatchObject([
			{ startsAt: T[0], status: 'confirmed', opponentId: null },
			{ startsAt: T[1], status: 'confirmed', opponentId: '901' }
		]);
		expect(count(`<@${MANAGER}> confirmed the scrim at <t:${T[0]}:F>.`)).toBe(1);

		const discord = fakeDiscord();
		const stop = scrims.start({ discord, recipients: 'all' });
		await scrims.idle();
		expect(textOf(discord.dms(ids[0])[0])).toContain('Scrim confirmed');
		expect(dms()).toHaveLength(1);
		await stop();
	});

	test('closes a delivered outreach without taking the message back', async () => {
		fill([T[0]]);
		offer('1', T[0]);
		await advance();
		delivered();
		expect(scrims.confirmScrim(GUILD, T[0], MANAGER)).toBe('ok');
		expect(outreach()).toMatchObject([{ status: 'done' }]);
		expect(ended).toHaveBeenCalledWith(
			expect.objectContaining({ reason: 'confirmed', sent: true })
		);
		expect(count('Asked an opponent')).toBe(0);
		await advance();
		await advance();
		expect(count('Asked an opponent')).toBe(1);
		expect(outreach()).toHaveLength(1);
	});

	test('can check that the lineup is still the one the Manager saw', () => {
		const ids = fill([T[0]]);
		const seen = currentKey(db, T[0]);
		setVote(db, GUILD, ids[0], T[0], false, NOW);
		const other = addPlayer(db, 7);
		setVote(db, GUILD, other, T[0], true, NOW);
		expect(scrims.confirmScrim(GUILD, T[0], MANAGER, null, seen)).toBe('lineup_changed');
		expect(scrims.confirmScrim(GUILD, T[0], MANAGER)).toBe('ok');
	});

	test('can be cancelled again, once, and the players hear of it', async () => {
		const ids = fill([T[0]]);
		expect(scrims.cancelScrim(GUILD, T[0], MANAGER)).toBe('not_booked');
		scrims.confirmScrim(GUILD, T[0], MANAGER);
		const discord = fakeDiscord();
		const stop = scrims.start({ discord, recipients: 'all' });
		await scrims.idle();
		expect(scrims.cancelScrim(OTHER_GUILD, T[0], MANAGER)).toBe('not_booked');
		expect(scrims.cancelScrim(GUILD, T[0], MANAGER)).toBe('ok');
		expect(scrims.cancelScrim(GUILD, T[0], MANAGER)).toBe('not_booked');
		await scrims.idle();
		expect(textOf(discord.dms(ids[0])[0])).toContain('Scrim cancelled');
		expect(count(`<@${MANAGER}> cancelled the scrim at <t:${T[0]}:F>.`)).toBe(1);
		expect(items()).toEqual([]);
		await stop();
	});
});

describe('the team log', () => {
	test('gets one line for every step of a scrim', async () => {
		const ids = fill([T[0]]);
		db.prepare('DELETE FROM team_log').run();
		await advance();
		offer('1', T[0]);
		await advance();
		delivered();
		await advance();
		scrims.confirmScrim(GUILD, T[0], MANAGER);
		scrims.withdraw(GUILD, ids[0], 1);
		scrims.cancelScrim(GUILD, T[0], MANAGER);
		await advance();
		const time = `<t:${T[0]}:F>`;
		expect(lines()).toEqual([
			`${time} has a full team (6/6).`,
			`Added ${time} to the scrim advert as #1.`,
			`Removed ${time} (#1) from the scrim advert.`,
			`Asked an opponent about a scrim at ${time}.`,
			`<@${MANAGER}> confirmed the scrim at ${time}.`,
			`<@${ids[0]}> can no longer play the scrim at ${time}. ` +
				'Managers: find a replacement or cancel it.',
			`<@${MANAGER}> cancelled the scrim at ${time}.`
		]);
	});
});

describe('blocking a team', () => {
	test('takes it off the advert and stops its outreach until it is unblocked', async () => {
		fill([T[0], T[1]]);
		fillOther([T[2]]);
		offer('1', T[1], '901');
		await advance();
		expect(scrims.blockTeam(GUILD)).toBe(true);
		expect(items()).toEqual([]);
		expect(open()).toEqual([]);
		expect(dms()[0]).toMatchObject({ status: 'failed', error: 'cancelled' });
		expect(ended).toHaveBeenCalledWith(expect.objectContaining({ reason: 'blocked' }));
		await advance();
		expect([items(), open()]).toEqual([[], []]);
		expect(items(OTHER_GUILD)).toEqual([T[2]]);
		expect(store.get(GUILD)!.status).toBe('blocked');

		expect(scrims.unblockTeam(GUILD)).toBe(true);
		await advance();
		expect(items()).toEqual([T[0]]);
		expect(open()).toMatchObject([{ startsAt: T[1] }]);
		expect(scrims.blockTeam('999')).toBe(false);
	});

	test('ends even an outreach that was already sent', async () => {
		fill([T[0]]);
		offer('1', T[0]);
		await advance();
		delivered();
		scrims.blockTeam(GUILD);
		expect(open()).toEqual([]);
		expect(ended).toHaveBeenCalledWith(
			expect.objectContaining({ reason: 'blocked', sent: true })
		);
	});
});

describe('a team the bot has left', () => {
	test('loses its listed times and outreach', async () => {
		fill([T[0], T[1]]);
		offer('1', T[1]);
		await advance();
		db.prepare('UPDATE teams SET inactive_since = ? WHERE guild_id = ?').run(NOW, GUILD);
		scrims.teamInactive(GUILD);
		expect([items(), open()]).toEqual([[], []]);
		expect(dms()[0]).toMatchObject({ error: 'cancelled' });
		expect(ended).toHaveBeenCalledWith(expect.objectContaining({ reason: 'inactive' }));
		await advance();
		expect([items(), outreach()]).toEqual([[], []]);
		expect(db.prepare('SELECT count(*) FROM scrim_ready_times').pluck().get()).toBe(0);
	});
});

test('joining a second team changes nothing for the first', async () => {
	const ids = fill([T[0]]);
	addTeam(db, OTHER_GUILD);
	joinTeam(db, ids[0], 'member', OTHER_GUILD);
	await advance();
	expect(items()).toEqual([T[0]]);
	expect(items(OTHER_GUILD)).toEqual([]);
});
