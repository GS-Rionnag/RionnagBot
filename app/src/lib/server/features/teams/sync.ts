/**
 * Keeps Discord's team roles and the database's tiers the same. The database is the record: a
 * change made on the site is written there and mirrored to roles, and a role changed by hand in
 * Discord is written back. Changes to one member are made one at a time.
 */
import type { Logger } from '../../log.ts';
import { isMissingPermissions, type TeamDiscord } from './discord.ts';
import type { TeamHooks } from './hooks.ts';
import { keyedLock, type MemberLock } from './lock.ts';
import { LastManagerError, type Team, type TeamStore, type Tier, type TierChange } from './store.ts';

/** `gone`: the person is not in the server. `forbidden`: the bot may not change their roles. */
type Applied = 'applied' | 'gone' | 'forbidden' | 'failed';

/** A member's roles before and after a change. `previous` is null when Discord's gateway
 * library had not seen the member before. */
export interface RoleChange {
	previous: string[] | null;
	current: string[];
}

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

/** The highest tier whose role is among these. */
function tierOfRoles(team: Team, roles: string[]): Tier | null {
	if (roles.includes(team.managerRoleId!)) return 'manager';
	if (roles.includes(team.memberRoleId!)) return 'member';
	return roles.includes(team.tryoutRoleId!) ? 'tryout' : null;
}

const sameRoles = (a: string[], b: string[]) =>
	a.length === b.length && a.every((role) => b.includes(role));

export function createRoleSync(options: {
	store: TeamStore;
	discord: TeamDiscord;
	hooks: TeamHooks;
	log: Logger;
	memberLock?: MemberLock;
}) {
	const { store, discord, hooks, log } = options;
	const locked = options.memberLock ?? keyedLock();
	const key = (guildId: string, userId: string) => `${guildId}:${userId}`;
	/**
	 * Each member's team roles as last seen or set. A member update that leaves them unchanged
	 * (the bot's own change arriving back, a nickname) is not a decision by anyone.
	 */
	const seen = new Map<string, string[]>();

	/**
	 * Gives the member the roles of their tier. `exact` also takes the other team roles away.
	 * Never throws: the database change stands whatever Discord says.
	 */
	async function apply(
		guildId: string,
		userId: string,
		tier: Tier | null,
		exact = true
	): Promise<Applied> {
		const team = store.get(guildId);
		// Nothing can be done in a server the bot has left.
		if (!team || team.inactiveSince !== null) return 'failed';
		let held: Set<string> | undefined;
		try {
			const member = await discord.member(guildId, userId);
			if (!member) return 'gone';
			held = new Set(member.roles);
			const wanted = rolesFor(team, tier);
			for (const role of wanted) {
				if (held.has(role)) continue;
				await discord.addRole(guildId, userId, role);
				held.add(role);
			}
			for (const role of exact ? teamRoleIds(team) : []) {
				if (wanted.includes(role) || !held.has(role)) continue;
				await discord.removeRole(guildId, userId, role);
				held.delete(role);
			}
			return 'applied';
		} catch (error) {
			if (isMissingPermissions(error)) return 'forbidden';
			log.warn(`Could not change team roles in server ${guildId}`, error);
			return 'failed';
		} finally {
			const now = held;
			if (now) {
				seen.set(
					key(guildId, userId),
					teamRoleIds(team).filter((role) => now.has(role))
				);
			}
		}
	}

	async function applyAndReport(
		guildId: string,
		userId: string,
		tier: Tier | null,
		exact = true
	) {
		const outcome = await apply(guildId, userId, tier, exact);
		if (outcome === 'forbidden') {
			store.log(
				guildId,
				`I couldn’t change the team roles of <@${userId}>. ${ROLE_ORDER}, then try again.`
			);
		}
		return outcome;
	}

	const gone = (guildId: string, userId: string) => hooks.onMemberRemoved.run(guildId, userId);

	/** Writes a hand-made role change to the database. True when it took someone off the team. */
	async function adopt(
		guildId: string,
		userId: string,
		change: RoleChange
	): Promise<boolean> {
		const team = store.get(guildId);
		if (!team) return false;
		const ids = teamRoleIds(team);
		const tier = store.tierOf(guildId, userId);
		const member = await discord.member(guildId, userId);
		if (!member) return false;
		// Read afresh: the event may show a moment in the middle of the bot's own change.
		const current = ids.filter((role) => member.roles.includes(role));
		const before =
			seen.get(key(guildId, userId)) ??
			change.previous?.filter((role) => ids.includes(role));
		seen.set(key(guildId, userId), current);
		// Without knowing the roles from before, nobody can be said to have changed them.
		if (!before || sameRoles(before, current)) return false;

		const guild = await discord.guild(guildId);
		if (!guild) return false;
		if (!ids.every((id) => guild.roles.some((role) => role.id === id))) {
			// Losing a deleted role is not leaving the team.
			store.logOnce(guildId, 'A team role was deleted. Run /setup to restore it.');
			return false;
		}
		if (!tier) {
			if (current.some((role) => !before.includes(role))) {
				store.log(
					guildId,
					`<@${userId}> was given a team role by hand. To join the team, they need its invite link.`
				);
			}
			return false;
		}
		const implied = tierOfRoles(team, current);
		try {
			if (!implied) return store.removeMember(guildId, userId);
			if (implied !== tier) store.setTier(guildId, userId, implied, null);
		} catch (error) {
			if (!(error instanceof LastManagerError)) throw error;
			if ((await applyAndReport(guildId, userId, 'manager', false)) === 'applied') {
				store.log(guildId, `<@${userId}> is the only Manager, so I gave the Manager role back.`);
			}
			return false;
		}
		if (implied === 'manager') await applyAndReport(guildId, userId, implied, false);
		return false;
	}

	const sync = {
		/** Puts someone from the invite link on the team as a Tryout, or keeps their tier. */
		join(guildId: string, userId: string): Promise<{ tier: Tier; rolesApplied: boolean }> {
			return locked(key(guildId, userId), async () => {
				const tier = store.tierOf(guildId, userId) ?? 'tryout';
				store.setTier(guildId, userId, tier, null);
				const outcome = await applyAndReport(guildId, userId, tier);
				return { tier, rolesApplied: outcome === 'applied' };
			});
		},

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

		/** Takes someone off the team and their team roles away. See `store.removeMember`. */
		async remove(
			guildId: string,
			userId: string,
			how: { by?: string | null; force?: boolean } = {}
		): Promise<{ removed: boolean; rolesApplied: boolean }> {
			const result = await locked(key(guildId, userId), async () => {
				if (!store.removeMember(guildId, userId, how)) {
					return { removed: false, rolesApplied: false };
				}
				const outcome = await applyAndReport(guildId, userId, null);
				return { removed: true, rolesApplied: outcome === 'applied' };
			});
			if (result.removed) await gone(guildId, userId);
			return result;
		},

		/** The gateway saw a member change. */
		async memberUpdated(guildId: string, userId: string, change: RoleChange): Promise<void> {
			const team = store.get(guildId);
			if (!team || team.inactiveSince !== null) return;
			const ids = teamRoleIds(team);
			// Until setup has made all three roles, a missing one says nothing.
			if (ids.length < 3) return;
			const mine = (roles: string[]) => roles.filter((role) => ids.includes(role));
			const { previous, current } = change;
			if (previous && sameRoles(mine(previous), mine(current))) return;
			if (!store.tierOf(guildId, userId) && !mine(current).length) {
				seen.delete(key(guildId, userId));
				return;
			}
			const removed = await locked(key(guildId, userId), () =>
				adopt(guildId, userId, change).catch((error: unknown) => {
					log.warn(`Could not follow a role change in server ${guildId}`, error);
					return false;
				})
			);
			if (removed) await gone(guildId, userId);
		},

		/** The person left the server: off the team, but their profile stays. */
		async memberLeft(guildId: string, userId: string): Promise<void> {
			const removed = await locked(key(guildId, userId), async () => {
				seen.delete(key(guildId, userId));
				return store.removeMember(guildId, userId, { force: true });
			});
			if (removed) await gone(guildId, userId);
		},

		/**
		 * Hands every member their roles again, for example after setup recreated some, and
		 * takes off the team anyone who is no longer in the server.
		 */
		async applyAll(guildId: string): Promise<void> {
			let forbidden = 0;
			for (const { discordId } of store.members(guildId)) {
				const outcome = await locked(key(guildId, discordId), async () => {
					const tier = store.tierOf(guildId, discordId);
					return tier ? apply(guildId, discordId, tier) : null;
				});
				if (outcome === 'forbidden') forbidden++;
				if (outcome === 'gone') await sync.memberLeft(guildId, discordId);
			}
			if (forbidden) {
				store.log(
					guildId,
					`I couldn’t give ${forbidden} member(s) their team roles. ${ROLE_ORDER}, then run /setup again.`
				);
			}
		},

		/** Takes off the team anyone who left while the bot was not listening. */
		async reconcileDepartures(guildId: string): Promise<void> {
			for (const { discordId } of store.members(guildId)) {
				if (await discord.member(guildId, discordId)) continue;
				await sync.memberLeft(guildId, discordId);
			}
		}
	};
	return sync;
}

export type RoleSync = ReturnType<typeof createRoleSync>;
