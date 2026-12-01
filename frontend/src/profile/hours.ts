/** The weekly hours a player picks: naming them, painting them and putting them into words. */
import { DAY_NAMES, DAY_START_HOUR, hourLabel, SLOT_COUNT } from '../../../app/src/lib/availability.ts';
import { paintRange, slotAt, slotOf } from '../lib/week.ts';

/** Clock hours on the grid run from 6 AM to 6 AM, so the last one is 29. */
export const FIRST_HOUR = DAY_START_HOUR;
export const LAST_HOUR = DAY_START_HOUR + 23;

/** The first and last clock hour on screen, both included. */
export interface HourRange {
  from: number;
  to: number;
}

export const EVENING: HourRange = { from: 17, to: 24 };
export const ALL_DAY: HourRange = { from: FIRST_HOUR, to: LAST_HOUR };

/** The base range, widened until every given cell is in it. */
export function visibleRange(cells: Iterable<number>, base: HourRange = EVENING): HourRange {
  let { from, to } = base;
  for (const cell of cells) {
    const { hour } = slotAt(cell);
    from = Math.min(from, hour);
    to = Math.max(to, hour);
  }
  return { from, to };
}

export const clockName = (hour: number) => `${hourLabel(hour)}${hour >= 24 ? ' next day' : ''}`;

/** A cell in words, for screen readers: color is never the only way to know its state. */
export function cellName(cell: number, on: boolean, gold: boolean) {
  const { day, hour } = slotAt(cell);
  return `${DAY_NAMES[day]} ${clockName(hour)}, ${on ? 'selected' : 'not selected'}${gold ? ', your team needs you' : ''}`;
}

/** Where a navigation key leads from a cell, or null for any other key. */
export function moveCell(cell: number, key: string, range: HourRange): number | null {
  let { day, hour } = slotAt(cell);
  if (key === 'ArrowLeft') day -= 1;
  else if (key === 'ArrowRight') day += 1;
  else if (key === 'ArrowUp') hour -= 1;
  else if (key === 'ArrowDown') hour += 1;
  else if (key === 'Home') day = 0;
  else if (key === 'End') day = 6;
  else if (key === 'PageUp') hour = range.from;
  else if (key === 'PageDown') hour = range.to;
  else return null;
  return slotOf(Math.min(6, Math.max(0, day)), Math.min(range.to, Math.max(range.from, hour)));
}

/** One drag, or one run of Shift and arrows: a rectangle painted over what was there before. */
export interface Stroke {
  base: ReadonlySet<number>;
  anchor: number;
  value: boolean;
}

export const startStroke = (
  slots: ReadonlySet<number>, anchor: number, value = !slots.has(anchor)
): Stroke => ({ base: slots, anchor, value });

export const strokeTo = (stroke: Stroke, cell: number) =>
  paintRange(stroke.base, stroke.anchor, cell, stroke.value);

/** Shift and arrows spread what the player just did: clearing only follows a cleared cell. */
export const extendValue = (anchor: number, last: { cell: number; value: boolean } | null) =>
  !(last && last.cell === anchor && !last.value);

/** How long a finger rests before it paints, so that a quick swipe still scrolls the page. */
export const HOLD_MS = 180;
const SLOP_PX = 10;

export const movedTooFar = (dx: number, dy: number) => Math.hypot(dx, dy) > SLOP_PX;

export function addRange(slots: ReadonlySet<number>, days: readonly number[], from: number, until: number) {
  const result = new Set(slots);
  for (const day of days) {
    for (let hour = from; hour < until; hour++) result.add(slotOf(day, hour));
  }
  return result;
}

export function toggleGroup(chosen: readonly number[], group: readonly number[]) {
  if (group.every((day) => chosen.includes(day))) return chosen.filter((day) => !group.includes(day));
  return [...new Set([...chosen, ...group])].sort((a, b) => a - b);
}

const listed = (parts: string[]) =>
  parts.length < 2 ? parts.join('') : `${parts.slice(0, -1).join(', ')} and ${parts.at(-1)}`;

export function daysLabel(days: readonly number[]) {
  const chosen = [...days].sort((a, b) => a - b);
  if (chosen.length === 7) return 'every day';
  if (chosen.join() === '0,1,2,3,4') return 'weekdays';
  return listed(chosen.map((day) => DAY_NAMES[day]));
}

/** The hours suggested by `?add=`, leaving out anything that is not one. */
export function parseAdd(value: string | null): number[] {
  const cells = (value ?? '').split(',')
    .filter((part) => /^\d{1,3}$/.test(part))
    .map(Number)
    .filter((cell) => cell < SLOT_COUNT);
  return [...new Set(cells)].sort((a, b) => a - b);
}

/** For each day from Monday, its unbroken stretches of chosen hours. */
export function weekRuns(slots: ReadonlySet<number>) {
  return DAY_NAMES.map((_, day) => {
    const runs: { from: number; until: number }[] = [];
    for (let hour = FIRST_HOUR; hour <= LAST_HOUR; hour++) {
      if (!slots.has(slotOf(day, hour))) continue;
      const current = runs.at(-1);
      if (current?.until === hour) current.until = hour + 1;
      else runs.push({ from: hour, until: hour + 1 });
    }
    return runs;
  });
}

/** "8–10 PM", "11 PM – 1 AM". */
export function spanLabel(from: number, until: number) {
  const [start, startHalf] = hourLabel(from).split(' ');
  const [, endHalf] = hourLabel(until).split(' ');
  const span = startHalf === endHalf && until - from < 12
    ? `${start}–${hourLabel(until)}`
    : `${hourLabel(from)} – ${hourLabel(until)}`;
  return from >= 24 ? `${span} (next day)` : span;
}

/** What to say when suggested hours are put into the draft. */
export function addedNotice(added: readonly number[], existing: ReadonlySet<number>): string | null {
  if (!added.length) return null;
  const fresh = new Set(added.filter((cell) => !existing.has(cell)));
  if (!fresh.size) return 'Those hours are already in your week.';
  const parts = weekRuns(fresh).flatMap((runs, day) =>
    runs.map(({ from, until }) => `${DAY_NAMES[day]}s ${spanLabel(from, until)}`));
  const days = new Set([...fresh].map((cell) => slotAt(cell).day)).size;
  const what = parts.length > 4
    ? `${fresh.size} hours across ${days} ${days === 1 ? 'day' : 'days'}`
    : listed(parts);
  return `Added ${what}. Save to keep them.`;
}

/** Whether a two-hour scrim fits anywhere in the week. */
export const fitsScrim = (slots: ReadonlySet<number>) =>
  [...slots].some((cell) => slots.has((cell + 1) % SLOT_COUNT));
