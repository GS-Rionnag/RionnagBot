import { describe, expect, test } from 'vitest';
import { SLOT_COUNT } from '../src/lib/availability.ts';
import { insideClockBounds } from '../src/lib/board-filters.ts';
import { rangeSlots, suggestedRange, wallWeek, weeklyRanges } from '../src/lib/weekly-ranges.ts';

describe('weekly range editing', () => {
	test('starts empty and selects exactly eight weekend hours', () => {
		const range = suggestedRange();
		expect(rangeSlots([range])).toEqual([]);
		expect(rangeSlots([{ ...range, days: [5, 6] }])).toHaveLength(8);
	});

	test('round-trips Sunday rollover, early mornings, touching and overlapping ranges', () => {
		const slots = rangeSlots([
			{ days: [6, 4], start: 22, end: 26 },
			{ days: [5], start: 1, end: 3 },
			{ days: [6], start: 20, end: 22 },
			{ days: [0], start: 5, end: 7 },
			{ days: [0], start: 18, end: 19 }
		]);
		expect(slots).toHaveLength(14);
		expect(rangeSlots(weeklyRanges(slots))).toEqual(slots);
		expect(wallWeek(slots)[5]).toEqual([{ start: 0, end: 3 }]);
		expect(wallWeek(slots)[0]).toEqual([{ start: 0, end: 2 }, { start: 5, end: 7 }, { start: 18, end: 19 }]);
	});

	test('keeps all 168 slots across a precision edit', () => {
		const slots = Array.from({ length: SLOT_COUNT }, (_, slot) => slot);
		expect(rangeSlots(weeklyRanges(slots))).toEqual(slots);
	});
});

test('board bounds include the exact minute and wrap through midnight', () => {
	expect(insideClockBounds('20:30', '19:00', '20:30')).toBe(true);
	expect(insideClockBounds('20:00', '20:30', '20:30')).toBe(false);
	expect(insideClockBounds('02:00', '23:30', '02:00')).toBe(true);
	expect(insideClockBounds('02:30', '23:30', '02:00')).toBe(false);
});
