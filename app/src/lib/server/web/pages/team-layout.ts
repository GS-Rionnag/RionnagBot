import { getServices } from '#lib/server/services.ts';
import { cachedIcon } from '#lib/server/web/team-icons.ts';
import { requireTeam } from '#lib/server/web/guard.ts';
import type { PageContext } from './types.ts';

export const load = ({ locals, params }: PageContext<{ guild: string }>) => {
	const { team, tier } = requireTeam(getServices().teams.store, locals, params.guild);
	// Only what the page shows: a team also holds its invite code and webhook secret.
	return { team: { guildId: team.guildId, name: team.name, iconUrl: cachedIcon(team.guildId) }, tier };
};
