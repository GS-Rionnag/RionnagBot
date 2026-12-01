/** Leaving a team, and deleting the account. */
import { fail, redirect } from '#lib/server/web/http.ts';
import { LastManagerError, TIER_LABELS } from '#lib/server/features/teams/store.ts';
import { getServices } from '#lib/server/services.ts';
import { requireMember } from '#lib/server/web/guard.ts';
import { deleteMember } from '#lib/server/web/members.ts';
import { cookieOptions, RETURNING_COOKIE, SESSION_COOKIE } from '#lib/server/web/security.ts';
import { cachedIcon } from '#lib/server/web/team-icons.ts';
import type { PageActions, PageContext } from './types.ts';

export const load = ({ locals, url }: PageContext) => {
	const user = requireMember(locals);
	const { store } = getServices().teams;
	return {
		left: url.searchParams.get('left') === '1',
		teams: store.teamsOf(user.discordId).map(({ guildId, name, tier, inactiveSince }) => ({
			guildId,
			name,
			iconUrl: cachedIcon(guildId),
			tier: TIER_LABELS[tier],
			active: inactiveSince === null,
			onlyManager:
				tier === 'manager' &&
				store.members(guildId).filter((member) => member.tier === 'manager').length === 1
		}))
	};
};

export const actions = {
	leave: async ({ locals, request }) => {
		const user = requireMember(locals);
		const { teams } = getServices();
		const guildId = String((await request.formData()).get('guild') ?? '');
		if (!teams.store.tierOf(guildId, user.discordId)) {
			return fail(404, { message: 'You are not on that team.' });
		}
		try {
			await teams.sync.remove(guildId, user.discordId, { by: user.discordId });
		} catch (error) {
			if (!(error instanceof LastManagerError)) throw error;
			return fail(409, {
				message:
					'You are that team’s only Manager. Make someone else a Manager in its settings first.'
			});
		}
		redirect(303, '/account?left=1');
	},

	delete: async ({ locals, request, cookies }) => {
		const user = requireMember(locals);
		if ((await request.formData()).get('confirm') !== 'yes') {
			return fail(400, { message: 'Tick the box to confirm that you want to delete your account.' });
		}
		const { teams, db, config } = getServices();
		// One team at a time first, so roles are removed and each team is told.
		for (const { guildId } of teams.store.teamsOf(user.discordId)) {
			await teams.sync.remove(guildId, user.discordId, { force: true });
		}
		deleteMember(db, user.discordId);
		for (const name of [SESSION_COOKIE, RETURNING_COOKIE]) {
			cookies.delete(name, cookieOptions(config.publicOrigin, 0));
		}
		redirect(303, '/');
	}
} satisfies PageActions;
