/**
 * Working out which advert line a DM means without AI: an item number, or a time that only
 * listed items can be at. Anything less certain returns null and is left to the classifier.
 */
import type { BoardItem } from '../adverts/board.ts';

export type DeterministicMatch = { kind: 'item'; item: number } | { kind: 'choose'; items: number[] };

/** Times in a DM are read in this zone unless the DM names another. */
export const DEFAULT_DM_TIME_ZONE = 'America/New_York';

/** Only the start of a long message is read. */
const READ_CHARS = 500;
/** Bare numbers count only in messages this short; `#2` and "number 2" count anywhere. */
const BARE_NUMBER_WORDS = 5;

const ZONES: Record<string, string> = {
	et: 'America/New_York',
	est: 'America/New_York',
	edt: 'America/New_York',
	ct: 'America/Chicago',
	cst: 'America/Chicago',
	cdt: 'America/Chicago',
	mst: 'America/Denver',
	mdt: 'America/Denver',
	pt: 'America/Los_Angeles',
	pst: 'America/Los_Angeles',
	pdt: 'America/Los_Angeles',
	utc: 'UTC',
	gmt: 'UTC',
	uk: 'Europe/London',
	bst: 'Europe/London',
	cet: 'Europe/Paris',
	cest: 'Europe/Paris',
	eet: 'Europe/Athens',
	eest: 'Europe/Athens',
	aest: 'Australia/Sydney',
	aedt: 'Australia/Sydney'
};

const WEEKDAYS: [RegExp, string][] = [
	[/\bsun(day)?\b/, 'Sun'],
	[/\bmon(day)?\b/, 'Mon'],
	[/\btue(s|sday)?\b/, 'Tue'],
	[/\bwed(s|nesday)?\b/, 'Wed'],
	[/\bthu(r|rs|rsday)?\b/, 'Thu'],
	[/\bfri(day)?\b/, 'Fri'],
	[/\bsat(urday)?\b/, 'Sat']
];

const TIMESTAMP = /<t:(\d{1,12})(?::[a-z])?>/g;
const CLOCK = /\b(\d{1,2})(?::([0-5]\d))?\s*(a\.?m\.?|p\.?m\.?)(?![a-z])|\b(\d{1,2}):([0-5]\d)\b/g;
const EXPLICIT_NUMBER = /(?:#|\bno\.?\s*|\bnumber\s*|\bnum\s*|\boption\s*#?|\bitem\s*#?)(\d{1,3})\b/g;
const BARE_NUMBER = /(?<![\w#.:/])(\d{1,3})(?![\w.:/])/g;
/** A message that is one number and nothing else. */
const LONE_NUMBER = /^\s*(\d{1,3})\s*[.!?]*\s*$/;
const RANK_BEFORE =
	/(?:bronze|silver|gold|plat|platinum|dia|diamond|gm|grandmaster|celestial|eternity|top)\s*$/;
const NOT_AN_ITEM_AFTER = /^\s*(?:v\b|vs\b|v\d|stack|man\b|players?\b|people\b|of\b|k\b|rr\b|sr\b)/;
/** "at 9", "give me 2" and "5 mins" are about time. */
const TIME_BEFORE = /(?:@|\b(?:at|around|gimme|give (?:me|us)))\s*$/;
const TIME_AFTER = /^\s*(?:more\s+)?(?:mins?|minutes?|hrs?|hours?|secs?|seconds?|games?|maps?)\b/;

const formatters = new Map<string, Intl.DateTimeFormat>();

function wallClock(unix: number, timeZone: string): { minute: number; weekday: string } {
	let format = formatters.get(timeZone);
	if (!format) {
		format = new Intl.DateTimeFormat('en-US', {
			timeZone,
			hourCycle: 'h23',
			hour: '2-digit',
			minute: '2-digit',
			weekday: 'short'
		});
		formatters.set(timeZone, format);
	}
	const parts = Object.fromEntries(
		format.formatToParts(unix * 1000).map(({ type, value }) => [type, value])
	);
	return { minute: Number(parts.hour) * 60 + Number(parts.minute), weekday: parts.weekday };
}

const result = (numbers: number[]): DeterministicMatch | null => {
	const unique = [...new Set(numbers)].sort((a, b) => a - b);
	if (unique.length === 0) return null;
	return unique.length === 1 ? { kind: 'item', item: unique[0] } : { kind: 'choose', items: unique };
};

/** Minutes after midnight a clock reading may mean. */
function clockMinutes(text: string): number[] {
	const minutes: number[] = [];
	for (const m of text.matchAll(CLOCK)) {
		if (m[3] !== undefined) {
			const hour = Number(m[1]);
			if (hour < 1 || hour > 12) continue;
			const pm = m[3].startsWith('p');
			minutes.push(((hour % 12) + (pm ? 12 : 0)) * 60 + Number(m[2] ?? 0));
		} else {
			const hour = Number(m[4]);
			if (hour > 23) continue;
			const minute = Number(m[5]);
			minutes.push(hour * 60 + minute);
			// "8:30" without am or pm can be either; "12:30" can be just after noon or midnight.
			if (hour >= 1 && hour < 12) minutes.push((hour + 12) * 60 + minute);
			if (hour === 12) minutes.push(minute);
		}
	}
	return minutes;
}

function itemNumbers(text: string, wordCount: number, loneOnly: boolean): number[] {
	const explicit = [...text.matchAll(EXPLICIT_NUMBER)].map((m) => Number(m[1]));
	if (explicit.length) return explicit;
	if (loneOnly) {
		const lone = LONE_NUMBER.exec(text);
		return lone ? [Number(lone[1])] : [];
	}
	if (wordCount > BARE_NUMBER_WORDS) return [];
	const bare: number[] = [];
	for (const m of text.matchAll(BARE_NUMBER)) {
		const before = text.slice(0, m.index);
		const after = text.slice(m.index + m[0].length);
		if (RANK_BEFORE.test(before) || NOT_AN_ITEM_AFTER.test(after)) continue;
		if (TIME_BEFORE.test(before) || TIME_AFTER.test(after)) continue;
		bare.push(Number(m[1]));
	}
	return bare;
}

/**
 * The listed item a DM names, the listed items it could mean (`choose`), or null. Times are read
 * in `timeZone`, or in a zone the message names ("8pm cet"). With `loneNumbersOnly`, for talk
 * inside a conversation, a number without "#" or "number" counts only on its own.
 */
export function matchDeterministic(
	text: string,
	items: readonly BoardItem[],
	timeZone = DEFAULT_DM_TIME_ZONE,
	{ loneNumbersOnly = false } = {}
): DeterministicMatch | null {
	if (items.length === 0) return null;
	const listed = new Set(items.map((item) => item.number));
	const lower = text.slice(0, READ_CHARS).toLowerCase();
	const wordCount = lower.split(/\s+/).filter(Boolean).length;

	const stamps = [...lower.matchAll(TIMESTAMP)].map((m) => Number(m[1]));
	const minutes = clockMinutes(lower.replace(TIMESTAMP, ' '));
	const rest = lower.replace(TIMESTAMP, ' ').replace(CLOCK, ' ');

	const numbers = itemNumbers(rest, wordCount, loneNumbersOnly);
	const byNumber = result(numbers.filter((n) => listed.has(n)));
	if (byNumber) return byNumber;

	if (stamps.length) {
		return result(items.filter((item) => stamps.includes(item.startsAt)).map((i) => i.number));
	}
	if (!minutes.length) return null;
	const zone = (rest.match(/\b[a-z]{2,4}\b/g) ?? []).map((w) => ZONES[w]).find(Boolean) ?? timeZone;
	const days = WEEKDAYS.filter(([pattern]) => pattern.test(rest)).map(([, day]) => day);
	return result(
		items
			.filter((item) => {
				const clock = wallClock(item.startsAt, zone);
				return minutes.includes(clock.minute) && (!days.length || days.includes(clock.weekday));
			})
			.map((item) => item.number)
	);
}
