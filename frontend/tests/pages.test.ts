import assert from 'node:assert/strict';
import test from 'node:test';
import { RANKS } from '../../app/src/lib/ranks.ts';
import type { TeamTime } from '../src/loaders.ts';
import { seats } from '../src/lib/lineup.ts';
import {
  countRoles, exampleLineup, filterMembers, fullTeamStarts, initial, inviteHref, needsText, nextConfirmed,
  promisingTime, rankGroups, rangeSummary, roleFromLabel, savedToast, signInHref, timeLink, timeStatus
} from '../src/pages/model.ts';

const counts = (vanguard: number, duelist: number, strategist: number) =>
  ({ vanguard, duelist, strategist });

test('fills the example lineup one player at a time until all six seats are taken', () => {
  assert.deepEqual(exampleLineup(0), []);
  for (let step = 1; step <= 6; step++) {
    assert.equal(seats(exampleLineup(step)).filter((seat) => seat.state === 'joined').length, step);
  }
  assert.equal(exampleLineup(9).length, 6);
  assert.equal(new Set(exampleLineup(6).map((player) => player.name)).size, 6);
  assert.ok(exampleLineup(6).every((player) => !player.self));
});

test('keeps an example player in their seat as others join', () => {
  const place = (step: number, name: string) =>
    seats(exampleLineup(step)).findIndex((seat) => seat.player?.name === name);
  for (const { name } of exampleLineup(6)) {
    const joinedAt = exampleLineup(6).findIndex((player) => player.name === name) + 1;
    assert.equal(place(6, name), place(joinedAt, name));
  }
});

test('words the roles a lineup still needs', () => {
  assert.equal(needsText(counts(2, 2, 2)), '');
  assert.equal(needsText(counts(2, 2, 1)), 'Needs 1 Strategist');
  assert.equal(needsText(counts(2, 1, 0)), 'Needs 1 Duelist and 2 Strategists');
  assert.equal(needsText(counts(1, 1, 0)), 'Needs 1 Vanguard, 1 Duelist and 2 Strategists');
});

test('counts a lineup by role', () => {
  assert.deepEqual(countRoles([]), counts(0, 0, 0));
  assert.deepEqual(countRoles(exampleLineup(3)), counts(1, 1, 1));
  assert.deepEqual(countRoles(exampleLineup(6)), counts(2, 2, 2));
});

test('says where a featured time stands', () => {
  const time = { confirmed: false, ready: false, filled: 0, counts: counts(0, 0, 0) };
  assert.equal(timeStatus(time), 'Nobody has joined yet');
  assert.equal(timeStatus({ ...time, filled: 5, counts: counts(2, 2, 1) }), '5 of 6 joined. Needs 1 Strategist');
  assert.equal(timeStatus({ ...time, filled: 6, ready: true, counts: counts(2, 2, 2) }),
    'Full lineup, waiting for a manager');
  assert.equal(timeStatus({ ...time, confirmed: true, filled: 6, counts: counts(2, 2, 2) }), 'Confirmed');
  assert.equal(timeStatus({ ...time, confirmed: true, filled: 5, counts: counts(2, 2, 1) }),
    'Confirmed, 5 of 6 playing');
});

const booking = (startsAt: number, more: object = {}) => ({
  id: startsAt, startsAt, endsAt: startsAt + 7200, status: 'confirmed', role: 'vanguard',
  playerStatus: 'playing', ...more
});
const team = (name: string, board: object | null) =>
  ({ team: { guildId: name, name }, board: board && { timeZone: 'UTC', bookings: [], ...board } }) as unknown as TeamTime;

test('finds the earliest confirmed scrim the player is still in, across teams', () => {
  const teams = [
    team('a', { bookings: [booking(5000)] }),
    team('b', null),
    team('c', { bookings: [
      booking(1000, { playerStatus: 'withdrawn' }),
      booking(2000, { status: 'cancelled' }),
      booking(3000)
    ] })
  ];
  const next = nextConfirmed(teams, 100);
  assert.equal(next?.team.name, 'c');
  assert.equal(next?.booking.startsAt, 3000);
  assert.equal(next?.timeZone, 'UTC');
});

test('keeps a scrim that is under way and drops one that has ended', () => {
  const teams = [team('a', { bookings: [booking(1000), booking(20000)] })];
  assert.equal(nextConfirmed(teams, 4000)?.booking.startsAt, 1000);
  assert.equal(nextConfirmed(teams, 1000 + 7200)?.booking.startsAt, 20000);
  assert.equal(nextConfirmed([team('a', null)], 0), null);
});

test('picks the unconfirmed featured time closest to a full team, then the soonest', () => {
  const at = (start: number, filled: number, confirmed = false) => ({ selected: { start, filled, confirmed } });
  const teams = [
    team('confirmed', at(1000, 6, true)),
    team('few', at(2000, 2)),
    team('later', at(9000, 5)),
    team('soon', at(5000, 5)),
    team('past', at(10, 6)),
    team('none', { selected: undefined }),
    team('unread', null)
  ];
  assert.equal(promisingTime(teams, 100)?.team.name, 'soon');
  assert.equal(promisingTime([teams[0], teams[5], teams[6]], 100), null);
});

test('links to a team’s time, and counts its full-team starts', () => {
  assert.equal(timeLink('12', 3600), '/team/12/scrims?at=3600');
  assert.equal(timeLink('12'), '/team/12/scrims');
  assert.equal(fullTeamStarts(0), 'No full-team starts in the next two weeks');
  assert.equal(fullTeamStarts(1), '1 full-team start in the next two weeks');
  assert.equal(fullTeamStarts(14), '14 full-team starts in the next two weeks');
});

test('keeps an invite code inside its own part of the address', () => {
  assert.equal(signInHref('a&b=c #'), '/auth/login?invite=a%26b%3Dc%20%23');
  assert.equal(inviteHref('a/b?'), '/?invite=a%2Fb%3F');
});

test('reads a role from the label the profile summary gives', () => {
  assert.equal(roleFromLabel('Strategist'), 'strategist');
  assert.equal(roleFromLabel('Not set'), null);
  assert.equal(roleFromLabel(null), null);
});

test('announces what the settings page saved, and warns when Discord roles did not follow', () => {
  assert.deepEqual(savedToast('/team/1/settings?saved=range'), { text: 'Rank range saved.', tone: 'done' });
  assert.equal(savedToast('/team/1/settings?saved=invite')?.tone, 'done');
  assert.equal(savedToast('/team/1/settings?saved=tier')?.tone, 'done');
  assert.equal(savedToast('/team/1/settings?saved=removed')?.tone, 'done');
  assert.equal(savedToast('/team/1/settings?saved=roles')?.tone, 'error');
  assert.match(savedToast('/team/1/settings?saved=roles')!.text, /#team-log/);
  assert.equal(savedToast('/team/1/settings?saved=constructor'), null);
  assert.equal(savedToast('/dashboard'), null);
  assert.equal(savedToast(undefined), null);
});

test('groups the ranks by name, keeping every division in order', () => {
  const groups = rankGroups(RANKS);
  assert.deepEqual(groups.map((group) => group.name), [
    'Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Grandmaster', 'Celestial', 'Eternity',
    'One Above All'
  ]);
  assert.deepEqual(groups[0].ranks, [
    { name: 'Bronze III', index: 0 }, { name: 'Bronze II', index: 1 }, { name: 'Bronze I', index: 2 }
  ]);
  assert.deepEqual(groups.flatMap((group) => group.ranks.map((rank) => rank.index)),
    RANKS.map((_, index) => index));
});

test('describes the chosen opponent range and refuses one that runs backwards', () => {
  assert.deepEqual(rangeSummary(RANKS, 'Gold II', 'Platinum III'), {
    from: 7, to: 9, valid: true, text: 'Gold II to Platinum III, 3 of 23 ranks'
  });
  assert.equal(rangeSummary(RANKS, 'Eternity', 'Eternity').text, 'Only Eternity, 1 of 23 ranks');
  const backwards = rangeSummary(RANKS, 'Gold I', 'Gold III');
  assert.equal(backwards.valid, false);
  assert.equal(backwards.text, 'Pick a highest rank that is not below the lowest.');
  assert.equal(rangeSummary(RANKS, 'Gold', 'Gold I').valid, false);
});

test('searches the roster by Discord name or game account', () => {
  const members = [{ name: 'Moss', account: 'MossyTank' }, { name: 'Sol', account: null }];
  assert.deepEqual(filterMembers(members, '  '), members);
  assert.deepEqual(filterMembers(members, 'TANK').map((member) => member.name), ['Moss']);
  assert.deepEqual(filterMembers(members, ' so ').map((member) => member.name), ['Sol']);
  assert.deepEqual(filterMembers(members, 'zzz'), []);
});

test('takes a whole first character for an avatar', () => {
  assert.equal(initial('moss'), 'M');
  assert.equal(initial('  sol'), 'S');
  assert.equal(initial('🦊 fox'), '🦊');
  assert.equal(initial(''), '?');
});
