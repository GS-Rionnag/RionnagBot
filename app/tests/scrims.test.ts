import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
	HORIZON_SECONDS, SCRIM_GAME, SESSION_SECONDS, SLOT_SECONDS, candidateStarts, isCandidateStart
} from '../src/lib/scrims.ts';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import {
	cancelBooking, confirmBooking, memberBookings, opponentAudience, setVote, teamBookings, withdraw
} from '../src/lib/server/features/scrims/booking.ts';
import { availableStarts, eligibleMember, volunteersAt } from '../src/lib/server/features/scrims/eligibility.ts';
import { fullTeam, roleCounts, selectLineup, type Volunteer } from '../src/lib/server/features/scrims/lineup.ts';
import { opponentSnapshot } from '../src/lib/server/features/scrims/opponents.ts';
import { readyTimes, scrimBoard } from '../src/lib/server/features/scrims/views.ts';
import { getProfile, saveProfile } from '../src/lib/server/profiles/store.ts';
import {
	addOffer, addPlayer, addTeam, currentKey, GUILD, joinTeam, MANAGER, NOW, OTHER_GUILD, readyTeam,
	START
} from './scrim-fixtures.ts';

let db: Db;
beforeEach(() => { db = openDatabase(':memory:'); });
afterEach(() => { db.close(); });

const volunteer = (id: string, bestRole: Volunteer['bestRole'], secondRole: Volunteer['secondRole'] = null): Volunteer =>
	({ discordId: id, displayName: id, bestRole, secondRole });
const base = [
	volunteer('1', 'vanguard'), volunteer('2', 'vanguard'), volunteer('3', 'duelist'),
	volunteer('4', 'duelist', 'strategist'), volunteer('5', 'strategist')
];
const scalar = (sql: string) => db.prepare(sql).pluck().get();
const join_ = (id: string, guild = GUILD, start = START) => setVote(db, guild, id, start, true, NOW);
const leave = (id: string, guild = GUILD, start = START) => setVote(db, guild, id, start, false, NOW);
const confirm = (guild = GUILD, opponentId: string | null = null) =>
	confirmBooking(db, guild, MANAGER, START, currentKey(db, START, guild), NOW, opponentId);

test('uses the next 30-minute tick and a rolling 14-day start window', () => {
	const starts = candidateStarts(NOW + 1);
	expect(starts[0]).toBe(START);
	expect(starts.at(-1)).toBe(NOW + HORIZON_SECONDS);
	expect(starts).toHaveLength(672);
	expect(candidateStarts(NOW)).toHaveLength(671);
	expect(candidateStarts(START)[0]).toBe(START + SLOT_SECONDS);
	for (const invalid of [NOW, START + 1, NOW + HORIZON_SECONDS, NaN, Infinity]) {
		expect(isCandidateStart(invalid, NOW)).toBe(false);
	}
});

test('requires the full session to fit and recomputes after a same-second availability change', () => {
	const id = addPlayer(db, 1, { availability: [{ day: 5, start: 22 * 60, end: 26 * 60 }] });
	const schedule = () => availableStarts(getProfile(db, id, SCRIM_GAME)!.availability, 'UTC', NOW);
	const midnight = NOW + 6 * 3600;
	expect(schedule()).toBe(schedule());
	expect(schedule().has(midnight)).toBe(true);
	expect(schedule().has(midnight + SLOT_SECONDS)).toBe(false);
	db.prepare('UPDATE availability SET end_minute = ? WHERE discord_id = ?').run(27 * 60, id);
	expect(schedule().has(midnight + SLOT_SECONDS)).toBe(true);
});

describe('lineup selection', () => {
	test('uses a second role if it unlocks a seat, then prefers a later main-role fit', () => {
		const flex = volunteer('6', 'vanguard', 'duelist');
		const later = volunteer('7', 'strategist');
		const lineup = selectLineup([...base, flex]);
		expect(fullTeam(lineup)).toBe(true);
		expect(lineup).toEqual(expect.arrayContaining([
			expect.objectContaining({ discordId: '4', role: 'strategist' }),
			expect.objectContaining({ discordId: '6', role: 'duelist' })
		]));
		const allMain = selectLineup([...base, flex, later]);
		expect(allMain.map(({ discordId }) => discordId)).toEqual(['1', '2', '3', '4', '5', '7']);
		expect(roleCounts(allMain)).toEqual({ vanguard: 2, duelist: 2, strategist: 2 });
	});

	test('six commitments to the same role fill two seats', () => {
		const lineup = selectLineup(Array.from({ length: 6 }, (_, i) => volunteer(String(i), 'duelist')));
		expect(fullTeam(lineup)).toBe(false);
		expect(lineup.map(({ discordId }) => discordId)).toEqual(['0', '1']);
	});
});

describe('opponent matching', () => {
	test('requires coverage of the whole slot, deduplicates an advert, and applies missing ends', () => {
		const end = START + SESSION_SECONDS;
		addOffer(db, '1', START, end);
		addOffer(db, '1', START - 200, end, { position: 1 });
		addOffer(db, '2', START - SLOT_SECONDS, end + SLOT_SECONDS);
		addOffer(db, '3', START + 1, end);
		addOffer(db, '4', START, end - 1);
		addOffer(db, '5', START, null);
		addOffer(db, '6', START, end, { url: 'https://other.example/channels/1/2/6' });

		const snapshot = opponentSnapshot(db, NOW);
		expect(snapshot).toBe(opponentSnapshot(db, NOW + 1));
		expect(snapshot.get(START)?.map(({ messageId }) => messageId)).toEqual(['1', '2', '5']);
		expect(snapshot.get(START + SLOT_SECONDS)?.map(({ messageId }) => messageId)).toEqual(['2']);
	});

	test('attaches an advert with only a start time to the session beginning then', () => {
		addOffer(db, '1', START, null);
		// Between two half hours: the first session that does not begin before the advert.
		addOffer(db, '2', START + 3 * SLOT_SECONDS + 900, null);
		const attached = [...opponentSnapshot(db, NOW)]
			.map(([start, adverts]) => [start, adverts.map(({ messageId }) => messageId)]);
		expect(attached.sort()).toEqual([[START, ['1']], [START + 4 * SLOT_SECONDS, ['2']]]);
	});

	test('keeps a stated end that is too short for a session unattached', () => {
		addOffer(db, '1', START, START + 3600);
		expect(opponentSnapshot(db, NOW).size).toBe(0);
	});

	test('ignores a start-only advert from before the current day', () => {
		addOffer(db, '1', NOW - 2 * 86400, null);
		expect(opponentSnapshot(db, NOW).size).toBe(0);
	});

	test('sees edits and cascaded deletes committed by a separate writer', () => {
		const dir = mkdtempSync(join(tmpdir(), 'esports-feed-'));
		const file = join(dir, 'db.sqlite3');
		const node = openDatabase(file);
		const sidecar = openDatabase(file);
		try {
			const empty = opponentSnapshot(node, NOW);
			addOffer(sidecar, '1');
			const filled = opponentSnapshot(node, NOW);
			expect(filled).not.toBe(empty);
			expect(filled.get(START)).toHaveLength(1);
			sidecar.prepare("UPDATE feed_offers SET rank_minimum = 'Platinum'").run();
			expect(opponentSnapshot(node, NOW).get(START)?.[0].rankMinimum).toBe('Platinum');
			sidecar.prepare('DELETE FROM feed_messages').run();
			expect(opponentSnapshot(node, NOW).has(START)).toBe(false);
		} finally {
			sidecar.close();
			node.close();
			rmSync(dir, { recursive: true, force: true });
		}
	});

	test('returns only fitting team members who have not joined while there are seats', () => {
		const joined = addPlayer(db, 1);
		const fits = addPlayer(db, 2);
		addPlayer(db, 3, { tier: null });
		addPlayer(db, 4, { availability: [{ day: 5, start: 18 * 60, end: 19 * 60 }] });
		addPlayer(db, 5, { guildId: OTHER_GUILD });
		expect(join_(joined)).toBe('ok');
		expect(opponentAudience(db, GUILD, START, NOW)).toBeNull();
		addOffer(db, '1');
		expect(opponentAudience(db, GUILD, START, NOW)).toEqual({ filled: 1, discordIds: [fits] });
	});

	test('suppresses the opponent audience for a ready team only', () => {
		readyTeam(db);
		const other = addPlayer(db, 7, { guildId: OTHER_GUILD });
		addOffer(db, '1');
		expect(opponentAudience(db, GUILD, START, NOW)).toBeNull();
		expect(opponentAudience(db, OTHER_GUILD, START, NOW)).toEqual({ filled: 0, discordIds: [other] });
	});
});

describe('joining a team’s time', () => {
	test.each(['tryout', 'member', 'manager'] as const)('is open to a %s', (tier) => {
		expect(join_(addPlayer(db, 1, { tier }))).toBe('ok');
		expect(scalar('SELECT count(*) FROM host_votes')).toBe(1);
	});

	test('needs team membership and a game account', () => {
		const outsider = addPlayer(db, 1, { tier: null });
		const elsewhere = addPlayer(db, 2, { guildId: OTHER_GUILD });
		const noAccount = addPlayer(db, 3);
		db.prepare('UPDATE profiles SET account_uid = NULL WHERE discord_id = ?').run(noAccount);
		const noName = addPlayer(db, 4);
		db.prepare("UPDATE profiles SET account_name = '' WHERE discord_id = ?").run(noName);
		for (const id of [outsider, elsewhere, noAccount, noName, '99']) {
			expect(join_(id), id).toBe('ineligible');
		}
		expect(join_(elsewhere, OTHER_GUILD)).toBe('ok');
		expect(join_(outsider, GUILD, NOW)).toBe('invalid_time');
		expect(eligibleMember(db, GUILD, elsewhere)).toBeUndefined();
		expect(eligibleMember(db, OTHER_GUILD, elsewhere)).toMatchObject({ discordId: elsewhere });
	});

	test('keeps each team’s votes apart for a member of two teams', () => {
		const ids = readyTeam(db);
		joinTeam(db, ids[0], 'tryout', OTHER_GUILD);
		expect(volunteersAt(db, OTHER_GUILD, START)).toEqual([]);
		expect(join_(ids[0], OTHER_GUILD)).toBe('ok');
		expect(volunteersAt(db, OTHER_GUILD, START).map((v) => v.discordId)).toEqual([ids[0]]);
		expect(leave(ids[0], OTHER_GUILD)).toBe('ok');
		expect(volunteersAt(db, GUILD, START)).toHaveLength(6);
		expect(fullTeam(selectLineup(volunteersAt(db, OTHER_GUILD, START)))).toBe(false);
	});

	test('counts repeated votes once and allows leaving', () => {
		const ids = readyTeam(db);
		expect(join_(ids[0])).toBe('ok');
		expect(scalar('SELECT count(*) FROM host_votes')).toBe(6);
		expect(leave(ids[0])).toBe('ok');
		expect(scalar('SELECT count(*) FROM host_votes')).toBe(5);
	});

	test('stops counting someone who left the team', () => {
		const ids = readyTeam(db);
		db.prepare('DELETE FROM team_members WHERE discord_id = ?').run(ids[0]);
		expect(volunteersAt(db, GUILD, START)).toHaveLength(5);
	});

	test('a profile edit can complete an existing lineup', () => {
		const ids = readyTeam(db);
		leave(ids[5]);
		const flex = addPlayer(db, 7, { bestRole: 'vanguard' });
		join_(flex);
		const ready = () => fullTeam(selectLineup(volunteersAt(db, GUILD, START)));
		expect(ready()).toBe(false);
		const profile = getProfile(db, flex, SCRIM_GAME)!;
		saveProfile(db, {
			discordId: flex, game: SCRIM_GAME,
			input: {
				...profile,
				account: { uid: profile.accountUid!, name: profile.accountName! },
				secondRole: 'strategist'
			}
		}, NOW);
		expect(ready()).toBe(true);
	});
});

describe('booking workflow', () => {
	test('rejects a time that is not ready or whose lineup changed', () => {
		const ids = readyTeam(db);
		const before = currentKey(db);
		leave(ids[0]);
		expect(confirm()).toBe('not_ready');
		join_(addPlayer(db, 7));
		expect(confirmBooking(db, GUILD, MANAGER, START, before, NOW)).toBe('lineup_changed');
		expect(confirmBooking(db, GUILD, MANAGER, NOW, before, NOW)).toBe('invalid_time');
		expect(scalar('SELECT count(*) FROM scrim_sessions')).toBe(0);
	});

	test('atomically freezes the roster and records the opponent once', () => {
		const ids = readyTeam(db);
		const key = currentKey(db);
		expect(confirmBooking(db, GUILD, MANAGER, START, key, NOW, '300000000000000001')).toBe('ok');
		expect(confirmBooking(db, GUILD, MANAGER, START, key, NOW)).toBe('booked');
		expect(join_(ids[0])).toBe('booked');
		expect(scalar('SELECT count(*) FROM host_votes')).toBe(0);
		expect(scalar('SELECT count(*) FROM session_players')).toBe(6);
		expect(db.prepare(`SELECT guild_id, confirmed_by, opponent_discord_id, ends_at
			FROM scrim_sessions`).get()).toEqual({
			guild_id: GUILD, confirmed_by: MANAGER, opponent_discord_id: '300000000000000001',
			ends_at: START + SESSION_SECONDS
		});
		expect(memberBookings(db, GUILD, ids[0], NOW)).toMatchObject([
			{ status: 'confirmed', role: 'vanguard' }
		]);
		expect(memberBookings(db, OTHER_GUILD, ids[0], NOW)).toEqual([]);
	});

	test('lets two teams confirm the same time without touching each other', () => {
		const ids = readyTeam(db);
		for (const [index, id] of ids.entries()) {
			joinTeam(db, id, 'member', OTHER_GUILD);
			expect(join_(id, OTHER_GUILD), String(index)).toBe('ok');
		}
		expect(confirm()).toBe('ok');
		expect(volunteersAt(db, OTHER_GUILD, START)).toHaveLength(6);
		expect(confirm(OTHER_GUILD)).toBe('ok');
		expect(scalar('SELECT count(*) FROM scrim_sessions')).toBe(2);
	});

	test('rolls back the booking and keeps the votes if a player cannot be saved', () => {
		readyTeam(db);
		db.exec("CREATE TRIGGER fail_player BEFORE INSERT ON session_players BEGIN SELECT raise(ABORT, 'test'); END");
		expect(() => confirm()).toThrow('test');
		expect(scalar('SELECT count(*) FROM host_votes')).toBe(6);
		expect(scalar('SELECT count(*) FROM scrim_sessions')).toBe(0);
	});

	test('lets a player withdraw once, only from their own team’s scrim', () => {
		const ids = readyTeam(db);
		expect(confirm()).toBe('ok');
		expect(withdraw(db, GUILD, '99', 1, NOW)).toBe('not_booked');
		expect(withdraw(db, OTHER_GUILD, ids[0], 1, NOW)).toBe('not_booked');
		expect(withdraw(db, GUILD, ids[0], 1, NOW + 1)).toBe('ok');
		expect(withdraw(db, GUILD, ids[0], 1, NOW + 2)).toBe('not_booked');
		expect(memberBookings(db, GUILD, ids[0], NOW)).toMatchObject([{ playerStatus: 'withdrawn' }]);
		const [session] = teamBookings(db, GUILD, NOW);
		expect(session.players.filter(({ status }) => status === 'playing')).toHaveLength(5);
	});

	test('cancels only this team’s upcoming scrim, once', () => {
		const ids = readyTeam(db);
		expect(confirm()).toBe('ok');
		addTeam(db, OTHER_GUILD);
		expect(cancelBooking(db, OTHER_GUILD, 1, NOW)).toBe('not_booked');
		expect(cancelBooking(db, GUILD, 1, START + SESSION_SECONDS)).toBe('not_booked');
		expect(cancelBooking(db, GUILD, 1, NOW + 3)).toBe('ok');
		expect(cancelBooking(db, GUILD, 1, NOW + 4)).toBe('not_booked');
		expect(memberBookings(db, GUILD, ids[1], NOW)).toMatchObject([{ status: 'cancelled' }]);
		expect(teamBookings(db, OTHER_GUILD, NOW)).toEqual([]);
	});
});

describe('team views', () => {
	const board = (discordId: string, guildId = GUILD) => scrimBoard(db, {
		guildId, discordId, timeZone: 'UTC', now: NOW, available: new Set([START]), showAll: false,
		day: null, at: NaN
	});

	test('show each team its own fill, readiness and confirmation', () => {
		const [first] = readyTeam(db);
		joinTeam(db, first, 'member', OTHER_GUILD);
		addOffer(db, '1');
		expect(board(first).times).toMatchObject([{
			start: START, filled: 6, ready: true, confirmed: false, myRole: 'vanguard',
			opponents: [{ messageId: '1' }]
		}]);
		expect(board(first, OTHER_GUILD).times).toMatchObject([{
			filled: 0, ready: false, joined: false, opponents: [{ messageId: '1' }]
		}]);
		expect(readyTimes(db, GUILD, NOW)).toMatchObject([{ start: START, lineupKey: currentKey(db) }]);
		expect(readyTimes(db, OTHER_GUILD, NOW)).toEqual([]);
		confirm();
		expect(board(first).times).toMatchObject([{ confirmed: true, filled: 6 }]);
		expect(readyTimes(db, GUILD, NOW)).toEqual([]);
		expect(board(first, OTHER_GUILD).times).toMatchObject([{ confirmed: false }]);
	});
});
