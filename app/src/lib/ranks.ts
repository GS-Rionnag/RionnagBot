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

/** Both ranks are known and the first is not above the second. */
export function isRankRange(minimum: string, maximum: string): boolean {
	const low = rankIndex(minimum);
	return low >= 0 && rankIndex(maximum) >= low;
}
