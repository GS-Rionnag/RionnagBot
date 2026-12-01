import { memberBookings, teamBookings } from '#lib/server/features/scrims/booking.ts';
import { availableStarts, eligibleMember } from '#lib/server/features/scrims/eligibility.ts';
import { readyTimes, scrimBoard } from '#lib/server/features/scrims/views.ts';
import type { Team, Tier } from '#lib/server/features/teams/store.ts';
import { getProfile } from '#lib/server/profiles/store.ts';
import { isTimeZone } from '#lib/time.ts';
import type { Services } from '#lib/server/services.ts';
import type { Member } from './members.ts';

export function readTeamBoard(
	{ db, scrims }: Pick<Services, 'db' | 'scrims'>,
	{ user, team, tier }: { user: Member; team: Team; tier: Tier },
	query: URLSearchParams,
	now: number
) {
	const { guildId } = team;
	const { discordId } = user;
	const profile = getProfile(db, discordId, team.game);
	// Until a profile says otherwise, times are shown in the zone the browser reports.
	const reported = query.get('zone');
	const timeZone = profile?.timeZone ?? (reported && isTimeZone(reported) ? reported : 'UTC');
	const available = availableStarts(profile?.availability ?? [], timeZone, now);
	const showAll = query.get('view') === 'all';
	return {
		timeZone,
		gameKey: team.game,
		profileSaved: query.get('saved') === 'profile',
		hasSchedule: Boolean(profile?.availability.length),
		canJoin: Boolean(eligibleMember(db, guildId, discordId)),
		bookings: memberBookings(db, guildId, discordId, now),
		ready:
			tier === 'manager'
				? readyTimes(db, guildId, now).map(({ start, lineupKey, players }) => ({
						start,
						lineupKey,
						players,
						paused: team.status === 'blocked',
						...scrims.search(guildId, start)
					}))
				: null,
		sessions:
			tier === 'manager'
				? teamBookings(db, guildId, now)
						.filter((session) => session.status === 'confirmed')
						.map(({ id, startsAt, endsAt, players }) => ({
							id,
							startsAt,
							endsAt,
							short: players.filter((player) => player.status === 'playing').length < 6,
							players: players.map(({ displayName, role, status }) => ({
								displayName,
								role,
								status
							}))
						}))
				: null,
		...scrimBoard(db, {
			guildId,
			discordId,
			timeZone,
			now,
			available,
			showAll,
			day: query.get('day'),
			at: /^(?:\d+)$/.test(query.get('at') ?? '') ? Number(query.get('at')) : NaN,
			atWasRequested: query.has('at')
		})
	};
}
