/** Who is signed in and which teams the header's switcher offers. */
import { getServices } from '#lib/server/services.ts';
import { games } from '#lib/server/forms/games.ts';
import { cookieOptions, RETURNING_COOKIE, RETURNING_SECONDS } from '#lib/server/web/security.ts';
import type { LayoutServerLoad } from './$types';

export const load: LayoutServerLoad = ({ locals, params, cookies }) => {
	const user = locals.user;
	if (!user) return { user: null, teams: [], currentTeam: null };
	const { config, teams: service } = getServices();
	const teams = service.store
		.teamsOf(user.discordId)
		.filter((team) => team.inactiveSince === null)
		.map(({ guildId, name }) => ({ guildId, name }));
	if (teams.length) {
		cookies.set(RETURNING_COOKIE, '1', cookieOptions(config.publicOrigin, RETURNING_SECONDS));
	}
	return {
		user: {
			displayName: user.displayName,
			avatarUrl: user.avatarHash
				? `https://cdn.discordapp.com/avatars/${user.discordId}/${user.avatarHash}.png?size=64`
				: null
		},
		teams,
		profileGame: games.length === 1 ? games[0].key : null,
		currentTeam: teams.find((team) => team.guildId === (params as { guild?: string }).guild) ?? null,
		...(user.discordId === config.ownerDiscordId && { owner: true })
	};
};
