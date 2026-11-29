/** A team's scrim times: players say when they are in, and Managers see who is playing. */
import { fail, redirect } from '@sveltejs/kit';
import { memberBookings, setVote, teamBookings } from '#lib/server/features/scrims/booking.ts';
import { availableStarts, eligibleMember } from '#lib/server/features/scrims/eligibility.ts';
import { scrimBoard } from '#lib/server/features/scrims/views.ts';
import { getProfile } from '#lib/server/profiles/store.ts';
import { getServices } from '#lib/server/services.ts';
import { requireTeam } from '#lib/server/web/guard.ts';
import type { Actions, PageServerLoad } from './$types';

const nowSeconds = () => Math.floor(Date.now() / 1000);
const integer = (input: unknown) =>
	typeof input === 'string' && /^\d+$/.test(input) ? Number(input) : NaN;

export const load: PageServerLoad = ({ locals, params, url }) => {
	const { teams, db } = getServices();
	const { user, team, tier } = requireTeam(teams.store, locals, params.guild);
	const { guildId } = team;
	const { discordId } = user;
	const now = nowSeconds();
	const profile = getProfile(db, discordId, team.game);
	const timeZone = profile?.timeZone ?? 'UTC';
	const available = availableStarts(profile?.availability ?? [], timeZone, now);
	const showAll = url.searchParams.get('view') === 'all';
	return {
		timeZone,
		showAll,
		hasSchedule: Boolean(profile?.availability.length),
		canJoin: Boolean(eligibleMember(db, guildId, discordId)),
		bookings: memberBookings(db, guildId, discordId, now),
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
			day: url.searchParams.get('day'),
			at: integer(url.searchParams.get('at'))
		})
	};
};

export const actions: Actions = {
	default: async ({ locals, params, request, url }) => {
		const { teams, db, scrims } = getServices();
		const { user, team } = requireTeam(teams.store, locals, params.guild);
		const { guildId } = team;
		const form = await request.formData();
		const intent = form.get('intent');
		const start = integer(form.get('start'));
		if (intent !== 'join' && intent !== 'leave' && intent !== 'withdraw') {
			return fail(400, { start: null, message: 'Choose a scrim action and try again.' });
		}
		const result =
			intent === 'withdraw'
				? scrims.withdraw(guildId, user.discordId, integer(form.get('session')))
				: setVote(db, guildId, user.discordId, start, intent === 'join', nowSeconds());
		if (result === 'ineligible') {
			return fail(403, { start, message: 'Add your game account to your profile to join.' });
		}
		if (result === 'invalid_time') {
			return fail(400, { start: null, message: 'That time is outside the upcoming schedule.' });
		}
		if (result === 'booked') {
			return fail(409, { start, message: 'A Manager already confirmed this time.' });
		}
		if (result !== 'ok') {
			return fail(409, {
				start: null,
				message: 'That scrim is no longer available to withdraw from.'
			});
		}
		if (intent !== 'withdraw') scrims.changed();

		const query = new URLSearchParams();
		if (url.searchParams.get('view') === 'all') query.set('view', 'all');
		const day = url.searchParams.get('day');
		if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) query.set('day', day);
		if (intent !== 'withdraw') query.set('at', String(start));
		const anchor = intent === 'withdraw' ? '#my-scrims' : `#slot-${start}`;
		redirect(303, `/team/${guildId}/scrims${query.size ? '?' + query : ''}${anchor}`);
	}
};
