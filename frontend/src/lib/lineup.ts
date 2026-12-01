/** The six places of a lineup, in the order they are drawn. */
import { SCRIM_ROLES } from '../../../app/src/lib/scrims.ts';
import type { Role } from './types.ts';

export interface Named {
  name: string;
  role: Role;
  self: boolean;
}

export type Seat =
  | { role: Role; state: 'joined'; player: Named }
  | { role: Role; state: 'free' | 'open'; player: null };

/**
 * Named players take their role's seats first. `free` counts, by role, further players who
 * could play without having joined; they fill what is left as unnamed places.
 */
export function seats(joined: readonly Named[], free: readonly number[] = [0, 0, 0]): Seat[] {
  return SCRIM_ROLES.flatMap((role, index) => {
    const players = joined.filter((player) => player.role === role);
    return [0, 1].map((place): Seat => {
      if (players[place]) return { role, state: 'joined', player: players[place] };
      const state = place - players.length < free[index] ? 'free' : 'open';
      return { role, state, player: null };
    });
  });
}
