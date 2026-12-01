/** The site owner's list of teams, to block or unblock any of them. */
import { fail, redirect } from '#lib/server/web/http.ts';
import { getServices } from '#lib/server/services.ts';
import { requireOwner } from '#lib/server/web/guard.ts';
import type { Locals, PageActions, PageContext } from './types.ts';

export const load = ({ locals }: PageContext) => {
	const { config, teams, scrims } = getServices();
	requireOwner(locals, config.ownerDiscordId);
	const listed = scrims.board.listed(Math.floor(Date.now() / 1000));
	return {
		teams: teams.store.all().map((team) => ({
			guildId: team.guildId,
			name: team.name,
			blocked: team.status === 'blocked',
			present: team.inactiveSince === null,
			rankMin: team.rankMin,
			rankMax: team.rankMax,
			members: teams.store.members(team.guildId).length,
			listed: listed.filter((item) => item.guildId === team.guildId).length
		}))
	};
};

async function setBlocked(locals: Locals, request: Request, blocked: boolean) {
	const { config, scrims } = getServices();
	requireOwner(locals, config.ownerDiscordId);
	const guildId = String((await request.formData()).get('guild') ?? '');
	const found = blocked ? scrims.blockTeam(guildId) : scrims.unblockTeam(guildId);
	if (!found) return fail(404, { message: 'There is no such team.' });
	redirect(303, '/owner');
}

export const actions = {
	block: ({ locals, request }) => setBlocked(locals, request, true),
	unblock: ({ locals, request }) => setBlocked(locals, request, false)
} satisfies PageActions;
