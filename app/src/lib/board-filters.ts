import { SCRIM_ROLES, type ScrimRole } from './scrims.ts';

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
	/** Only unconfirmed times whose lineup still has a seat for this role. */
	vacancy: ScrimRole | '';
	/** The earliest start hour, on the viewer's clock. */
	from: number | null;
	/** Starts before this hour. An earlier hour than `from` runs over midnight. */
	until: number | null;
}

export const EMPTY_FILTERS: BoardFilters = {
	player: 'any', teammates: [], lineup: 'any', vacancy: '', from: null, until: null
};

export const hasFilters = (filters: BoardFilters) =>
	filters.player !== 'any' || filters.teammates.length > 0 || filters.lineup !== 'any' ||
	filters.vacancy !== '' || filters.from !== null || filters.until !== null;

/** Null when the field holds anything but an hour of the day or nothing. */
function hour(value: ReturnType<FormData['get']>): number | null | undefined {
	const text = String(value ?? '');
	if (!text) return null;
	return /^\d{1,2}$/.test(text) && Number(text) < 24 ? Number(text) : undefined;
}

export function readFilters(form: FormData): BoardFilters | null {
	const player = String(form.get('player') ?? 'any');
	const lineup = String(form.get('lineup_state') ?? 'any');
	const vacancy = String(form.get('vacancy') ?? '');
	const from = hour(form.get('from'));
	const until = hour(form.get('until'));
	const teammates = [...new Set(form.getAll('teammate').map(String).filter(Boolean))];
	if (!Object.hasOwn(PLAYER_STATES, player) || !Object.hasOwn(LINEUP_STATES, lineup)) return null;
	if (vacancy && !SCRIM_ROLES.some((role) => role === vacancy)) return null;
	if (from === undefined || until === undefined) return null;
	return {
		player: player as BoardFilters['player'], lineup: lineup as BoardFilters['lineup'],
		teammates, vacancy: vacancy as BoardFilters['vacancy'], from, until
	};
}
