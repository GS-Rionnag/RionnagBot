import { error, fail, redirect } from '#lib/server/web/http.ts';
import { blocksToSlots } from '#lib/availability.ts';
import { getGame } from '#lib/server/forms/games.ts';
import { missingFields, parseSignup, type SignupErrors } from '#lib/server/forms/signup.ts';
import { getProfile, saveProfile, type Profile } from '#lib/server/profiles/store.ts';
import { getServices } from '#lib/server/services.ts';
import { canSearchAccounts } from '#lib/server/rivals/access.ts';
import { requireMember } from '#lib/server/web/guard.ts';
import { listTimeZones } from '#lib/time.ts';
import { cachedIcon } from '#lib/server/web/team-icons.ts';
import type { Locals, PageActions, PageContext } from './types.ts';

function context(locals: Locals, key: string) {
	const user = requireMember(locals);
	const game = getGame(key);
	if (!game) error(404, 'There is no profile for that game.');
	return { user, game };
}

const savedAccount = (profile: Profile | null) =>
	profile?.accountUid && profile.accountName
		? { uid: profile.accountUid, name: profile.accountName }
		: null;

const sections = ['account', 'role', 'hours', 'details'];

function returnTeam(discordId: string, game: string, candidate: string | null) {
	if (!candidate) return null;
	const team = getServices().teams.store.teamsOf(discordId).find(
		(team) => team.guildId === candidate && team.game === game && team.inactiveSince === null
	);
	return team ? { guildId: team.guildId, name: team.name, iconUrl: cachedIcon(team.guildId) } : null;
}

export const load = ({ locals, params, url }: PageContext<{ game: string }>) => {
	const { user, game } = context(locals, params.game);
	const { db } = getServices();
	const profile = getProfile(db, user.discordId, game.key);
	const edit = url.searchParams.get('edit') ?? '';
	return {
		game,
		editorKey: `${user.discordId}:${game.key}`,
		canSearch: canSearchAccounts(user.discordId),
		missing: missingFields(game, profile),
		edit: profile && sections.includes(edit) ? edit : null,
		returnTeam: returnTeam(user.discordId, game.key, url.searchParams.get('team')),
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

export const actions = {
	default: async ({ locals, params, request }) => {
		const { user, game } = context(locals, params.game);
		const { db, picks, scrims } = getServices();
		const refuse = (status: number, errors: SignupErrors) => fail(status, { errors });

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
		if (result.ok) {
			// A new role or game account can fill or empty a scrim time.
			scrims.changed();
			const team = returnTeam(user.discordId, game.key, String(form.get('return_team') ?? ''));
			if (team) redirect(303, `/team/${team.guildId}/scrims?saved=profile`);
			redirect(303, '/dashboard?saved=profile');
		}
		if (result.reason === 'account_taken') {
			return refuse(409, {
				account: 'Another player already uses that account. Pick your own.'
			});
		}
		return refuse(409, { form: 'Please log out, log in again and retry.' });
	}
} satisfies PageActions<{ game: string }>;
