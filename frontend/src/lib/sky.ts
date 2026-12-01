/** Reading the team sky: how complete each start is, and where one more player would do it. */
import { SCRIM_ROLES, SLOT_SECONDS } from '../../../app/src/lib/scrims.ts';
import { wallTime } from '../../../app/src/lib/time.ts';
import type { Role, SkySlot } from './types.ts';

export type Counts = readonly number[];

/** Players who could take part, by main role, including the viewer when their hours cover it. */
export function totals(slot: SkySlot, viewer: Role | null): number[] {
  return SCRIM_ROLES.map((role, index) => slot.others[index] + Number(slot.me && role === viewer));
}

/** How many of the six main-role seats could be filled. */
export const score = (counts: Counts) => counts.reduce((sum, count) => sum + Math.min(count, 2), 0);

/** One entry for every seat no player could take. */
export function missing(counts: Counts): Role[] {
  return SCRIM_ROLES.flatMap((role, index) => Array<Role>(Math.max(0, 2 - counts[index])).fill(role));
}

export interface Window {
  first: number;
  last: number;
}

/** Starts half an hour apart are one stretch of time. */
function windows(starts: number[]): Window[] {
  const result: Window[] = [];
  for (const start of starts) {
    const current = result.at(-1);
    if (current && start - current.last <= SLOT_SECONDS) current.last = start;
    else result.push({ first: start, last: start });
  }
  return result;
}

const only = (counts: Counts, role: Role) => {
  const gaps = missing(counts);
  return gaps.length === 1 && gaps[0] === role;
};

/** Where the viewer alone is missing: their hours do not cover it and they have not joined. */
export function nudges(slots: readonly SkySlot[], viewer: Role | null): Window[] {
  if (!viewer) return [];
  return windows(slots
    .filter((slot) => !slot.me && !slot.joined && !slot.confirmed && only(slot.others, viewer))
    .map((slot) => slot.start));
}

/** The role whose absence most often leaves the team one player short. */
export function bottleneck(slots: readonly SkySlot[], viewer: Role | null) {
  const open = slots.filter((slot) => !slot.confirmed);
  const ranked = SCRIM_ROLES.map((role) => ({
    role,
    windows: windows(open.filter((slot) => only(totals(slot, viewer), role)).map((slot) => slot.start)).length
  })).sort((a, b) => b.windows - a.windows);
  return ranked[0].windows ? ranked[0] : null;
}

const DAY_MS = 86_400_000;
/** Hours before this belong to the evening before, as on the weekly hours grid. */
const NIGHT_ENDS = 6;

/** The evening a start belongs to and its hour, which runs past 24 after midnight. */
export function nightOf(start: number, zone: string) {
  const wall = wallTime(zone, start * 1000);
  const hour = new Date(wall).getUTCHours();
  const late = hour < NIGHT_ENDS;
  return {
    night: new Date(wall - (late ? DAY_MS : 0)).toISOString().slice(0, 10),
    hour: late ? hour + 24 : hour
  };
}

export interface Cell {
  best: SkySlot;
  score: number;
  starts: SkySlot[];
}

export const cellKey = (night: string, hour: number) => `${night} ${hour}`;

/** Fourteen nights across and the active hours down, each cell led by its fullest start. */
export function nightGrid(slots: readonly SkySlot[], zone: string, viewer: Role | null, now: number) {
  const cells = new Map<string, Cell>();
  const hours: number[] = [];
  let lastNight = '';
  for (const slot of slots) {
    const { night, hour } = nightOf(slot.start, zone);
    const value = slot.confirmed ? 6 : score(totals(slot, viewer));
    const key = cellKey(night, hour);
    const cell = cells.get(key);
    if (!cell) cells.set(key, { best: slot, score: value, starts: [slot] });
    else {
      cell.starts.push(slot);
      if (value > cell.score || (slot.confirmed && !cell.best.confirmed)) {
        cell.best = slot;
        cell.score = value;
      }
    }
    hours.push(hour);
    if (night > lastNight) lastNight = night;
  }
  const first = Date.parse(nightOf(now, zone).night);
  const count = Math.max(14, lastNight ? (Date.parse(lastNight) - first) / DAY_MS + 1 : 0);
  const nights = Array.from({ length: count }, (_, index) =>
    new Date(first + index * DAY_MS).toISOString().slice(0, 10));
  const from = Math.min(...hours);
  const span = hours.length ? Math.max(...hours) - from + 1 : 0;
  return { nights, hours: Array.from({ length: span }, (_, index) => from + index), cells };
}
