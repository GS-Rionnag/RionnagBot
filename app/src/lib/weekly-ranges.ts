import { blocksToSlots, DAY_START_HOUR, SLOT_COUNT, slotsToBlocks } from './availability.ts';

export interface WeeklyRange {
	days: number[];
	start: number;
	end: number;
}

export const suggestedRange = (): WeeklyRange => ({ days: [], start: 19, end: 23 });

export function rangeSlots(ranges: WeeklyRange[]) {
	return [...blocksToSlots(ranges.flatMap(({ days, start, end }) =>
		days.map((day) => ({ day, start: start * 60, end: end * 60 }))
	))].sort((a, b) => a - b);
}

export function weeklyRanges(slots: number[]): WeeklyRange[] {
	const groups = new Map<string, WeeklyRange>();
	for (const { day, start, end } of slotsToBlocks(slots)) {
		const key = `${start}:${end}`;
		const group = groups.get(key) ?? { days: [], start: start / 60, end: end / 60 };
		group.days.push(day);
		groups.set(key, group);
	}
	return groups.size ? [...groups.values()] : [suggestedRange()];
}

/** Group consecutive local hours for display, independent of the grid's 6 AM boundary. */
export function wallWeek(slots: number[]) {
	const picked = new Set(slots);
	return Array.from({ length: 7 }, (_, day) => {
		const ranges: { start: number; end: number }[] = [];
		for (let hour = 0; hour < 24; hour++) {
			const slot = (day * 24 + hour - DAY_START_HOUR + SLOT_COUNT) % SLOT_COUNT;
			if (!picked.has(slot)) continue;
			const last = ranges.at(-1);
			if (last?.end === hour) last.end++;
			else ranges.push({ start: hour, end: hour + 1 });
		}
		return ranges;
	});
}
