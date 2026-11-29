/**
 * The fixed messages the assistant account sends on its own. A person's words only choose between
 * them and fill in listed numbers and times. The one other thing sent without a Manager or the
 * owner writing it is a cleaned AI reply (spec section 10).
 */
import type { BoardItem } from '../adverts/board.ts';

type Listed = Pick<BoardItem, 'number' | 'startsAt' | 'rankMin' | 'rankMax'>;

export const gotIt = (item: Listed) =>
	`Got it, #${item.number}: <t:${item.startsAt}:F>. A team manager will reply here shortly.`;

export const confirmItem = (item: Listed) =>
	`Do you want the scrim at <t:${item.startsAt}:F> (${item.rankMin} - ${item.rankMax})? ` +
	'Reply yes or no.';

export const ownerRequested = 'Requesting a link with the owner, please wait for a reply.';

export const ownerLinked = 'Owner conversation linked. Messages are not AI for now.';

/** Sent only when someone ends a conversation by hand, never when it expires. */
export const ownerEnded = 'Owner conversation ended. Messages are handled by AI again.';
export const forumEnded = 'This scrim conversation has ended. Messages are handled by AI again.';

/** Discord's limit for a message. */
const MESSAGE_LIMIT = 2000;

/** The soonest of these that fit in one message. Used only while AI is off. */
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
