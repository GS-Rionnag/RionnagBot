/** Who may open a page. Every load and action calls one of these itself. */
import type { Team, TeamStore, Tier } from '../features/teams/store.ts';
import { error, redirect } from './http.ts';
import type { Member } from './members.ts';
import type { Locals } from './pages/types.ts';

export function requireMember(locals: Locals): Member {
	if (!locals.user) redirect(303, '/');
	return locals.user;
}

/** The site's owner. Anyone else signed in gets "not found". */
export function requireOwner(locals: Locals, ownerId: string | null): Member {
	const user = requireMember(locals);
	if (user.discordId !== ownerId) error(404, 'There is no page here.');
	return user;
}

/**
 * The signed-in person's place on a team. Anyone else gets "not found", so team pages do not
 * show which servers are teams; a member who is not a Manager is refused where one is needed.
 */
export function requireTeam(
	store: TeamStore,
	locals: Locals,
	guildId: string,
	needs: 'member' | 'manager' = 'member'
): { user: Member; team: Team; tier: Tier } {
	const user = requireMember(locals);
	const team = store.get(guildId);
	const tier = team && team.inactiveSince === null ? store.tierOf(guildId, user.discordId) : null;
	if (!team || !tier) error(404, 'That team page isn’t available to you.');
	if (needs === 'manager' && tier !== 'manager') error(403, 'Only the team’s Managers can do that.');
	return { user, team, tier };
}
