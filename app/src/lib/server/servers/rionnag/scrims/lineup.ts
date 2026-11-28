import { SCRIM_ROLES, type ScrimRole } from '../../../../scrims.ts';

export interface Volunteer {
	discordId: string;
	displayName: string;
	bestRole: ScrimRole;
	secondRole: ScrimRole | null;
}

export type Player = Pick<Volunteer, 'discordId' | 'displayName'> & { role: ScrimRole };
type Lineup = { players: Player[]; secondRoles: number };

// Each digit in base three is the number of occupied seats for one role (zero through two).
const SEAT = { vanguard: 1, duelist: 3, strategist: 9 };
const FULL_TEAM = 26;

/** Maximize filled seats, then minimize second roles. Volunteers arrive in join order. */
export function selectLineup(volunteers: readonly Volunteer[]): Player[] {
	const bySeats = new Map<number, Lineup>([[0, { players: [], secondRoles: 0 }]]);
	for (const { discordId, displayName, bestRole, secondRole } of volunteers) {
		for (const [seats, lineup] of [...bySeats]) {
			for (const role of secondRole ? [bestRole, secondRole] : [bestRole]) {
				const seat = SEAT[role];
				if (Math.floor(seats / seat) % 3 === 2) continue;
				const next = seats + seat;
				const cost = lineup.secondRoles + Number(role !== bestRole);
				if (cost >= (bySeats.get(next)?.secondRoles ?? Infinity)) continue;
				bySeats.set(next, {
					players: [...lineup.players, { discordId, displayName, role }],
					secondRoles: cost
				});
			}
		}
	}
	const full = bySeats.get(FULL_TEAM);
	if (full) return full.players;
	return [...bySeats.values()].reduce((best, lineup) =>
		lineup.players.length > best.players.length ||
		(lineup.players.length === best.players.length && lineup.secondRoles < best.secondRoles)
			? lineup : best
	).players;
}

export function roleCounts(players: readonly Pick<Player, 'role'>[]): Record<ScrimRole, number> {
	const counts = { vanguard: 0, duelist: 0, strategist: 0 };
	for (const { role } of players) counts[role]++;
	return counts;
}

export function fullTeam(players: readonly Pick<Player, 'role'>[]): boolean {
	const counts = roleCounts(players);
	return players.length === 6 && SCRIM_ROLES.every((role) => counts[role] === 2);
}
