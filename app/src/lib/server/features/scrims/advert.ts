// The sidecar uses the same canonical tier names and ascending order.
export const ADVERT_RANKS = [
	'Bronze', 'Silver', 'Gold', 'Platinum', 'Diamond', 'Grandmaster',
	'Celestial', 'Eternity', 'One Above All'
];

export function advertContent(start: number, minimum: unknown, maximum: unknown): string | null {
	const time = `<t:${start}:F>`;
	if (minimum === '' && maximum === '') return `LFS at ${time}`;
	const low = ADVERT_RANKS.findIndex((rank) => rank === minimum);
	const high = ADVERT_RANKS.findIndex((rank) => rank === maximum);
	return low >= 0 && high >= low ? `LFS ${ADVERT_RANKS[low]} - ${ADVERT_RANKS[high]} at ${time}` : null;
}
