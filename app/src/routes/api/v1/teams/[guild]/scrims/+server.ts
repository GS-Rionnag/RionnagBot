import { isHttpError, json } from '@sveltejs/kit';
import { getServices } from '#lib/server/services.ts';
import { requireTeam } from '#lib/server/web/guard.ts';
import { runAction } from '#lib/server/web/json-api.ts';
import { actions } from '#lib/server/web/pages/team-scrims.ts';
import { readTeamBoard } from '#lib/server/web/team-board.ts';
import type { RequestHandler } from './$types';

const headers = { 'cache-control': 'private, no-store' };

export const GET: RequestHandler = ({ locals, params, url }) => {
	if (!locals.user) return json({ message: 'Sign in to view team scrims.' }, { status: 401, headers });
	const services = getServices();
	try {
		const membership = requireTeam(services.teams.store, locals, params.guild);
		return json(readTeamBoard(services, membership, url.searchParams, Math.floor(Date.now() / 1000)), { headers });
	} catch (error) {
		if (isHttpError(error, 404)) return json(error.body, { status: 404, headers });
		throw error;
	}
};

export const POST: RequestHandler = (event) => runAction(actions, event);
