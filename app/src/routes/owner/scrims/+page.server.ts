import { error, fail, redirect } from '@sveltejs/kit';
import { SCRIM_GAME } from '#lib/scrims.ts';
import { getProfile } from '#lib/server/profiles/store.ts';
import { ADVERT_RANKS } from '#lib/server/servers/rionnag/scrims/advert.ts';
import { cancelBooking, confirmBooking, ownerBookings } from '#lib/server/servers/rionnag/scrims/booking.ts';
import { readyTimes } from '#lib/server/servers/rionnag/scrims/views.ts';
import { getServices } from '#lib/server/services.ts';
import { requireMember } from '#lib/server/web/guard.ts';
import type { Actions, PageServerLoad } from './$types';

async function ownerContext(locals: App.Locals, fresh = false) {
	const { discordId } = requireMember(locals);
	const { db, guildOwner } = getServices();
	const current = await guildOwner(fresh);
	if (!current) error(503, 'Discord could not verify the server owner. Please try again.');
	if (discordId !== current) error(403, 'This page is for the RIONNAG server owner.');
	return { db, discordId, now: Math.floor(Date.now() / 1000) };
}

const integer = (value: unknown) => typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : NaN;
const snowflake = (id: string | null): id is string => id !== null && /^\d{17,20}$/.test(id);

export const load: PageServerLoad = async ({ locals }) => {
	const { db, discordId, now } = await ownerContext(locals);
	return {
		timeZone: getProfile(db, discordId, SCRIM_GAME)?.timeZone ?? 'UTC',
		ranks: ADVERT_RANKS,
		ready: readyTimes(db, now),
		bookings: ownerBookings(db, now).map(({ players, advertGuildId, ...booking }) => {
			const { advertChannelId, advertMessageId } = booking;
			const destination = snowflake(advertGuildId) && snowflake(advertChannelId)
				? `https://discord.com/channels/${advertGuildId}/${advertChannelId}`
				: null;
			return {
				...booking,
				advertDestination: destination,
				advertUrl: destination && snowflake(advertMessageId) ? `${destination}/${advertMessageId}` : null,
				players: players.map(({ displayName, role, status }) => ({ displayName, role, status }))
			};
		})
	};
};

export const actions: Actions = {
	default: async ({ locals, request }) => {
		const { db, discordId, now } = await ownerContext(locals, true);
		const form = await request.formData();
		const intent = form.get('intent');
		if (intent === 'cancel') {
			const session = integer(form.get('session'));
			if (form.get('confirm') !== 'cancel' || !Number.isSafeInteger(session)) {
				return fail(400, { session, advertClaimed: false, message: 'Confirm the cancellation before continuing.' });
			}
			const result = cancelBooking(db, session, now, form.get('advert') === 'acknowledged');
			if (result === 'advert_claimed') {
				return fail(409, {
					session, advertClaimed: true, message: 'Delivery has been claimed. Review the advert warning and confirm again.'
				});
			}
			if (result !== 'ok') {
				return fail(409, { session, advertClaimed: false, message: 'That scrim has already ended or been cancelled.' });
			}
			getServices().changed();
			redirect(303, '/owner/scrims#bookings');
		}

		const start = integer(form.get('start'));
		const expected = form.get('lineup');
		const messageId = form.get('opponent');
		const minimum = form.get('minimum');
		const maximum = form.get('maximum');
		const invalid = (message: string) => fail(400, { start, message });
		if (!Number.isSafeInteger(start) || typeof expected !== 'string') return invalid('Choose a ready time.');
		if (intent === 'confirm' && (typeof messageId !== 'string' || !/^\d+$/.test(messageId))) {
			return invalid('Select the advert you arranged the scrim with.');
		}
		const choice = intent === 'confirm' && typeof messageId === 'string' ? { messageId }
			: intent === 'advert' && typeof minimum === 'string' && typeof maximum === 'string'
				? { minimum, maximum } : null;
		if (!choice) return invalid('Choose how to confirm the scrim.');

		const result = confirmBooking(db, discordId, start, choice, expected, now);
		if (result === 'invalid_time') return invalid('That time is outside the upcoming schedule.');
		if (result === 'invalid_rank') return invalid('Choose both ranks in ascending order, or leave both blank.');
		if (result === 'booked') return fail(409, { start, message: 'That time is already confirmed.' });
		if (result === 'opponents_changed') {
			return fail(409, { start, message: 'The available adverts changed. Review the options and try again.' });
		}
		if (result !== 'ok') return fail(409, { start, message: 'The lineup changed. Review it and try again.' });
		getServices().changed();
		redirect(303, '/owner/scrims#bookings');
	}
};
