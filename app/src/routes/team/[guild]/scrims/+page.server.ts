import { getServices } from '#lib/server/services.ts';
import { requireTeam } from '#lib/server/web/guard.ts';
import type { PageServerLoad } from './$types';

export const load: PageServerLoad = ({ locals, params }) => {
	requireTeam(getServices().teams.store, locals, params.guild);
	return {};
};
