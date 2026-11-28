import { error, fail, redirect } from '@sveltejs/kit';
import { blocksToSlots } from '#lib/availability.ts';
import { getGame } from '#lib/server/forms/games.ts';
import { parseSignup, type SignupErrors } from '#lib/server/forms/signup.ts';
import { getProfile, saveProfile, type Profile } from '#lib/server/profiles/store.ts';
import { getServices } from '#lib/server/services.ts';
import { requireMember } from '#lib/server/web/guard.ts';
import { listTimeZones } from '#lib/time.ts';
import type { Actions, PageServerLoad } from './$types';

function context(locals: App.Locals, key: string) {
	const user = requireMember(locals);
	const game = getGame(key);
	if (!game) error(404, 'There is no profile for that game.');
	return { user, game };
}

const savedAccount = (profile: Profile | null) =>
	profile?.accountUid && profile.accountName
		? { uid: profile.accountUid, name: profile.accountName }
		: null;

export const load: PageServerLoad = ({ locals, params }) => {
	const { user, game } = context(locals, params.game);
	const { db } = getServices();
	const profile = getProfile(db, user.discordId, game.key);
	return {
		game,
		saved: profile && {
			account: savedAccount(profile),
			timeZone: profile.timeZone,
			bestRole: profile.bestRole,
			secondRole: profile.secondRole,
			answers: profile.answers,
			slots: [...blocksToSlots(profile.availability)].sort((a, b) => a - b)
		},
		timeZones: listTimeZones()
	};
};

export const actions: Actions = {
	default: async ({ locals, params, request }) => {
		const { user, game } = context(locals, params.game);
		const { db, membership, picks } = getServices();
		const refuse = (status: number, errors: SignupErrors) => fail(status, { errors });

		// Saving asks Discord again rather than trusting a recent answer.
		const answer = await membership(user.discordId, true);
		if (answer === 'unknown') {
			return refuse(503, {
				form: 'Discord could not confirm your membership. Nothing was lost: try again in a minute.'
			});
		}
		if (answer === 'not_member') {
			return refuse(403, {
				form: 'You need to be in the RIONNAG eSports Discord server to save a profile.'
			});
		}

		const form = await request.formData();
		const profile = getProfile(db, user.discordId, game.key);
		const parsed = parseSignup(game, form, (value) =>
			value === 'keep' ? savedAccount(profile) : picks.read(user.discordId, value)
		);
		if (!parsed.ok) return refuse(400, parsed.errors);

		const result = saveProfile(
			db,
			{ discordId: user.discordId, game: game.key, input: parsed.input },
			Math.floor(Date.now() / 1000)
		);
		if (result.ok) redirect(303, '/dashboard?saved=profile');
		if (result.reason === 'account_taken') {
			return refuse(409, {
				account: 'Another player already uses that account. If it is yours, ask a manager for help.'
			});
		}
		return refuse(409, { form: 'Please log out, log in again and retry.' });
	}
};
