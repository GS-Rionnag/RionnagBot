/**
 * Weekly availability. Members pick hours on a grid whose columns run from 6 AM to 6 AM, so
 * a late night stays with the evening it belongs to. It is stored as blocks in the member's
 * own time zone: a block belongs to the weekday it starts on, and one that crosses midnight
 * ends above 1440 minutes. Used by the browser and the server.
 */
import { instantFor, wallTime } from './time.ts';

export interface Block {
	/** 0 (Monday) to 6. */
	day: number;
	/** Minutes after midnight at the start of `day`. */
	start: number;
	end: number;
}

export const DAY_NAMES = [
	'Monday',
	'Tuesday',
	'Wednesday',
	'Thursday',
	'Friday',
	'Saturday',
	'Sunday'
] as const;
export const DAY_START_HOUR = 6;
/** One-hour grid cells. Slot = column * 24 + row, and row 0 is 6 AM. */
export const SLOT_COUNT = 7 * 24;

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

/** 0 to 47: hours past 24 are early the next day. */
export function hourLabel(hour: number): string {
	const clock = hour % 24;
	return `${clock % 12 || 12} ${clock < 12 ? 'AM' : 'PM'}`;
}

/** Unbroken selections in each column, as clock hours from 6 up to 30. */
function columnRuns(slots: ReadonlySet<number>) {
	const runs: { column: number; from: number; to: number }[] = [];
	for (let column = 0; column < 7; column++) {
		let from: number | null = null;
		for (let row = 0; row <= 24; row++) {
			const chosen = row < 24 && slots.has(column * 24 + row);
			if (chosen) from ??= row;
			else if (from !== null) {
				runs.push({ column, from: from + DAY_START_HOUR, to: row + DAY_START_HOUR });
				from = null;
			}
		}
	}
	return runs;
}

export function slotsToBlocks(slots: Iterable<number>): Block[] {
	return columnRuns(new Set(slots))
		.map(({ column, from, to }) => {
			const nextDay = from >= 24 ? 1 : 0;
			return {
				day: (column + nextDay) % 7,
				start: (from - nextDay * 24) * 60,
				end: (to - nextDay * 24) * 60
			};
		})
		.sort((a, b) => a.day - b.day || a.start - b.start);
}

export function blocksToSlots(blocks: readonly Block[]): Set<number> {
	const slots = new Set<number>();
	for (const { day, start, end } of blocks) {
		for (let hour = Math.ceil(start / 60); (hour + 1) * 60 <= end; hour++) {
			slots.add((day * 24 + hour - DAY_START_HOUR + SLOT_COUNT) % SLOT_COUNT);
		}
	}
	return slots;
}

/** Plain-language times, listed under the grid column (evening) they belong to. */
export function describeWeek(blocks: readonly Block[]): { day: number; ranges: string[] }[] {
	const days = new Map<number, string[]>();
	for (const { column, from, to } of columnRuns(blocksToSlots(blocks))) {
		const range =
			to - from === 24
				? 'All day'
				: `${hourLabel(from)} – ${hourLabel(to)}${from >= 24 ? ' (after midnight)' : ''}`;
		days.set(column, [...(days.get(column) ?? []), range]);
	}
	return [...days].map(([day, ranges]) => ({ day, ranges }));
}

type Interval = [number, number];

function merge(intervals: Interval[]): Interval[] {
	const merged: Interval[] = [];
	for (const [start, end] of [...intervals].sort((a, b) => a[0] - b[0])) {
		const last = merged.at(-1);
		if (last && start <= last[1]) last[1] = Math.max(last[1], end);
		else merged.push([start, end]);
	}
	return merged;
}

/** When the member is free between two moments, as merged [start, end] Unix seconds. */
export function availabilityIntervals(
	blocks: readonly Block[],
	zone: string,
	fromS: number,
	toS: number
): Interval[] {
	if (toS <= fromS) return [];
	// Start two local days early so an overnight block that reaches into the window counts.
	const first = Math.floor(wallTime(zone, fromS * 1000) / DAY_MS) - 2;
	const last = Math.floor(wallTime(zone, toS * 1000) / DAY_MS) + 1;
	const local: Interval[] = [];
	for (let date = first; date <= last; date++) {
		const midnight = date * DAY_MS;
		const day = (new Date(midnight).getUTCDay() + 6) % 7;
		for (const block of blocks) {
			if (block.day !== day) continue;
			local.push([midnight + block.start * MINUTE_MS, midnight + block.end * MINUTE_MS]);
		}
	}
	// Join touching blocks on the local clock first, so a clock change cannot split them.
	const real = merge(local).map(
		([start, end]): Interval => [
			instantFor(zone, start, 'start') / 1000,
			instantFor(zone, end, 'end') / 1000
		]
	);
	return merge(real.filter(([start, end]) => end > start))
		.map(([start, end]): Interval => [Math.max(start, fromS), Math.min(end, toS)])
		.filter(([start, end]) => end > start);
}
