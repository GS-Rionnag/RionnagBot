/** The weekly hours grid: seven day columns of 24 one-hour cells, from 6 AM to 6 AM. */
import { DAY_START_HOUR } from '../../../app/src/lib/availability.ts';
import { SESSION_SECONDS } from '../../../app/src/lib/scrims.ts';
import { wallTime } from '../../../app/src/lib/time.ts';
import { missing } from './sky.ts';
import type { Role, SkySlot } from './types.ts';

const HOUR_MS = 3_600_000;

export const slotOf = (day: number, hour: number) => day * 24 + hour - DAY_START_HOUR;

export const slotAt = (slot: number) => ({
  day: Math.floor(slot / 24),
  hour: (slot % 24) + DAY_START_HOUR
});

/** The weekly cells a two-hour scrim starting then needs, on a clock in `zone`. */
export function coveringSlots(start: number, zone: string): number[] {
  const wall = wallTime(zone, start * 1000);
  const slots: number[] = [];
  for (let time = Math.floor(wall / HOUR_MS) * HOUR_MS; time < wall + SESSION_SECONDS * 1000; time += HOUR_MS) {
    const date = new Date(time);
    const late = date.getUTCHours() < DAY_START_HOUR;
    // Monday is column 0; before 6 AM belongs to the day before.
    const day = (date.getUTCDay() + 6 - (late ? 1 : 0)) % 7;
    slots.push(slotOf(day, date.getUTCHours() + (late ? 24 : 0)));
  }
  return slots;
}

/** Every cell in the rectangle from one corner to the other, set or cleared. */
export function paintRange(slots: ReadonlySet<number>, from: number, to: number, value: boolean) {
  const a = slotAt(from);
  const b = slotAt(to);
  const result = new Set(slots);
  for (let day = Math.min(a.day, b.day); day <= Math.max(a.day, b.day); day++) {
    for (let hour = Math.min(a.hour, b.hour); hour <= Math.max(a.hour, b.hour); hour++) {
      if (value) result.add(slotOf(day, hour));
      else result.delete(slotOf(day, hour));
    }
  }
  return result;
}

/** Hours inside a start where this player, and nobody else needed, would complete the lineup. */
export function wantedSlots(slots: readonly SkySlot[], role: Role | '' | null, zone: string) {
  const wanted = new Set<number>();
  if (!role) return wanted;
  for (const slot of slots) {
    const gaps = missing(slot.others);
    if (!slot.confirmed && gaps.length === 1 && gaps[0] === role) {
      for (const cell of coveringSlots(slot.start, zone)) wanted.add(cell);
    }
  }
  return wanted;
}
