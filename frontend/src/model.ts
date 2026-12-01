import { DAY_START_HOUR } from '../../app/src/lib/availability.ts';
import type { Opponent, ScrimRole } from '../../app/src/lib/scrims.ts';
import type { BoardFilters } from '../../app/src/lib/board-filters.ts';
import type { Game } from '../../app/src/lib/server/forms/games.ts';

export type Team = { guildId: string; name: string };
export type Layout = {
  user: { displayName: string; avatarUrl: string | null } | null;
  teams: Team[];
  currentTeam: Team | null;
  profileGame?: string | null;
  owner?: boolean;
};

type Person = { name: string; self: boolean };
type Seat = { displayName: string; role: ScrimRole };
export type Choice = {
  start: number; day: string; localClock: string; fits: boolean; confirmed: boolean;
  filled: number; counts: Record<ScrimRole, number>; ready: boolean; waiting: number;
  joined: boolean; myRole: ScrimRole | null; opponents: Opponent[];
};
export type Choices = {
  days: string[]; selectedDay: string | null; times: Choice[]; selected?: Choice;
  details?: { seated: (Person & { role: ScrimRole })[]; waiting: Person[]; available: Person[] };
  matchCount: number; teammates: { value: string; label: string }[];
  showAll: boolean; outsideHours: boolean; invalidStart: boolean;
};
type Confirmation = { id: number; startsAt: number; endsAt: number };
export type Board = Choices & {
  timeZone: string; gameKey: string; profileSaved: boolean; hasSchedule: boolean; canJoin: boolean;
  bookings: (Confirmation & { status: 'confirmed' | 'cancelled'; playerStatus: 'playing' | 'withdrawn'; role: ScrimRole })[];
  ready: { start: number; lineupKey: string; players: Seat[]; paused: boolean; asked: boolean; advertNumber: number | null }[] | null;
  sessions: (Confirmation & { short: boolean; players: (Seat & { status: 'playing' | 'withdrawn' })[] })[] | null;
};
export type ProfileData = {
  game: Game; editorKey: string; canSearch: boolean; missing: string[];
  edit: 'account' | 'role' | 'hours' | 'details' | null; returnTeam: Team | null;
  saved: { account: { name: string; uid: string } | null; timeZone: string; bestRole: string;
    secondRole: string | null; answers: Record<string, string>; slots: number[] } | null;
  timeZones: string[];
};
export type ActionData = {
  message?: string | null; errors?: Record<string, string>; board?: Choices; filters?: BoardFilters;
  receipt?: string; location?: string; redirect?: string;
};

export function localRedirect(value: string) {
  if (!value.startsWith('/')) return null;
  const base = 'https://frontend.invalid';
  try {
    return new URL(value, base).origin === base ? value : null;
  } catch {
    return null;
  }
}

export function replaceHours(slots: ReadonlySet<number>, days: number[], from: number, until: number) {
  const next = new Set([...slots].filter((slot) => !days.includes(Math.floor(slot / 24))));
  for (const day of days) {
    for (let hour = from; hour < until; hour++) next.add(day * 24 + hour - DAY_START_HOUR);
  }
  return next;
}
