import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
	HORIZON_SECONDS, SCRIM_GAME, SESSION_SECONDS, SLOT_SECONDS, candidateStarts, isCandidateStart
} from '../src/lib/scrims.ts';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { getProfile, saveSignup } from '../src/lib/server/profiles/store.ts';
import { removeMember } from '../src/lib/server/servers/rionnag/departures.ts';
import {
	cancelBooking, confirmBooking, memberBookings, opponentAudience, ownerBookings, setVote, withdraw
} from '../src/lib/server/servers/rionnag/scrims/booking.ts';
import { availableStarts } from '../src/lib/server/servers/rionnag/scrims/eligibility.ts';
import { fullTeam, roleCounts, selectLineup, type Volunteer } from '../src/lib/server/servers/rionnag/scrims/lineup.ts';
import { opponentSnapshot } from '../src/lib/server/servers/rionnag/scrims/opponents.ts';
import { addOffer, addPlayer, currentKey, NOW, OWNER, readyTeam, START } from './scrim-fixtures.ts';

let db: Db;
beforeEach(() => { db = openDatabase(':memory:'); });
afterEach(() => { db.close(); });

const volunteer = (id: string, bestRole: Volunteer['bestRole'], secondRole: Volunteer['secondRole'] = null): Volunteer =>
	({ discordId: id, displayName: id, bestRole, secondRole });
const base = [
	volunteer('1', 'vanguard'), volunteer('2', 'vanguard'), volunteer('3', 'duelist'),
	volunteer('4', 'duelist', 'strategist'), volunteer('5', 'strategist')
];
const noRanks = { minimum: '', maximum: '' };
const scalar = (sql: string) => db.prepare(sql).pluck().get();
const readyEvents = () => scalar("SELECT count(*) FROM scrim_owner_events WHERE kind = 'ready'");
const breaks = () => scalar("SELECT count(*) FROM scrim_owner_events WHERE kind = 'team_broken'");
const confirm = () => confirmBooking(db, OWNER, START, noRanks, currentKey(db), NOW);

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

	test('returns only fitting accepted members who have not joined while there are seats', () => {
		const joined = addPlayer(db, 1);
		const fits = addPlayer(db, 2);
		addPlayer(db, 3, { status: 'pending' });
		addPlayer(db, 4, { availability: [{ day: 5, start: 18 * 60, end: 19 * 60 }] });
		expect(setVote(db, joined, START, true, NOW)).toBe('ok');
		expect(opponentAudience(db, START, NOW)).toBeNull();
		addOffer(db, '1');
		expect(opponentAudience(db, START, NOW)).toEqual({ filled: 1, discordIds: [fits] });
	});

	test('suppresses the opponent audience for a ready team', () => {
		readyTeam(db);
		addPlayer(db, 7);
		addOffer(db, '1');
		expect(opponentAudience(db, START, NOW)).toBeNull();
	});
});

describe('booking workflow', () => {
	test('checks eligibility, records one ready event per start and handles repeated votes', () => {
		const pending = addPlayer(db, 9, { status: 'pending' });
		expect(setVote(db, pending, START, true, NOW)).toBe('ineligible');
		expect(setVote(db, pending, NOW, true, NOW)).toBe('invalid_time');
		const ids = readyTeam(db);
		expect(setVote(db, ids[0], START, true, NOW + 1)).toBe('ok');
		expect(scalar('SELECT count(*) FROM host_votes')).toBe(6);
		expect(readyEvents()).toBe(1);
		setVote(db, ids[0], START, false, NOW + 2);
		setVote(db, ids[0], START, true, NOW + 3);
		expect(readyEvents()).toBe(1);
	});

	test('an accepted profile edit can complete an existing lineup', () => {
		const ids = readyTeam(db);
		setVote(db, ids[5], START, false, NOW);
		db.prepare('DELETE FROM scrim_owner_events').run();
		const flex = addPlayer(db, 7, { bestRole: 'vanguard' });
		setVote(db, flex, START, true, NOW);
		expect(readyEvents()).toBe(0);
		const profile = getProfile(db, flex, SCRIM_GAME)!;
		saveSignup(db, {
			discordId: flex, game: SCRIM_GAME, expectedStatus: 'accepted',
			input: {
				...profile,
				account: { uid: profile.accountUid!, name: profile.accountName! },
				secondRole: 'strategist'
			}
		}, NOW);
		expect(readyEvents()).toBe(1);
	});

	test('rejects a changed lineup and changed opponent choices before booking', () => {
		const ids = readyTeam(db);
		const before = currentKey(db);
		setVote(db, ids[0], START, false, NOW);
		setVote(db, addPlayer(db, 7), START, true, NOW);
		expect(confirmBooking(db, OWNER, START, noRanks, before, NOW)).toBe('lineup_changed');
		expect(confirmBooking(db, OWNER, START, { messageId: '1' }, currentKey(db), NOW)).toBe('opponents_changed');
		const link = addOffer(db, '1');
		expect(confirm()).toBe('opponents_changed');
		expect(confirmBooking(db, OWNER, START, { messageId: '1' }, currentKey(db), NOW)).toBe('ok');
		expect(ownerBookings(db, NOW)[0].opponentUrl).toBe(link);
		expect(scalar('SELECT count(*) FROM advert_queue')).toBe(0);
	});

	test('atomically freezes the roster and queues an anonymous advert once', () => {
		const ids = readyTeam(db);
		const key = currentKey(db);
		const ranks = { minimum: 'Grandmaster', maximum: 'Celestial' };
		expect(confirmBooking(db, OWNER, START, { minimum: '<@1>', maximum: 'Celestial' }, key, NOW))
			.toBe('invalid_rank');
		expect(confirmBooking(db, OWNER, START, ranks, key, NOW)).toBe('ok');
		expect(confirmBooking(db, OWNER, START, ranks, key, NOW)).toBe('booked');
		expect(scalar('SELECT count(*) FROM host_votes')).toBe(0);
		expect(scalar('SELECT count(*) FROM session_players')).toBe(6);
		expect(db.prepare('SELECT content, requested_by, status, lineup FROM advert_queue').get()).toEqual({
			content: `LFS Grandmaster - Celestial at <t:${START}:F>`, requested_by: OWNER, status: 'queued',
			lineup: JSON.stringify({
				[ids[0]]: 'vanguard', [ids[1]]: 'vanguard', [ids[2]]: 'duelist', [ids[3]]: 'duelist',
				[ids[4]]: 'strategist', [ids[5]]: 'strategist'
			})
		});
		expect(memberBookings(db, ids[0], NOW)).toMatchObject([{ status: 'confirmed', role: 'vanguard' }]);
	});

	test('rolls back the booking and keeps the votes if the queue insert fails', () => {
		readyTeam(db);
		db.exec("CREATE TRIGGER fail_advert BEFORE INSERT ON advert_queue BEGIN SELECT raise(ABORT, 'test'); END");
		expect(confirm).toThrow('test');
		expect(scalar('SELECT count(*) FROM host_votes')).toBe(6);
		expect(scalar('SELECT count(*) FROM scrim_sessions')).toBe(0);
		expect(scalar('SELECT count(*) FROM session_players')).toBe(0);
	});

	test('withdrawal breaks the team once and stops an unclaimed advert', () => {
		const ids = readyTeam(db);
		expect(confirm()).toBe('ok');
		expect(withdraw(db, '99', 1, NOW)).toBe('not_booked');
		expect(withdraw(db, ids[0], 1, NOW + 1)).toBe('ok');
		expect(withdraw(db, ids[0], 1, NOW + 2)).toBe('not_booked');
		expect(withdraw(db, ids[1], 1, NOW + 3)).toBe('ok');
		expect(breaks()).toBe(1);
		expect(memberBookings(db, ids[0], NOW)).toMatchObject([{ playerStatus: 'withdrawn' }]);
		expect(scalar('SELECT status FROM advert_queue')).toBe('cancelled');
		expect(ownerBookings(db, NOW)[0].players.filter(({ status }) => status === 'playing')).toHaveLength(4);
	});

	test('departure records a broken team and cancellation preserves a claimed queue item', () => {
		const ids = readyTeam(db);
		expect(confirm()).toBe('ok');
		db.prepare(`UPDATE advert_queue SET status = 'uncertain', destination_channel_id = '123',
			updated_at = ?`).run(NOW + 1);
		expect(removeMember(db, ids[0], NOW + 2)).toBe(true);
		expect(breaks()).toBe(1);
		expect(scalar('SELECT count(*) FROM session_players')).toBe(5);
		expect(cancelBooking(db, 1, NOW + 3)).toBe('advert_claimed');
		expect(cancelBooking(db, 1, NOW + 3, true)).toBe('ok');
		expect(cancelBooking(db, 1, NOW + 4)).toBe('not_booked');
		expect(db.prepare('SELECT status, destination_channel_id, content, updated_at FROM advert_queue').get())
			.toEqual({ status: 'uncertain', destination_channel_id: '123', content: `LFS at <t:${START}:F>`, updated_at: NOW + 1 });
		expect(memberBookings(db, ids[1], NOW)).toMatchObject([{ status: 'cancelled' }]);
	});
});
