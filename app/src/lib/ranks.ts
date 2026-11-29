/**
 * Marvel Rivals ranks, lowest first, spelled as the sidecar's advert parser spells them.
 * A lower division number is the higher rank: Gold I is above Gold II.
 */
const DIVIDED = ['Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Grandmaster', 'Celestial'];

export const RANKS: readonly string[] = [
	...DIVIDED.flatMap((rank) => ['III', 'II', 'I'].map((division) => `${rank} ${division}`)),
	'Eternity',
	'One Above All'
];

/** Position in RANKS, or -1 for anything that is not exactly one of them. */
export const rankIndex = (name: string): number => RANKS.indexOf(name);

/** The first and last position a name stands for. A rank without a division means them all. */
function bounds(name: string): [number, number] | null {
	const exact = rankIndex(name);
	if (exact >= 0) return [exact, exact];
	return DIVIDED.includes(name) ? [rankIndex(`${name} III`), rankIndex(`${name} I`)] : null;
}

/**
 * The positions in RANKS a range covers, also when it names ranks without a division, as opponent
 * adverts often do. Null when a name is not a rank.
 */
export function rankSpan(minimum: string, maximum: string): [number, number] | null {
	const low = bounds(minimum);
	const high = bounds(maximum);
	if (!low || !high) return null;
	return [Math.min(low[0], high[0]), Math.max(low[1], high[1])];
}

export const ranksOverlap = (a: [number, number], b: [number, number]): boolean =>
	a[0] <= b[1] && b[0] <= a[1];

/** Both ranks are known and the first is not above the second. */
export function isRankRange(minimum: string, maximum: string): boolean {
	const low = rankIndex(minimum);
	return low >= 0 && rankIndex(maximum) >= low;
}
