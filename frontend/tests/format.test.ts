import assert from 'node:assert/strict';
import test from 'node:test';
import { clock, dayLabel, localDate, range, timeLeft } from '../src/lib/format.ts';

test('counts down in the two or three largest units that matter', () => {
  assert.deepEqual(timeLeft(2 * 86400 + 3 * 3600 + 125), [[2, 'days'], [3, 'hrs'], [2, 'min']]);
  assert.deepEqual(timeLeft(3600 + 5), [[1, 'hrs'], [0, 'min'], [5, 'sec']]);
  assert.deepEqual(timeLeft(59.4), [[0, 'min'], [59, 'sec']]);
});

test('reads times on the player’s clock', () => {
  const start = Date.parse('2026-11-29T01:30:00Z') / 1000;
  assert.equal(clock(start, 'America/New_York'), '8:30 PM');
  assert.equal(range(start, 'America/New_York'), '8:30 – 10:30 PM');
  assert.equal(localDate(start, 'America/New_York'), '2026-11-28');
  assert.equal(localDate(start, 'Europe/London'), '2026-11-29');
  assert.equal(dayLabel('2026-11-28'), 'Sat, Nov 28');
  assert.equal(dayLabel('2026-11-28', 'long'), 'Saturday, November 28');
});
