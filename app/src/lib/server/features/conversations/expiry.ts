/**
 * A conversation with no message either way for the expiry time ends: its post is locked, or
 * the owner's link is ended. The person is never told. Old owner notices go the same way.
 */
import type { Core } from './core.ts';
import type { DmLimits } from './limits.ts';
import type { OwnerRelay } from './owner.ts';
import type { ConversationStore } from './store.ts';

export function createExpiry(options: {
	store: ConversationStore;
	core: Core;
	owner: Pick<OwnerRelay, 'expire'>;
	limits: Pick<DmLimits, 'prune'>;
	expirySeconds: number;
}) {
	const { store, core, owner, limits, expirySeconds } = options;
	return {
		/** Returns how many conversations ended. */
		async run(now: number): Promise<number> {
			let ended = 0;
			for (const conversation of store.openList()) {
				if (conversation.lastActivityAt > now - expirySeconds) continue;
				if (await core.close(conversation, 'expired', now)) ended++;
			}
			await owner.expire(now);
			limits.prune(now);
			return ended;
		}
	};
}
