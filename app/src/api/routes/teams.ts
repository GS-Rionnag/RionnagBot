/** One team's scrim data. Everyone else gets "not found". */
import { teamSky } from '#lib/server/features/scrims/views.ts';
import { getProfile } from '#lib/server/profiles/store.ts';
import { getServices } from '#lib/server/services.ts';
import { requireTeam } from '#lib/server/web/guard.ts';
import { isHttpError, json } from '#lib/server/web/http.ts';
import { runAction } from '#lib/server/web/json-api.ts';
import { actions } from '#lib/server/web/pages/team-scrims.ts';
import { readTeamBoard } from '#lib/server/web/team-board.ts';
import type { RequestContext } from '../types.ts';

type TeamRead = (membership: ReturnType<typeof requireTeam>, context: RequestContext) => unknown;

/** A read for a signed-in member of the team, answered as data rather than a redirect. */
const teamRead = (read: TeamRead) => (context: RequestContext): Response => {
	const { locals, params } = context;
	if (!locals.user) return json({ message: 'Sign in to view team scrims.' }, { status: 401 });
	try {
		const membership = requireTeam(getServices().teams.store, locals, params.guild);
		return json(read(membership, context));
	} catch (error) {
		if (isHttpError(error, 404)) return json({ message: error.message }, { status: 404 });
		throw error;
	}
};

export const board = teamRead((membership, { url }) =>
	readTeamBoard(getServices(), membership, url.searchParams, Math.floor(Date.now() / 1000))
);

/** The two weeks ahead as role counts, for the map and the hour painter. */
export const sky = teamRead(({ user, team }) => {
	const { db } = getServices();
	const now = Math.floor(Date.now() / 1000);
	return {
		now,
		// Null until the viewer saves a profile; the browser then uses its own zone.
		timeZone: getProfile(db, user.discordId, team.game)?.timeZone ?? null,
		...teamSky(db, { guildId: team.guildId, discordId: user.discordId, now })
	};
});

export const act = async (context: RequestContext) =>
	runAction(actions, { ...context, params: { guild: context.params.guild } });
