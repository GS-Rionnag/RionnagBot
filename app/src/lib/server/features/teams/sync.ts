/**
 * Keeps Discord's team roles and the database's tiers the same. The database is the record: a
 * change made on the site is written there and mirrored to roles. Changes to one member are
 * made one at a time.
 */
import type { Logger } from '../../log.ts';
import { isMissingPermissions, type TeamDiscord } from './discord.ts';
import { keyedLock } from './lock.ts';
import type { Team, TeamStore, Tier, TierChange } from './store.ts';

/** `gone`: the person is not in the server. `forbidden`: the bot may not change their roles. */
type Applied = 'applied' | 'gone' | 'forbidden' | 'failed';

const ROLE_ORDER = 'Move my role above the team roles in Server Settings → Roles';

export function teamRoleIds(team: Team): string[] {
	return [team.managerRoleId, team.memberRoleId, team.tryoutRoleId].filter((id) => id !== null);
}

/** The roles a tier holds. A Manager is also a Member. */
function rolesFor(team: Team, tier: Tier | null): string[] {
	const roles = {
		manager: [team.managerRoleId, team.memberRoleId],
		member: [team.memberRoleId],
		tryout: [team.tryoutRoleId]
	};
	return tier ? roles[tier].filter((id) => id !== null) : [];
}

export function createRoleSync(options: { store: TeamStore; discord: TeamDiscord; log: Logger }) {
	const { store, discord, log } = options;
	const locked = keyedLock();
	const key = (guildId: string, userId: string) => `${guildId}:${userId}`;

	/**
	 * Gives the member the roles of their tier. `exact` also takes the other team roles away.
	 * Never throws: the database change stands whatever Discord says.
	 */
	async function apply(guildId: string, userId: string, tier: Tier | null): Promise<Applied> {
		const team = store.get(guildId);
		if (!team) return 'failed';
		try {
			const member = await discord.member(guildId, userId);
			if (!member) return 'gone';
			const wanted = rolesFor(team, tier);
			for (const role of wanted) {
				if (!member.roles.includes(role)) await discord.addRole(guildId, userId, role);
			}
			for (const role of teamRoleIds(team)) {
				if (!wanted.includes(role) && member.roles.includes(role)) {
					await discord.removeRole(guildId, userId, role);
				}
			}
			return 'applied';
		} catch (error) {
			if (isMissingPermissions(error)) return 'forbidden';
			log.warn(`Could not change team roles in server ${guildId}`, error);
			return 'failed';
		}
	}

	async function applyAndReport(guildId: string, userId: string, tier: Tier | null) {
		const outcome = await apply(guildId, userId, tier);
		if (outcome === 'forbidden') {
			store.log(
				guildId,
				`I couldn’t change the team roles of <@${userId}>. ${ROLE_ORDER}, then try again.`
			);
		}
		return outcome;
	}

	return {
		/** Sets a tier, adding the person if needed, and mirrors it to their roles. */
		setTier(
			guildId: string,
			userId: string,
			tier: Tier,
			by: string | null
		): Promise<{ change: TierChange; rolesApplied: boolean }> {
			return locked(key(guildId, userId), async () => {
				const change = store.setTier(guildId, userId, tier, by);
				const outcome = await applyAndReport(guildId, userId, tier);
				return { change, rolesApplied: outcome === 'applied' };
			});
		},

		/**
		 * Hands every member their roles again, for example after setup recreated some, and
		 * takes off the team anyone who is no longer in the server.
		 */
		async applyAll(guildId: string): Promise<void> {
			let forbidden = 0;
			for (const { discordId } of store.members(guildId)) {
				await locked(key(guildId, discordId), async () => {
					const tier = store.tierOf(guildId, discordId);
					if (!tier) return;
					const outcome = await apply(guildId, discordId, tier);
					if (outcome === 'forbidden') forbidden++;
					if (outcome === 'gone') store.removeMember(guildId, discordId, { force: true });
				});
			}
			if (forbidden) {
				store.log(
					guildId,
					`I couldn’t give ${forbidden} member(s) their team roles. ${ROLE_ORDER}, then run /setup again.`
				);
			}
		}
	};
}

export type RoleSync = ReturnType<typeof createRoleSync>;
