import { fail, redirect } from '@sveltejs/kit';
import { SCRIM_GAME } from '#lib/scrims.ts';
import { getProfile } from '#lib/server/profiles/store.ts';
import { memberBookings, setVote, withdraw } from '#lib/server/servers/rionnag/scrims/booking.ts';
import { availableStarts, eligibleMember } from '#lib/server/servers/rionnag/scrims/eligibility.ts';
import { scrimBoard } from '#lib/server/servers/rionnag/scrims/views.ts';
import { getServices } from '#lib/server/services.ts';
import { requireMember } from '#lib/server/web/guard.ts';
import type { Actions, PageServerLoad } from './$types';

const nowSeconds = () => Math.floor(Date.now() / 1000);
const integer = (input: unknown) => typeof input === 'string' && /^\d+$/.test(input) ? Number(input) : NaN;

export const load: PageServerLoad = async ({ locals, url }) => {
	const { discordId } = requireMember(locals);
	const { db, guildOwner } = getServices();
	const owner = await guildOwner();
	const now = nowSeconds();
	const profile = getProfile(db, discordId, SCRIM_GAME);
	const timeZone = profile?.timeZone ?? 'UTC';
	const available = availableStarts(profile?.availability ?? [], timeZone, now);
	const showAll = url.searchParams.get('view') === 'all';
	return {
		timeZone, showAll, hasSchedule: Boolean(profile?.availability.length),
		canJoin: Boolean(eligibleMember(db, discordId)), isOwner: owner === discordId,
		bookings: memberBookings(db, discordId, now),
		...scrimBoard(db, {
			discordId, timeZone, now, available, showAll, day: url.searchParams.get('day'),
			at: integer(url.searchParams.get('at'))
		})
	};
};

export const actions: Actions = {
	default: async ({ locals, request, url }) => {
		const { discordId } = requireMember(locals);
		const { db, membership, changed } = getServices();
		const form = await request.formData();
		const intent = form.get('intent');
		const start = integer(form.get('start'));
		const sessionId = integer(form.get('session'));
		if (intent !== 'join' && intent !== 'leave' && intent !== 'withdraw') {
			return fail(400, { start: null, message: 'Choose a scrim action and try again.' });
		}
		const answer = await membership(discordId, true);
		if (answer !== 'member') {
			return fail(answer === 'not_member' ? 403 : 503, { start: null, message: 'Discord could not confirm your membership.' });
		}
		const now = nowSeconds();
		const result = intent === 'withdraw'
			? withdraw(db, discordId, sessionId, now)
			: setVote(db, discordId, start, intent === 'join', now);
		if (result === 'ineligible') return fail(403, { start, message: 'You need an accepted profile to join.' });
		if (result === 'invalid_time') return fail(400, { start: null, message: 'That time is outside the upcoming schedule.' });
		if (result === 'booked') return fail(409, { start, message: 'The owner already confirmed this time.' });
		if (result !== 'ok') return fail(409, { start: null, message: 'That booking is no longer available to withdraw from.' });
		changed();

		const query = new URLSearchParams();
		if (url.searchParams.get('view') === 'all') query.set('view', 'all');
		const day = url.searchParams.get('day');
		if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) query.set('day', day);
		if (intent !== 'withdraw') query.set('at', String(start));
		const anchor = intent === 'withdraw' ? '#my-scrims' : `#slot-${start}`;
		redirect(303, `/scrims${query.size ? '?' + query : ''}${anchor}`);
	}
};
