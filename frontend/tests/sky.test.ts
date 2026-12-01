import assert from 'node:assert/strict';
import test from 'node:test';
import type { SkySlot } from '../src/lib/types.ts';
import { bottleneck, missing, nightGrid, nudges, score, totals } from '../src/lib/sky.ts';

const HOUR = 3600;
/** Saturday 28 November 2026, 18:00 UTC. */
const SIX = Date.parse('2026-11-28T18:00:00Z') / 1000;

const slot = (start: number, others: [number, number, number], extra: Partial<SkySlot> = {}): SkySlot => ({
  start, others, me: false, filled: 0, confirmed: false, joined: false, ...extra
});

test('counts the viewer with their teammates only when their hours cover the start', () => {
  assert.deepEqual(totals(slot(SIX, [1, 2, 0], { me: true }), 'strategist'), [1, 2, 1]);
  assert.deepEqual(totals(slot(SIX, [1, 2, 0]), 'strategist'), [1, 2, 0]);
  assert.deepEqual(totals(slot(SIX, [1, 2, 0], { me: true }), null), [1, 2, 0]);
});

test('scores a start by how many of the six main-role seats could be filled', () => {
  assert.equal(score([4, 2, 0]), 4);
  assert.equal(score([2, 2, 2]), 6);
  assert.deepEqual(missing([1, 2, 0]), ['vanguard', 'strategist', 'strategist']);
  assert.deepEqual(missing([2, 3, 2]), []);
});

test('nudges the viewer about windows only they could complete, joined into one', () => {
  const slots = [
    slot(SIX, [2, 2, 1]),
    slot(SIX + HOUR / 2, [2, 2, 1]),
    slot(SIX + HOUR, [2, 2, 1], { me: true }),
    slot(SIX + 3 * HOUR, [2, 2, 1]),
    slot(SIX + 5 * HOUR, [1, 2, 1]),
    slot(SIX + 7 * HOUR, [2, 2, 1], { joined: true }),
    slot(SIX + 9 * HOUR, [2, 2, 1], { confirmed: true }),
    slot(SIX + 11 * HOUR, [2, 2, 2])
  ];
  assert.deepEqual(nudges(slots, 'strategist'), [
    { first: SIX, last: SIX + HOUR / 2 },
    { first: SIX + 3 * HOUR, last: SIX + 3 * HOUR }
  ]);
  assert.deepEqual(nudges(slots, 'vanguard'), []);
  assert.deepEqual(nudges(slots, null), []);
});

test('names the role that most often keeps the team one player short', () => {
  const slots = [
    slot(SIX, [2, 2, 1]),
    slot(SIX + HOUR / 2, [2, 2, 1]),
    slot(SIX + 24 * HOUR, [1, 2, 2]),
    slot(SIX + 48 * HOUR, [1, 2, 2]),
    slot(SIX + 72 * HOUR, [1, 2, 2], { me: true }),
    slot(SIX + 96 * HOUR, [0, 2, 2])
  ];
  // Two Vanguard windows against one Strategist window; the viewer's own hours fill the third.
  assert.deepEqual(bottleneck(slots, 'vanguard'), { role: 'vanguard', windows: 2 });
  assert.deepEqual(bottleneck([slot(SIX, [2, 2, 2])], 'vanguard'), null);
});

test('lays the starts out as nights and hours on the viewer’s clock', () => {
  const grid = nightGrid(
    [
      slot(SIX, [1, 0, 0]),
      slot(SIX + HOUR / 2, [2, 2, 2]),
      slot(SIX + 7 * HOUR, [1, 1, 1])
    ],
    'America/New_York',
    null,
    SIX - HOUR
  );
  assert.equal(grid.nights.length, 14);
  assert.deepEqual(grid.nights.slice(0, 2), ['2026-11-28', '2026-11-29']);
  // 1:30 PM and 8 PM Eastern, with the quiet hours between kept so the scale stays even.
  assert.deepEqual(grid.hours, [13, 14, 15, 16, 17, 18, 19, 20]);
  const cell = grid.cells.get('2026-11-28 13');
  // The fuller of the hour's two starts speaks for the hour.
  assert.equal(cell?.best.start, SIX + HOUR / 2);
  assert.equal(cell?.score, 6);
  assert.equal(grid.cells.get('2026-11-28 20')?.score, 3);
});
