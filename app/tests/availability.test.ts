import { describe, expect, test } from 'vitest';
import {
	availabilityIntervals,
	blocksToSlots,
	describeWeek,
	hourLabel,
	SLOT_COUNT,
	slotsToBlocks,
	type Block
} from '../src/lib/availability.ts';
import { COMMON_ZONES, isTimeZone, listTimeZones, zoneLabel } from '../src/lib/time.ts';

const MON = 0;
const FRI = 4;
const SAT = 5;
const SUN = 6;
const NY = 'America/New_York';

/** Grid slots for a column from one clock hour up to another; 24 and up is after midnight. */
const hours = (column: number, from: number, to: number) =>
	Array.from({ length: to - from }, (_, i) => column * 24 + (from - 6) + i);
const block = (day: number, from: number, to: number): Block => ({
	day,
	start: from * 60,
	end: to * 60
});
const utc = (text: string) => Date.parse(`${text}Z`) / 1000;
const within = (blocks: Block[], zone: string, from: string, to: string) =>
	availabilityIntervals(blocks, zone, utc(from), utc(to));

describe('grid to blocks', () => {
	test('an overnight run belongs to the day it starts on', () => {
		expect(slotsToBlocks(hours(FRI, 22, 26))).toEqual([block(FRI, 22, 26)]);
	});

	test('a run that starts after midnight belongs to the next weekday', () => {
		expect(slotsToBlocks(hours(FRI, 25, 28))).toEqual([block(SAT, 1, 4)]);
		expect(slotsToBlocks(hours(SUN, 25, 28))).toEqual([block(MON, 1, 4)]);
	});

	test('keeps several blocks a day and splits only at the 6 AM column edge', () => {
		const slots = [...hours(MON, 8, 10), ...hours(MON, 19, 23), ...hours(MON, 28, 30)];
		expect(slotsToBlocks([...slots, ...hours(1, 6, 8)])).toEqual([
			block(MON, 8, 10),
			block(MON, 19, 23),
			block(1, 4, 6),
			block(1, 6, 8)
		]);
	});

	test('ignores repeats and slots outside the week', () => {
		expect(slotsToBlocks([-1, SLOT_COUNT, 1.5])).toEqual([]);
		expect(slotsToBlocks([0, 0])).toEqual([block(MON, 6, 7)]);
	});

	test('survives a round trip', () => {
		const everything = Array.from({ length: SLOT_COUNT }, (_, i) => i);
		const scattered = everything.filter((i) => (i * 7919) % 13 < 5);
		for (const slots of [everything, scattered, []]) {
			const blocks = slotsToBlocks(slots);
			expect([...blocksToSlots(blocks)].sort((a, b) => a - b)).toEqual(slots);
			for (const b of blocks) expect(b.end - b.start).toBeLessThanOrEqual(1440);
			expect(new Set(blocks.map((b) => `${b.day}:${b.start}`)).size).toBe(blocks.length);
		}
	});
});

describe('week summary', () => {
	test('uses plain clock labels', () => {
		expect([0, 1, 11, 12, 13, 23, 24, 30].map(hourLabel)).toEqual([
			'12 AM',
			'1 AM',
			'11 AM',
			'12 PM',
			'1 PM',
			'11 PM',
			'12 AM',
			'6 AM'
		]);
	});

	test('groups by the evening a time belongs to', () => {
		const blocks = [block(FRI, 18, 20), block(FRI, 22, 26), block(SUN, 1, 3)];
		expect(describeWeek(blocks)).toEqual([
			{ day: FRI, ranges: ['6 PM – 8 PM', '10 PM – 2 AM'] },
			{ day: SAT, ranges: ['1 AM – 3 AM (after midnight)'] }
		]);
		expect(describeWeek([])).toEqual([]);
		expect(describeWeek([block(MON, 6, 30)])).toEqual([{ day: MON, ranges: ['All day'] }]);
	});
});

describe('time zones', () => {
	test('accepts IANA names only', () => {
		for (const good of [NY, 'Asia/Kolkata', 'Asia/Calcutta', 'UTC', 'Etc/GMT+5']) {
			expect(isTimeZone(good), good).toBe(true);
		}
		for (const bad of ['', '+05:00', 'Mars/Base', 'Eastern Time (ET)', 'America/New_York ']) {
			expect(isTimeZone(bad), bad).toBe(false);
		}
	});
});

describe('time zone names', () => {
	test('offer every zone, including UTC, once', () => {
		const zones = listTimeZones();
		expect(zones).toEqual(expect.arrayContaining(['UTC', 'Europe/London', 'America/New_York']));
		expect(new Set(zones).size).toBe(zones.length);
		expect(zones.every(isTimeZone)).toBe(true);
	});

	test('read naturally', () => {
		expect(zoneLabel(NY)).toBe('US Eastern (New York)');
		expect(zoneLabel('America/Argentina/Buenos_Aires')).toBe('Buenos Aires (America)');
		expect(zoneLabel('UTC')).toBe('UTC');
		for (const [zone] of COMMON_ZONES) expect(isTimeZone(zone), zone).toBe(true);
	});
});

describe('availability in real time', () => {
	// US clocks jump from 2 AM to 3 AM on 2027-03-14 and repeat 1 AM on 2027-11-07.
	const spring = ['2027-03-13T12:00', '2027-03-14T23:00'] as const;
	const autumn = ['2027-11-06T12:00', '2027-11-07T23:00'] as const;

	test('an overnight block loses the skipped hour', () => {
		expect(within([block(SAT, 22, 26)], NY, ...spring)).toEqual([
			[utc('2027-03-14T03:00'), utc('2027-03-14T07:00')]
		]);
	});

	test('an overnight block gains the repeated hour', () => {
		expect(within([block(SAT, 22, 27)], NY, ...autumn)).toEqual([
			[utc('2027-11-07T02:00'), utc('2027-11-07T08:00')]
		]);
	});

	test('a skipped clock time means the moment the clocks jump', () => {
		expect(within([block(SUN, 2, 4)], NY, ...spring)).toEqual([
			[utc('2027-03-14T07:00'), utc('2027-03-14T08:00')]
		]);
		expect(within([block(SUN, 2, 3)], NY, ...spring)).toEqual([]);
	});

	test('a repeated clock time takes the cautious side', () => {
		expect(within([block(SUN, 1, 2)], NY, ...autumn)).toEqual([
			[utc('2027-11-07T06:00'), utc('2027-11-07T07:00')]
		]);
		expect(within([block(SUN, 0, 1)], NY, ...autumn)).toEqual([
			[utc('2027-11-07T04:00'), utc('2027-11-07T05:00')]
		]);
	});

	test('blocks that touch stay one interval, even across the repeated hour', () => {
		expect(within([block(SUN, 0, 1), block(SUN, 1, 3)], NY, ...autumn)).toEqual([
			[utc('2027-11-07T04:00'), utc('2027-11-07T08:00')]
		]);
		expect(
			within([block(SAT, 4, 6), block(SAT, 6, 10)], 'UTC', '2027-06-05T00:00', '2027-06-06T00:00')
		).toEqual([[utc('2027-06-05T04:00'), utc('2027-06-05T10:00')]]);
	});

	test('handles half-hour zones', () => {
		expect(
			within([block(MON, 19, 21)], 'Asia/Kolkata', '2027-03-15T00:00', '2027-03-16T00:00')
		).toEqual([[utc('2027-03-15T13:30'), utc('2027-03-15T15:30')]]);
	});

	test('a Sunday night reaches into Monday, clipped to the window', () => {
		expect(
			within([block(SUN, 23, 26)], 'UTC', '2027-06-07T00:30', '2027-06-07T12:00')
		).toEqual([[utc('2027-06-07T00:30'), utc('2027-06-07T02:00')]]);
	});

	test('repeats weekly across a longer window', () => {
		const found = within([block(MON, 19, 21)], NY, '2027-03-01T00:00', '2027-03-22T00:00');
		// The same wall clock is one hour earlier in UTC after the March change.
		expect(found.map(([start]) => new Date(start * 1000).toISOString().slice(0, 16))).toEqual([
			'2027-03-02T00:00',
			'2027-03-09T00:00',
			'2027-03-15T23:00'
		]);
	});
});
