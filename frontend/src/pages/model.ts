/** What the landing, Home and team pages decide that needs no screen. */
import { ROLE_LABELS, SCRIM_ROLES } from '../../../app/src/lib/scrims.ts';
import type { TeamTime } from '../loaders.ts';
import type { Named } from '../lib/lineup.ts';
import type { Board, Booking, Choice, Role, Team } from '../lib/types.ts';

/** Invented players for the landing page's example, in the order they join. */
const EXAMPLE_JOINS: readonly Named[] = [
  { name: 'Moss', role: 'vanguard', self: false },
  { name: 'Sol', role: 'strategist', self: false },
  { name: 'Kite', role: 'duelist', self: false },
  { name: 'Rowan', role: 'vanguard', self: false },
  { name: 'Ember', role: 'duelist', self: false },
  { name: 'Finch', role: 'strategist', self: false }
];

export const exampleLineup = (joined: number) => EXAMPLE_JOINS.slice(0, Math.max(0, joined));

export const countRoles = (players: readonly Pick<Named, 'role'>[]) =>
  Object.fromEntries(SCRIM_ROLES.map((role) =>
    [role, players.filter((player) => player.role === role).length])) as Record<Role, number>;

const listed = (words: string[]) =>
  words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : words.join('');

/** "Needs 1 Duelist and 2 Strategists", or nothing for a full lineup. */
export function needsText(counts: Record<Role, number>) {
  const gaps = SCRIM_ROLES.flatMap((role) => {
    const short = 2 - counts[role];
    return short > 0 ? [`${short} ${ROLE_LABELS[role]}${short > 1 ? 's' : ''}`] : [];
  });
  return gaps.length ? `Needs ${listed(gaps)}` : '';
}

export function timeStatus(time: Pick<Choice, 'confirmed' | 'ready' | 'filled' | 'counts'>) {
  if (time.confirmed) return time.filled < 6 ? `Confirmed, ${time.filled} of 6 playing` : 'Confirmed';
  if (time.ready) return 'Full lineup, waiting for a manager';
  if (!time.filled) return 'Nobody has joined yet';
  return `${time.filled} of 6 joined. ${needsText(time.counts)}`;
}

export interface NextScrim {
  team: Team;
  timeZone: string;
  booking: Booking;
}

/** The soonest confirmed scrim, on any team, that the player is still in and that has not ended. */
export function nextConfirmed(teams: readonly TeamTime[], now: number): NextScrim | null {
  return teams.flatMap(({ team, board }) => (board?.bookings ?? [])
    .filter((booking) => booking.status === 'confirmed' && booking.playerStatus === 'playing' &&
      booking.endsAt > now)
    .map((booking) => ({ team, timeZone: board!.timeZone, booking })))
    .sort((a, b) => a.booking.startsAt - b.booking.startsAt)[0] ?? null;
}

/** Of the teams' featured times still open, the one closest to a full lineup, then the soonest. */
export function promisingTime(teams: readonly TeamTime[], now: number) {
  return teams.flatMap(({ team, board }): { team: Team; board: Board; time: Choice }[] => {
    const time = board?.selected;
    return time && !time.confirmed && time.start > now ? [{ team, board: board!, time }] : [];
  }).sort((a, b) => b.time.filled - a.time.filled || a.time.start - b.time.start)[0] ?? null;
}

export const timeLink = (guildId: string, start?: number) =>
  `/team/${encodeURIComponent(guildId)}/scrims${start === undefined ? '' : `?at=${start}`}`;

export const fullTeamStarts = (count: number) =>
  `${count || 'No'} full-team start${count === 1 ? '' : 's'} in the next two weeks`;

export const signInHref = (code: string) => `/auth/login?invite=${encodeURIComponent(code)}`;
export const inviteHref = (code: string) => `/?invite=${encodeURIComponent(code)}`;

export const roleFromLabel = (label: string | null) =>
  SCRIM_ROLES.find((role) => ROLE_LABELS[role] === label) ?? null;

export interface Said {
  text: string;
  tone: 'done' | 'error';
}

const SAVED: Record<string, Said> = {
  range: { text: 'Rank range saved.', tone: 'done' },
  invite: { text: 'New invite link ready.', tone: 'done' },
  tier: { text: 'Tier saved.', tone: 'done' },
  removed: { text: 'Player removed.', tone: 'done' },
  roles: { text: 'Saved, but Discord roles could not be changed. See #team-log.', tone: 'error' }
};

/** What to announce when a settings action sends the page back to itself. */
export function savedToast(redirect: string | undefined): Said | null {
  if (!redirect) return null;
  const { pathname, searchParams } = new URL(redirect, 'https://frontend.invalid');
  const saved = searchParams.get('saved') ?? '';
  return pathname.endsWith('/settings') && Object.hasOwn(SAVED, saved) ? SAVED[saved] : null;
}

const DIVISION = / (?:III|II|I)$/;

/** "Gold III", "Gold II" and "Gold I" belong together; the top ranks stand alone. */
export function rankGroups(ranks: readonly string[]) {
  const groups: { name: string; ranks: { name: string; index: number }[] }[] = [];
  ranks.forEach((rank, index) => {
    const name = rank.replace(DIVISION, '');
    const last = groups.at(-1);
    if (last?.name === name) last.ranks.push({ name: rank, index });
    else groups.push({ name, ranks: [{ name: rank, index }] });
  });
  return groups;
}

export function rangeSummary(ranks: readonly string[], minimum: string, maximum: string) {
  const from = ranks.indexOf(minimum);
  const to = ranks.indexOf(maximum);
  const valid = from >= 0 && to >= from;
  const covered = `${to - from + 1} of ${ranks.length} ranks`;
  const text = !valid ? 'Pick a highest rank that is not below the lowest.'
    : from === to ? `Only ${minimum}, ${covered}` : `${minimum} to ${maximum}, ${covered}`;
  return { from, to, valid, text };
}

export function filterMembers<Entry extends { name: string; account: string | null }>(
  members: readonly Entry[], query: string
) {
  const wanted = query.trim().toLowerCase();
  return members.filter(({ name, account }) =>
    !wanted || [name, account ?? ''].some((value) => value.toLowerCase().includes(wanted)));
}

/** A whole character, so an emoji name is not cut in half. */
export const initial = (name: string) => [...name.trim()][0]?.toUpperCase() ?? '?';
