import assert from 'node:assert/strict';
import test from 'node:test';
import {
  addedNotice, addRange, cellName, clockName, daysLabel, extendValue, fitsScrim, moveCell,
  movedTooFar, parseAdd, spanLabel, startStroke, strokeTo, toggleGroup, visibleRange, weekRuns
} from '../src/profile/hours.ts';

/** Grid columns are days from Monday; rows are hours from 6 AM. */
const cell = (day: number, hour: number) => day * 24 + hour - 6;
const sorted = (slots: Iterable<number>) => [...slots].sort((a, b) => a - b);

test('shows the evening by default and widens to include chosen or needed hours', () => {
  assert.deepEqual(visibleRange([]), { from: 17, to: 24 });
  assert.deepEqual(visibleRange([cell(0, 19), cell(6, 22)]), { from: 17, to: 24 });
  assert.deepEqual(visibleRange([cell(2, 9), cell(4, 27)]), { from: 9, to: 27 });
  assert.deepEqual(visibleRange([cell(0, 6), cell(6, 29)]), { from: 6, to: 29 });
});

test('never narrows a range that is already on screen', () => {
  assert.deepEqual(visibleRange([cell(0, 19)], { from: 8, to: 26 }), { from: 8, to: 26 });
});

test('names hours after midnight as the next day', () => {
  assert.equal(clockName(20), '8 PM');
  assert.equal(clockName(24), '12 AM next day');
  assert.equal(clockName(29), '5 AM next day');
});

test('gives every cell a name that says its state in words', () => {
  assert.equal(cellName(cell(5, 20), true, true), 'Saturday 8 PM, selected, your team needs you');
  assert.equal(cellName(cell(5, 20), false, true), 'Saturday 8 PM, not selected, your team needs you');
  assert.equal(cellName(cell(0, 25), false, false), 'Monday 1 AM next day, not selected');
});

test('moves between cells with the arrow keys and stops at the edges of what is shown', () => {
  const range = { from: 17, to: 24 };
  assert.equal(moveCell(cell(2, 20), 'ArrowRight', range), cell(3, 20));
  assert.equal(moveCell(cell(2, 20), 'ArrowLeft', range), cell(1, 20));
  assert.equal(moveCell(cell(2, 20), 'ArrowDown', range), cell(2, 21));
  assert.equal(moveCell(cell(2, 20), 'ArrowUp', range), cell(2, 19));
  assert.equal(moveCell(cell(0, 17), 'ArrowLeft', range), cell(0, 17));
  assert.equal(moveCell(cell(0, 17), 'ArrowUp', range), cell(0, 17));
  assert.equal(moveCell(cell(6, 24), 'ArrowRight', range), cell(6, 24));
  assert.equal(moveCell(cell(6, 24), 'ArrowDown', range), cell(6, 24));
  assert.equal(moveCell(cell(2, 20), 'Home', range), cell(0, 20));
  assert.equal(moveCell(cell(2, 20), 'End', range), cell(6, 20));
  assert.equal(moveCell(cell(2, 20), 'PageUp', range), cell(2, 17));
  assert.equal(moveCell(cell(2, 20), 'PageDown', range), cell(2, 24));
  assert.equal(moveCell(cell(2, 20), 'a', range), null);
});

test('a stroke adds from an empty cell and clears from a chosen one', () => {
  const start = new Set([cell(0, 19)]);
  const adding = startStroke(start, cell(0, 20));
  assert.equal(adding.value, true);
  assert.deepEqual(sorted(strokeTo(adding, cell(1, 21))), [cell(0, 19), cell(0, 20), cell(0, 21), cell(1, 20), cell(1, 21)]);
  // Dragging back restores what the stroke had covered.
  assert.deepEqual(sorted(strokeTo(adding, cell(0, 20))), [cell(0, 19), cell(0, 20)]);
  const clearing = startStroke(start, cell(0, 19));
  assert.equal(clearing.value, false);
  assert.deepEqual(sorted(strokeTo(clearing, cell(0, 19))), []);
});

test('extending with Shift adds, unless the starting cell was just cleared', () => {
  assert.equal(extendValue(cell(0, 20), null), true);
  assert.equal(extendValue(cell(0, 20), { cell: cell(0, 20), value: true }), true);
  assert.equal(extendValue(cell(0, 20), { cell: cell(0, 20), value: false }), false);
  assert.equal(extendValue(cell(0, 20), { cell: cell(1, 20), value: false }), true);
});

test('treats a small wobble as a tap and a longer move as a swipe', () => {
  assert.equal(movedTooFar(3, 4), false);
  assert.equal(movedTooFar(0, 24), true);
  assert.equal(movedTooFar(-24, 0), true);
});

test('adds one time range to each chosen day and keeps the rest', () => {
  const before = new Set([cell(0, 9)]);
  const after = addRange(before, [4, 5], 23, 26);
  assert.deepEqual(sorted(after), [
    cell(0, 9), cell(4, 23), cell(4, 24), cell(4, 25), cell(5, 23), cell(5, 24), cell(5, 25)
  ]);
  assert.deepEqual(sorted(before), [cell(0, 9)]);
  assert.deepEqual(sorted(addRange(before, [], 19, 21)), [cell(0, 9)]);
  assert.deepEqual(sorted(addRange(new Set(), [0], 21, 21)), []);
});

test('a day group turns all its days on, or off when they are all on', () => {
  assert.deepEqual(toggleGroup([], [5, 6]), [5, 6]);
  assert.deepEqual(toggleGroup([0, 5], [5, 6]), [0, 5, 6]);
  assert.deepEqual(toggleGroup([0, 5, 6], [5, 6]), [0]);
  assert.deepEqual(toggleGroup([3], [3]), []);
});

test('names a choice of days the short way', () => {
  assert.equal(daysLabel([0, 1, 2, 3, 4, 5, 6]), 'every day');
  assert.equal(daysLabel([4, 0, 1, 2, 3]), 'weekdays');
  assert.equal(daysLabel([5, 6]), 'Saturday and Sunday');
  assert.equal(daysLabel([2]), 'Wednesday');
  assert.equal(daysLabel([0, 2, 4]), 'Monday, Wednesday and Friday');
});

test('reads suggested hours from the address and ignores what is not an hour', () => {
  assert.deepEqual(parseAdd('86,87'), [86, 87]);
  assert.deepEqual(parseAdd('87,86,86,0,167'), [0, 86, 87, 167]);
  assert.deepEqual(parseAdd('168,-1,1.5,abc,,1e2, 12 ,0009'), []);
  assert.deepEqual(parseAdd(''), []);
  assert.deepEqual(parseAdd(null), []);
});

test('lists each day’s unbroken stretches', () => {
  const runs = weekRuns(new Set([cell(0, 19), cell(0, 20), cell(0, 23), cell(6, 29)]));
  assert.equal(runs.length, 7);
  assert.deepEqual(runs[0], [{ from: 19, until: 21 }, { from: 23, until: 24 }]);
  assert.deepEqual(runs[1], []);
  assert.deepEqual(runs[6], [{ from: 29, until: 30 }]);
});

test('writes a stretch of hours the short way', () => {
  assert.equal(spanLabel(20, 22), '8–10 PM');
  assert.equal(spanLabel(10, 13), '10 AM – 1 PM');
  assert.equal(spanLabel(23, 25), '11 PM – 1 AM');
  assert.equal(spanLabel(25, 27), '1–3 AM (next day)');
});

test('says which suggested hours were added', () => {
  assert.equal(
    addedNotice([cell(3, 20), cell(3, 21)], new Set()),
    'Added Thursdays 8–10 PM. Save to keep them.'
  );
  assert.equal(
    addedNotice([cell(3, 20), cell(4, 19)], new Set()),
    'Added Thursdays 8–9 PM and Fridays 7–8 PM. Save to keep them.'
  );
  // Only the hours that are new are named.
  assert.equal(
    addedNotice([cell(3, 20), cell(3, 21)], new Set([cell(3, 20)])),
    'Added Thursdays 9–10 PM. Save to keep them.'
  );
  assert.equal(
    addedNotice([cell(3, 20)], new Set([cell(3, 20)])),
    'Those hours are already in your week.'
  );
  assert.equal(addedNotice([], new Set()), null);
  assert.equal(
    addedNotice([cell(0, 20), cell(1, 20), cell(2, 20), cell(3, 20), cell(4, 20)], new Set()),
    'Added 5 hours across 5 days. Save to keep them.'
  );
});

test('knows whether any two hours in a row are free, even across 6 AM', () => {
  assert.equal(fitsScrim(new Set()), false);
  assert.equal(fitsScrim(new Set([cell(0, 19), cell(0, 21), cell(1, 20)])), false);
  assert.equal(fitsScrim(new Set([cell(0, 19), cell(0, 20)])), true);
  assert.equal(fitsScrim(new Set([cell(0, 29), cell(1, 6)])), true);
  assert.equal(fitsScrim(new Set([cell(6, 29), cell(0, 6)])), true);
});
