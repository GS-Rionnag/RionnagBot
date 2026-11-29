/**
 * Every message the assistant account sends on its own. They are fixed: a person's words and
 * AI answers only choose between them and fill in listed numbers and times.
 */
import type { BoardItem } from '../adverts/board.ts';

type Listed = Pick<BoardItem, 'number' | 'startsAt' | 'rankMin' | 'rankMax'>;

export const gotIt = (item: Listed) =>
	`Got it, #${item.number}: <t:${item.startsAt}:F>. A team manager will reply here shortly.`;

/** Discord's limit for a message. */
const MESSAGE_LIMIT = 2000;

/** The soonest of these that fit in one message. */
export function whichOne(items: readonly Listed[]): string {
	let text = 'Which one? Reply with the number:';
	const sorted = [...items].sort((a, b) => a.startsAt - b.startsAt || a.number - b.number);
	for (const i of sorted) {
		const line = `\n${i.number}. <t:${i.startsAt}:F> (${i.rankMin} - ${i.rankMax})`;
		if (text.length + line.length > MESSAGE_LIMIT) break;
		text += line;
	}
	return text;
}

export const noted = (number: number) => `Noted #${number}, we'll get to it after this one`;
