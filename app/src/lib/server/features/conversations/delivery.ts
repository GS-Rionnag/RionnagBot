/**
 * Applies what the sidecar reports about relayed DMs: ✅ on the relayed message once it was
 * delivered, ❌ and a one-line note when it was not. Nothing is sent again.
 */
import type { Logger } from '../../log.ts';
import { discordCode, type RelayDiscord } from './discord.ts';
import type { ConversationStore } from './store.ts';

const REASONS: Record<string, string> = {
	dm_closed: 'they don’t accept DMs from the assistant',
	expired: 'it waited too long to be sent',
	cancelled: 'it was withdrawn',
	captcha_required: 'Discord asked the assistant for a captcha',
	not_delivered: 'it never arrived',
	unconfirmed: 'it may not have arrived'
};

export const failureReason = (error: string | null) =>
	REASONS[error ?? ''] ?? `the send failed (${error ?? 'unknown'})`;

export function createDelivery(options: {
	store: ConversationStore;
	discord: Pick<RelayDiscord, 'react' | 'send'>;
	log: Logger;
}) {
	const { store, discord, log } = options;

	const quietly = async (what: string, work: () => Promise<unknown>) => {
		try {
			await work();
		} catch (error) {
			log.warn(`Could not ${what} (Discord code ${discordCode(error)})`);
		}
	};

	return {
		async settle(): Promise<void> {
			for (const message of store.settledSends()) {
				const delivered = message.outcome === 'done';
				store.setMessage(message.id, {
					status: delivered ? 'delivered' : 'failed'
				});
				const conversation =
					message.conversationId === null ? undefined : store.byId(message.conversationId);
				const channel = message.relayChannelId ?? conversation?.threadId ?? null;
				if (message.relayMessageId && message.relayChannelId) {
					const { relayChannelId, relayMessageId } = message;
					await quietly('mark a relayed message', () =>
						discord.react(relayChannelId, relayMessageId, delivered ? '✅' : '❌')
					);
				}
				if (!delivered && channel && conversation?.status === 'open') {
					await quietly('note a failed delivery', () =>
						discord.send(channel, {
							content: `Couldn’t deliver that message: ${failureReason(message.error)}.`
						})
					);
				}
			}
		}
	};
}

export type Delivery = ReturnType<typeof createDelivery>;
