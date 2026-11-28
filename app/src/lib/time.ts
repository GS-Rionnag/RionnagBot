/**
 * Wall-clock times in IANA time zones. Used by the browser and the server (including
 * under plain Node). A "wall time" is the local clock reading written as if it were UTC
 * milliseconds.
 */

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;
/** Excludes fixed offsets such as +05:00, which Intl also accepts. */
const ZONE_NAME = /^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/;

export function isTimeZone(value: string): boolean {
	if (value.length > 64 || !ZONE_NAME.test(value)) return false;
	try {
		new Intl.DateTimeFormat('en-US', { timeZone: value });
		return true;
	} catch {
		return false;
	}
}

/** Offered first in the time zone list, by the names people use. */
export const COMMON_ZONES: readonly (readonly [zone: string, label: string])[] = [
	['America/New_York', 'US Eastern (New York)'],
	['America/Chicago', 'US Central (Chicago)'],
	['America/Denver', 'US Mountain (Denver)'],
	['America/Phoenix', 'US Arizona (Phoenix)'],
	['America/Los_Angeles', 'US Pacific (Los Angeles)'],
	['America/Anchorage', 'US Alaska (Anchorage)'],
	['Pacific/Honolulu', 'US Hawaii (Honolulu)'],
	['Europe/London', 'UK (London)'],
	['Europe/Berlin', 'Central Europe (Berlin)']
];

export const listTimeZones = (): string[] => ['UTC', ...Intl.supportedValuesOf('timeZone')];

/** "Buenos Aires (America)" rather than America/Argentina/Buenos_Aires. */
export function zoneLabel(zone: string): string {
	const common = COMMON_ZONES.find(([name]) => name === zone);
	if (common) return common[1];
	const parts = zone.split('/');
	const city = parts.at(-1)!.replaceAll('_', ' ');
	return parts.length > 1 ? `${city} (${parts[0]})` : city;
}

const formats = new Map<string, Intl.DateTimeFormat>();

function format(zone: string): Intl.DateTimeFormat {
	let found = formats.get(zone);
	if (!found) {
		found = new Intl.DateTimeFormat('en-US', {
			timeZone: zone,
			hourCycle: 'h23',
			year: 'numeric',
			month: 'numeric',
			day: 'numeric',
			hour: 'numeric',
			minute: 'numeric',
			second: 'numeric'
		});
		formats.set(zone, found);
	}
	return found;
}

export function wallTime(zone: string, instantMs: number): number {
	const parts: Partial<Record<Intl.DateTimeFormatPartTypes, number>> = {};
	for (const { type, value } of format(zone).formatToParts(instantMs)) parts[type] = Number(value);
	const { year, month, day, hour, minute, second } = parts as Record<string, number>;
	return Date.UTC(year, month - 1, day, hour, minute, second);
}

/**
 * The moment a local clock shows `wallMs` (whole minutes). When the clock shows it twice,
 * a start takes the later moment and an end the earlier one, so availability is never
 * overstated. When a clock change skips it, the answer is the moment of the jump.
 */
export function instantFor(zone: string, wallMs: number, edge: 'start' | 'end'): number {
	const offset = (instant: number) => wallTime(zone, instant) - instant;
	const guesses = [-DAY_MS, 0, DAY_MS].map((shift) => wallMs - offset(wallMs + shift));
	const shown = guesses.filter((instant) => wallTime(zone, instant) === wallMs);
	if (shown.length) return edge === 'start' ? Math.max(...shown) : Math.min(...shown);

	let before = Math.min(...guesses);
	let after = Math.max(...guesses);
	const newOffset = offset(after);
	while (after - before > MINUTE_MS) {
		const middle = before + Math.floor((after - before) / (2 * MINUTE_MS)) * MINUTE_MS;
		if (offset(middle) === newOffset) after = middle;
		else before = middle;
	}
	return after;
}
