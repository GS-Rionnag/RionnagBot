import assert from 'node:assert/strict';
import test from 'node:test';
import { coveringSlots, paintRange, slotAt, wantedSlots } from '../src/lib/week.ts';
import type { SkySlot } from '../src/lib/types.ts';

const at = (iso: string) => Date.parse(iso) / 1000;
/** Grid columns are days from Monday; rows are hours from 6 AM. */
const cell = (day: number, hour: number) => day * 24 + hour - 6;

test('finds the weekly cells a two-hour scrim needs, on the player’s own clock', () => {
  // Saturday 8 PM Eastern.
  assert.deepEqual(coveringSlots(at('2026-11-29T01:00:00Z'), 'America/New_York'), [cell(5, 20), cell(5, 21)]);
  // A half-hour start touches three hours.
  assert.deepEqual(
    coveringSlots(at('2026-11-29T01:30:00Z'), 'America/New_York'),
    [cell(5, 20), cell(5, 21), cell(5, 22)]
  );
});

test('keeps late nights with the evening they belong to, including Sunday into Monday', () => {
  // Sunday 11 PM UTC runs into Monday: both cells stay in Sunday's column.
  assert.deepEqual(coveringSlots(at('2026-11-29T23:00:00Z'), 'UTC'), [cell(6, 23), cell(6, 24)]);
  // Monday 5 AM belongs to Sunday's column; 6 AM starts Monday's.
  assert.deepEqual(coveringSlots(at('2026-11-30T05:00:00Z'), 'UTC'), [cell(6, 29), cell(0, 6)]);
});

test('reads a grid cell back as a day and an hour', () => {
  assert.deepEqual(slotAt(cell(2, 25)), { day: 2, hour: 25 });
});

test('paints a rectangle between two cells, adding or clearing', () => {
  const start = new Set([cell(0, 19)]);
  const added = paintRange(start, cell(0, 20), cell(1, 21), true);
  assert.deepEqual([...added].sort((a, b) => a - b), [cell(0, 19), cell(0, 20), cell(0, 21), cell(1, 20), cell(1, 21)]);
  const cleared = paintRange(added, cell(1, 21), cell(0, 19), false);
  assert.deepEqual([...cleared], []);
  assert.deepEqual([...start], [cell(0, 19)], 'the earlier selection is left as it was');
});

test('marks the hours where adding the player would complete a lineup', () => {
  const slot = (iso: string, others: [number, number, number]): SkySlot => ({
    start: at(iso), others, me: false, filled: 0, confirmed: false, joined: false
  });
  const slots = [
    slot('2026-11-28T20:00:00Z', [2, 2, 1]),
    slot('2026-11-28T10:00:00Z', [2, 2, 2]),
    slot('2026-12-01T20:00:00Z', [1, 1, 1])
  ];
  assert.deepEqual(wantedSlots(slots, 'strategist', 'UTC'), new Set([cell(5, 20), cell(5, 21)]));
  assert.deepEqual(wantedSlots(slots, 'duelist', 'UTC'), new Set());
  assert.deepEqual(wantedSlots(slots, '', 'UTC'), new Set());
});
