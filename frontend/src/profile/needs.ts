/** Where a player's teams are only missing them, and how much of that their hours would fill. */
import { SCRIM_ROLES, SLOT_SECONDS } from '../../../app/src/lib/scrims.ts';
import { isTimeZone } from '../../../app/src/lib/time.ts';
import { missing } from '../lib/sky.ts';
import type { Role, SkySlot } from '../lib/types.ts';
import { coveringSlots, wantedSlots } from '../lib/week.ts';

export type Skies = readonly { sky: { slots: readonly SkySlot[] } }[];

const asRole = (value: string): Role | null =>
  (SCRIM_ROLES as readonly string[]).includes(value) ? (value as Role) : null;

/** Hours, from any of the player's teams, inside a time that is only missing them. */
export function goldCells(skies: Skies, role: string, zone: string): Set<number> {
  const main = asRole(role);
  if (!main || !isTimeZone(zone)) return new Set();
  return new Set(skies.flatMap(({ sky }) => [...wantedSlots(sky.slots, main, zone)]));
}

/** A start one team could field if this player's hours covered it. */
export interface Need {
  team: number;
  start: number;
  cells: number[];
}

export function lineupNeeds(skies: Skies, role: string, zone: string): Need[] {
  const main = asRole(role);
  if (!main || !isTimeZone(zone)) return [];
  return skies.flatMap(({ sky }, team) => sky.slots
    .filter((slot) => {
      const gaps = missing(slot.others);
      return !slot.confirmed && gaps.length === 1 && gaps[0] === main;
    })
    .sort((a, b) => a.start - b.start)
    .map((slot) => ({ team, start: slot.start, cells: coveringSlots(slot.start, zone) })));
}

/** Full-team times the chosen hours would complete. Starts half an hour apart are one time. */
export function completedWindows(needs: readonly Need[], slots: ReadonlySet<number>): number {
  let count = 0;
  let previous: Need | null = null;
  for (const need of needs) {
    if (!need.cells.every((cell) => slots.has(cell))) continue;
    if (previous?.team !== need.team || need.start - previous.start > SLOT_SECONDS) count++;
    previous = need;
  }
  return count;
}
