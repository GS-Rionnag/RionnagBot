import { describeWeek } from '#lib/availability.ts';
import { games, type Game } from '#lib/server/forms/games.ts';
import { missingFields } from '#lib/server/forms/signup.ts';
import { getApplication, getProfile, type Profile } from '#lib/server/profiles/store.ts';
import { memberBookings } from '#lib/server/servers/rionnag/scrims/booking.ts';
import { getServices } from '#lib/server/services.ts';
import { requireMember } from '#lib/server/web/guard.ts';
import type { PageServerLoad } from './$types';

/** Only our own wording is ever shown, never text from the address bar. */
const NOTICES: Record<string, string> = {
	applied: 'Application sent! A manager will review it in Discord.',
	updated: 'Your changes are saved.',
	accepted: 'Your application is accepted. As the server owner, you need no review.'
};

const roleLabel = (game: Game, key: string) =>
	game.roles.find((role) => role.key === key)?.label ?? 'Not set';

function summary(game: Game, profile: Profile) {
	return {
		accountName: profile.accountName,
		accountUid: profile.accountUid,
		timeZone: profile.timeZone,
		bestRole: roleLabel(game, profile.bestRole),
		secondRole: profile.secondRole ? roleLabel(game, profile.secondRole) : null,
		answers: game.questions
			.filter((question) => profile.answers[question.key])
			.map((question) => ({ label: question.label, value: profile.answers[question.key] }))
	};
}

export const load: PageServerLoad = ({ locals, url }) => {
	const user = requireMember(locals);
	const { db } = getServices();
	const saved = url.searchParams.get('saved') ?? '';
	return {
		name: user.displayName,
		notice: Object.hasOwn(NOTICES, saved) ? NOTICES[saved] : null,
		bookings: memberBookings(db, user.discordId, Math.floor(Date.now() / 1000)),
		games: games.map((game) => {
			const profile = getProfile(db, user.discordId, game.key);
			return {
				key: game.key,
				name: game.name,
				status: getApplication(db, user.discordId, game.key)?.status ?? ('none' as const),
				profile: profile && summary(game, profile),
				week: profile ? describeWeek(profile.availability) : [],
				missing: missingFields(game, profile)
			};
		})
	};
};
