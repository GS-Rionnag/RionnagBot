export const SCRIM_GAME = 'marvel-rivals';
export const SCRIM_ROLES = ['vanguard', 'duelist', 'strategist'] as const;
export type ScrimRole = (typeof SCRIM_ROLES)[number];
export const ROLE_LABELS = {
	vanguard: 'Vanguard',
	duelist: 'Duelist',
	strategist: 'Strategist'
} satisfies Record<ScrimRole, string>;

export const SLOT_SECONDS = 30 * 60;
export const SESSION_SECONDS = 2 * 60 * 60;
export const DAY_SECONDS = 24 * 60 * 60;
export const HORIZON_SECONDS = 14 * DAY_SECONDS;

export function isCandidateStart(start: number, now: number): boolean {
	return Number.isSafeInteger(start) && start % SLOT_SECONDS === 0 &&
		start > now && start < now + HORIZON_SECONDS;
}

export function candidateStarts(now: number): number[] {
	const first = (Math.floor(now / SLOT_SECONDS) + 1) * SLOT_SECONDS;
	const starts: number[] = [];
	for (let start = first; start < now + HORIZON_SECONDS; start += SLOT_SECONDS) starts.push(start);
	return starts;
}

export type Opponent = { messageId: string; url: string; rankMinimum: string; rankMaximum: string };

export function scrimTime(start: number, zone: string, end = start + SESSION_SECONDS): string {
	return new Intl.DateTimeFormat('en-US', {
		timeZone: zone, weekday: 'short', month: 'short', day: 'numeric',
		hour: 'numeric', minute: '2-digit', timeZoneName: 'short'
	}).formatRange(start * 1000, end * 1000);
}
