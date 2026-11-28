/**
 * What other features do when a team changes. Register once at start-up. Hooks run after the
 * database already shows the change; one that fails is logged and does not stop the others.
 */
import type { Logger } from '../../log.ts';

export interface HookList<A extends unknown[]> {
	/** Returns a function that removes the hook again. */
	add(hook: (...args: A) => unknown): () => void;
	/** Used by the teams feature only. */
	run(...args: A): Promise<void>;
}

function hookList<A extends unknown[]>(name: string, log: Logger): HookList<A> {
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
		onTeamRangeChanged: hookList<[guildId: string]>('team range', log)
	};
}

export type TeamHooks = ReturnType<typeof createTeamHooks>;
