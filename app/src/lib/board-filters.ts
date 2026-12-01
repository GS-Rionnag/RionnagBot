export const PLAYER_STATES = {
	any: 'Any player status',
	available: 'Available, hasn’t joined',
	joined: 'Has joined',
	seated: 'In the lineup'
};
export const LINEUP_STATES = {
	any: 'Any lineup',
	forming: 'Forming',
	last: 'One seat left',
	full: 'Full team',
	confirmed: 'Confirmed'
};

export interface BoardFilters {
	player: keyof typeof PLAYER_STATES;
	teammates: string[];
	lineup: keyof typeof LINEUP_STATES;
}

export const EMPTY_FILTERS: BoardFilters = {
	player: 'any', teammates: [], lineup: 'any'
};

export const hasFilters = (filters: BoardFilters) =>
	filters.player !== 'any' || filters.teammates.length > 0 || filters.lineup !== 'any';

export function readFilters(form: FormData): BoardFilters | null {
	const player = String(form.get('player') ?? 'any');
	const lineup = String(form.get('lineup_state') ?? 'any');
	const teammates = [...new Set(form.getAll('teammate').map(String).filter(Boolean))];
	if (!Object.hasOwn(PLAYER_STATES, player) || !Object.hasOwn(LINEUP_STATES, lineup)) return null;
	return {
		player: player as BoardFilters['player'], lineup: lineup as BoardFilters['lineup'],
		teammates
	};
}
