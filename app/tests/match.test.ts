/** Working out, without AI, which advert line a DM means. */
import { describe, expect, test } from 'vitest';
import type { BoardItem } from '../src/lib/server/features/adverts/board.ts';
import { matchDeterministic } from '../src/lib/server/features/conversations/match.ts';

// Saturday 2026-11-28 20:00 in New York (UTC-5) is 2026-11-29 01:00 UTC.
const SAT_8PM_ET = Date.UTC(2026, 10, 29, 1, 0) / 1000;
const HOUR = 3600;

const item = (number: number, startsAt: number, guildId = '100000000000000001'): BoardItem => ({
	number,
	guildId,
	startsAt,
	endsAt: startsAt + 2 * HOUR,
	rankMin: 'Diamond I',
	rankMax: 'Grandmaster III'
});

const items = [
	item(1, SAT_8PM_ET - 2 * HOUR), // 6pm ET
	item(2, SAT_8PM_ET), // 8pm ET Saturday
	item(4, SAT_8PM_ET + 24 * HOUR + 30 * 60) // 8:30pm ET Sunday
];

describe('numbers', () => {
	test.each(['2', '#2', ' #2 ', 'number 2 pls', 'no. 2', 'option #2', '2!'])('%j → item 2', (text) => {
		expect(matchDeterministic(text, items)).toEqual({ kind: 'item', item: 2 });
	});

	test('a number that is not listed is no match', () => {
		expect(matchDeterministic('5', items)).toBeNull();
		expect(matchDeterministic('#5', items)).toBeNull();
	});

	test('two listed numbers ask which one', () => {
		expect(matchDeterministic('#1 or #2', items)).toEqual({ kind: 'choose', items: [1, 2] });
	});

	test('ranks, stacks and long sentences are not item numbers', () => {
		expect(matchDeterministic('diamond 2', items)).toBeNull();
		expect(matchDeterministic('we are a 2 stack', items)).toBeNull();
		expect(matchDeterministic('2v2?', items)).toBeNull();
		expect(
			matchDeterministic('hey we have 2 players free and would like to play sometime soon', items)
		).toBeNull();
	});
});

describe('talk that only has a number in it', () => {
	test.each([
		'give me 2',
		'gimme 2 sec',
		'2 mins',
		'in 2 minutes',
		'2 hrs late',
		'free at 2',
		'around 2?',
		'@ 2',
		'2 more games',
		'2/12'
	])('%j is no item', (text) => {
		expect(matchDeterministic(text, items)).toBeNull();
	});

	const strict = { loneNumbersOnly: true };
	test.each(['2', ' 2! ', '#2', 'number 2 pls'])('in a conversation %j still names item 2', (text) => {
		expect(matchDeterministic(text, items, 'America/New_York', strict)).toEqual({
			kind: 'item',
			item: 2
		});
	});

	test.each(['see you 2', 'we have 2', 'ok 1 sec', 'score was 2 1'])(
		'in a conversation %j names nothing',
		(text) => {
			expect(matchDeterministic(text, items, 'America/New_York', strict)).toBeNull();
		}
	);
});

describe('times', () => {
	test('a time that matches one item in Eastern time', () => {
		expect(matchDeterministic('8pm', items)).toEqual({ kind: 'item', item: 2 });
		expect(matchDeterministic('6 PM works', items)).toEqual({ kind: 'item', item: 1 });
		expect(matchDeterministic('20:00?', items)).toEqual({ kind: 'item', item: 2 });
		expect(matchDeterministic('8:30pm', items)).toEqual({ kind: 'item', item: 4 });
	});

	test('a bare 12:30 can mean just after midnight', () => {
		const midnight = [item(1, SAT_8PM_ET + 4.5 * HOUR)]; // 12:30am ET Sunday
		expect(matchDeterministic('uh i want the 12:30 one', midnight)).toEqual({
			kind: 'item',
			item: 1
		});
		expect(matchDeterministic('12:30am', midnight)).toEqual({ kind: 'item', item: 1 });
	});

	test('the item’s own timestamp', () => {
		expect(matchDeterministic(`<t:${SAT_8PM_ET}:F>`, items)).toEqual({ kind: 'item', item: 2 });
		expect(matchDeterministic(`interested in <t:${SAT_8PM_ET}:R>`, items)).toEqual({
			kind: 'item',
			item: 2
		});
	});

	test('a named time zone is used instead of Eastern', () => {
		// 8pm ET is 1am UK time.
		expect(matchDeterministic('1am uk', items)).toEqual({ kind: 'item', item: 2 });
		expect(matchDeterministic('5pm pst', items)).toEqual({ kind: 'item', item: 2 });
	});

	test('another default time zone', () => {
		expect(matchDeterministic('2am', items, 'Europe/Paris')).toEqual({ kind: 'item', item: 2 });
	});

	test('a time two items share asks which one', () => {
		const twoTeams = [...items, item(7, SAT_8PM_ET, '100000000000000002')];
		expect(matchDeterministic('8pm', twoTeams)).toEqual({ kind: 'choose', items: [2, 7] });
	});

	test('a weekday narrows a time', () => {
		const everyDay = [item(2, SAT_8PM_ET), item(3, SAT_8PM_ET + 24 * HOUR)];
		expect(matchDeterministic('8pm', everyDay)).toEqual({ kind: 'choose', items: [2, 3] });
		expect(matchDeterministic('sunday 8pm', everyDay)).toEqual({ kind: 'item', item: 3 });
		expect(matchDeterministic('sat 8pm', everyDay)).toEqual({ kind: 'item', item: 2 });
	});

	test('a time with no item is no match', () => {
		expect(matchDeterministic('9pm', items)).toBeNull();
	});
});

test('anything else is no match', () => {
	for (const text of ['hi', '', 'interested', '🔥🔥🔥', 'x'.repeat(5000)]) {
		expect(matchDeterministic(text, items)).toBeNull();
	}
	expect(matchDeterministic('2', [])).toBeNull();
});
