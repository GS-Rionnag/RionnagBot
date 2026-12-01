/** Times and dates as the player reads them. */
import { SESSION_SECONDS } from '../../../app/src/lib/scrims.ts';

const cache = new Map<string, Intl.DateTimeFormat>();
function formatter(options: Intl.DateTimeFormatOptions) {
  const key = JSON.stringify(options);
  let found = cache.get(key);
  if (!found) cache.set(key, (found = new Intl.DateTimeFormat('en-US', options)));
  return found;
}

// Intl puts no-break (160), thin (8201) and narrow no-break (8239) spaces around times;
// plain spaces read and wrap the same.
const ODD_SPACES = new RegExp(`[${String.fromCharCode(160, 8201, 8239)}]`, 'g');
const spaced = (text: string) => text.replace(ODD_SPACES, ' ');

export const clock = (start: number, zone: string) =>
  spaced(formatter({ timeZone: zone, hour: 'numeric', minute: '2-digit' }).format(start * 1000));

export const range = (start: number, zone: string, end = start + SESSION_SECONDS) =>
  spaced(formatter({ timeZone: zone, hour: 'numeric', minute: '2-digit' })
    .formatRange(start * 1000, end * 1000));

/** A calendar date written as `YYYY-MM-DD`. */
export const dayLabel = (day: string, length: 'short' | 'long' = 'short') =>
  formatter({ timeZone: 'UTC', weekday: length, month: length, day: 'numeric' }).format(new Date(day));

/** "Sat, Nov 28 · 8:30 PM" for a start, on the player's clock. */
export const startLabel = (start: number, zone: string) =>
  spaced(formatter({ timeZone: zone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })
    .format(start * 1000));

/** The calendar date of a moment on the player's clock, as `YYYY-MM-DD`. */
export const localDate = (start: number, zone: string) =>
  formatter({ timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
    .formatToParts(start * 1000)
    .reduce((date, { type, value }) => {
      if (type === 'year') date[0] = value;
      if (type === 'month') date[1] = value;
      if (type === 'day') date[2] = value;
      return date;
    }, ['', '', ''])
    .join('-');

const UNITS =[['days', 86400], ['hrs', 3600], ['min', 60], ['sec', 1]] as const;

/** Time remaining, from the largest unit that has started: at most three units. */
export function timeLeft(seconds: number): [number, string][] {
  let rest = Math.max(0, Math.floor(seconds));
  const parts = UNITS.map(([unit, size]): [number, string] => {
    const value = Math.floor(rest / size);
    rest -= value * size;
    return [value, unit];
  });
  const first = parts.findIndex(([value]) => value > 0);
  const from = Math.min(first < 0 ? 2 : first, 2);
  return parts.slice(from, from + 3);
}
