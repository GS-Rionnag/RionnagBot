/**
 * Who may open a page. SvelteKit runs a layout's load beside the page's and not at all for form
 * actions, so every load and action calls one of these itself.
 */
import { error, redirect } from '@sveltejs/kit';
import type { Team, TeamStore, Tier } from '../features/teams/store.ts';
import type { Member } from './members.ts';

export function requireMember(locals: App.Locals): Member {
	if (!locals.user) redirect(303, '/');
	return locals.user;
}

/** The site's owner. Anyone else signed in gets "not found". */
export function requireOwner(locals: App.Locals, ownerId: string | null): Member {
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
	locals: App.Locals,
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
