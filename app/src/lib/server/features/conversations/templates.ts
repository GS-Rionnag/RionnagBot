/**
 * Every message the assistant account sends on its own. They are fixed: a person's words and
 * AI answers only choose between them and fill in listed numbers and times.
 */
import type { BoardItem } from '../adverts/board.ts';

type Listed = Pick<BoardItem, 'number' | 'startsAt' | 'rankMin' | 'rankMax'>;

export const gotIt = (item: Listed) =>
	`Got it, #${item.number}: <t:${item.startsAt}:F>. A team manager will reply here shortly.`;

export const whichOne = (items: readonly Listed[]) =>
	[
		'Which one? Reply with the number:',
		...[...items]
			.sort((a, b) => a.startsAt - b.startsAt || a.number - b.number)
			.map((i) => `${i.number}. <t:${i.startsAt}:F> (${i.rankMin} - ${i.rankMax})`)
	].join('\n');

export const noted = (number: number) => `Noted #${number}, we'll get to it after this one`;
