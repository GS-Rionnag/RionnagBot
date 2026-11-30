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
	teammate: string;
	role: ScrimRole | '';
	lineup: keyof typeof LINEUP_STATES;
	earliest: string;
	latest: string;
}

export const EMPTY_FILTERS: BoardFilters = {
	player: 'any', teammate: '', role: '', lineup: 'any', earliest: '', latest: ''
};

export const hasFilters = (filters: BoardFilters) =>
	Object.keys(EMPTY_FILTERS).some((key) => filters[key as keyof BoardFilters] !== EMPTY_FILTERS[key as keyof BoardFilters]);

export function readFilters(form: FormData): BoardFilters | null {
	const player = String(form.get('player') ?? 'any');
	const lineup = String(form.get('lineup_state') ?? 'any');
	const role = String(form.get('open_role') ?? '');
	const teammate = String(form.get('teammate') ?? '');
	const earliest = String(form.get('earliest') ?? '');
	const latest = String(form.get('latest') ?? '');
	const clock = /^([01]\d|2[0-3]):[0-5]\d$/;
	if (!Object.hasOwn(PLAYER_STATES, player) || !Object.hasOwn(LINEUP_STATES, lineup) ||
		(role && !SCRIM_ROLES.some((key) => key === role)) ||
		(earliest && !clock.test(earliest)) || (latest && !clock.test(latest))) return null;
	return {
		player: player as BoardFilters['player'], lineup: lineup as BoardFilters['lineup'],
		role: role as BoardFilters['role'], teammate, earliest, latest
	};
}

export function insideClockBounds(clock: string, earliest: string, latest: string) {
	if (earliest && latest && earliest > latest) return clock >= earliest || clock <= latest;
	return (!earliest || clock >= earliest) && (!latest || clock <= latest);
}
