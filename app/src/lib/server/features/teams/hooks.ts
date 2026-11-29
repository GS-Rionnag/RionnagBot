/**
 * What other features do when a team changes. Register once at start-up. Hooks run after the
 * database already shows the change; one that fails is logged and does not stop the others.
 */
import type { Logger } from '../../log.ts';

export interface HookList<A extends unknown[]> {
	/** Returns a function that removes the hook again. */
	add(hook: (...args: A) => unknown): () => void;
	/** Used by the feature that owns the list. */
	run(...args: A): Promise<void>;
}

export function hookList<A extends unknown[]>(name: string, log: Logger): HookList<A> {
	const hooks = new Set<(...args: A) => unknown>();
	return {
		add(hook) {
			hooks.add(hook);
			return () => hooks.delete(hook);
		},
		async run(...args) {
			for (const hook of hooks) {
				try {
					await hook(...args);
				} catch (error) {
					log.error(`A ${name} hook failed`, error);
				}
			}
		}
	};
}

export function createTeamHooks(log: Logger) {
	return {
		/** The bot left the server: `(guildId)`. */
		onTeamInactive: hookList<[guildId: string]>('team inactive', log),
		/** The team's rank range changed: `(guildId)`. */
		onTeamRangeChanged: hookList<[guildId: string]>('team range', log),
		/**
		 * Someone is no longer on a team (left, removed or deleted their account), but the team
		 * remains: `(guildId, userId)`. Their votes are already gone; confirmed scrims are not.
		 */
		onMemberRemoved: hookList<[guildId: string, userId: string]>('member removed', log)
	};
}

export type TeamHooks = ReturnType<typeof createTeamHooks>;
