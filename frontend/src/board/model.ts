/** The board's decisions that need no screen. */
import { hasFilters } from '../../../app/src/lib/board-filters.ts';
import { SCRIM_ROLES } from '../../../app/src/lib/scrims.ts';
import type { Named } from '../lib/lineup.ts';
import type { BoardFilters, Choice } from '../lib/types.ts';

export function boardQuery({ all, day, at }: { all: boolean; day?: string | null; at?: number | null }) {
  const params = new URLSearchParams();
  if (all) params.set('view', 'all');
  if (day) params.set('day', day);
  if (at !== undefined && at !== null) params.set('at', String(at));
  return params.size ? `?${params}` : '';
}

/** The form fields for the filters in use, in the names the server reads. */
export function filterFields(filters: BoardFilters): [string, string][] {
  if (!hasFilters(filters)) return [];
  const { player, lineup, vacancy, from, until, teammates } = filters;
  return [
    ...(player !== 'any' ? [['player', player]] : []),
    ...(lineup !== 'any' ? [['lineup_state', lineup]] : []),
    ...(vacancy ? [['vacancy', vacancy]] : []),
    ...(from !== null ? [['from', String(from)]] : []),
    ...(until !== null ? [['until', String(until)]] : []),
    ...teammates.map((value) => ['teammate', value])
  ] as [string, string][];
}

/** For each role, how many more players could take it beyond those already seated. */
export function freeCounts(time: Pick<Choice, 'mainRoles'>, seated: readonly Named[]) {
  return SCRIM_ROLES.map((role) =>
    Math.max(0, time.mainRoles[role] - seated.filter((player) => player.role === role).length));
}

export interface Step {
  key: 'lineup' | 'opponent' | 'confirmed';
  label: string;
  state: 'done' | 'active' | 'waiting';
  detail: string;
}

/** What the team's Managers are told about looking for an opponent. */
export interface Search {
  advertNumber: number | null;
  asked: boolean;
  paused: boolean;
}

function searching(search: Search | null) {
  if (!search) return 'Being arranged';
  if (search.paused) return 'Outreach paused';
  if (search.asked) return 'Asked an opponent';
  return search.advertNumber ? `On the advert as #${search.advertNumber}` : 'Waiting for the advert';
}

/** Lineup, opponent, confirmation: the three things between a time and a scrim. */
export function pipeline(time: Pick<Choice, 'filled' | 'ready' | 'confirmed'>, search: Search | null): Step[] {
  const full = time.confirmed || time.ready;
  const opponent = time.confirmed ? 'done' : full ? 'active' : 'waiting';
  return [
    { key: 'lineup', label: 'Lineup', state: full ? 'done' : 'active', detail: time.confirmed ? 'Locked in' : `${time.filled} of 6 in` },
    { key: 'opponent', label: 'Opponent', state: opponent, detail: time.confirmed ? 'Sorted' : full ? searching(search) : 'After a full lineup' },
    { key: 'confirmed', label: 'Confirmed', state: time.confirmed ? 'done' : 'waiting', detail: time.confirmed ? 'It’s on' : 'A Manager decides' }
  ];
}

export function headline(time: Pick<Choice, 'filled' | 'ready' | 'confirmed'>) {
  if (time.confirmed) return 'Confirmed';
  if (time.ready) return 'Full lineup';
  if (time.filled === 5) return 'One seat left';
  return time.filled ? `${6 - time.filled} seats left` : 'Open for players';
}

/** The start before or after this one in the list, if there is one. */
export function stepFrom(times: readonly { start: number }[], start: number, by: 1 | -1) {
  const index = times.findIndex((time) => time.start === start);
  return index < 0 ? null : times[index + by]?.start ?? null;
}
