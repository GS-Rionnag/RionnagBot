/**
 * The owner fallback (spec section 12): people no team can take are queued for the owner, who
 * is told about one at a time in the main bot's DMs and can link that person. A linked
 * conversation is relayed both ways, as in a forum post.
 */
import { componentId } from '../../bot/features.ts';
import type { Db } from '../../db/index.ts';
import { enqueue, newNonce } from '../../link/outbox.ts';
import type { Logger } from '../../log.ts';
import type { CloseReason, Core, OwnerSide, Person } from './core.ts';
import { discordCode, type RelayDiscord } from './discord.ts';
import { stripMentions } from './forum.ts';
import type { ConversationStore, StoredMessage } from './store.ts';
import { ownerLinked } from './templates.ts';

const LIMIT = 2000;

export interface OwnerMessage {
	id: string;
	channelId: string;
	authorId: string;
	content: string;
	attachments: { url: string; name: string }[];
}

interface QueueRow {
	personId: string;
	status: 'waiting' | 'notified' | 'linked';
	noticeMessageId: string | null;
	noticeChannelId: string | null;
	personName: string | null;
	firstAt: number;
	updatedAt: number;
}

const QUEUE = `person_id AS personId, status, notice_message_id AS noticeMessageId,
	notice_channel_id AS noticeChannelId, person_name AS personName, first_at AS firstAt,
	updated_at AS updatedAt`;

const cut = (text: string) => (text.length > LIMIT ? text.slice(0, LIMIT - 1) + '…' : text);

/** A message as the owner reads it: its text and any attachment links. */
const shown = (m: StoredMessage) =>
	[m.content, ...m.attachments.map((a) => a.url)].filter(Boolean).join('\n') ||
	'*(a sticker or forwarded message)*';

export function createOwnerRelay(options: {
	db: Db;
	store: ConversationStore;
	core: Core;
	discord: RelayDiscord;
	/** Without it the fallback only records messages. */
	ownerId: string | null;
	expirySeconds: number;
	wakeSidecar: () => unknown;
	log: Logger;
	now: () => number;
}) {
	const { db, store, core, discord, ownerId, expirySeconds, log, now } = options;
	let warned = false;

	const row = (personId: string) =>
		db.prepare(`SELECT ${QUEUE} FROM owner_queue WHERE person_id = ?`).get(personId) as
			| QueueRow
			| undefined;

	const active = () =>
		db
			.prepare(`SELECT ${QUEUE} FROM owner_queue WHERE status IN ('notified', 'linked')`)
			.get() as QueueRow | undefined;

	/** Sends the owner a DM. Null when there is no owner or Discord refused. */
	async function toOwner(content: string, buttons?: Parameters<RelayDiscord['send']>[1]['buttons']) {
		if (!ownerId) {
			if (!warned) log.warn('OWNER_DISCORD_ID is not set: messages for the owner are dropped');
			warned = true;
			return null;
		}
		try {
			const channelId = await discord.openDm(ownerId);
			const messageId = await discord.send(channelId, { content: cut(content), buttons });
			return { channelId, messageId };
		} catch (error) {
			log.warn(`Could not message the owner (Discord code ${discordCode(error)})`);
			return null;
		}
	}

	/** Takes the Link button off an old notice. */
	async function retire(queued: QueueRow, note: string): Promise<void> {
		if (!queued.noticeChannelId || !queued.noticeMessageId) return;
		try {
			await discord.edit(queued.noticeChannelId, queued.noticeMessageId, { buttons: [] });
			await discord.send(queued.noticeChannelId, { content: note });
		} catch (error) {
			log.warn(`Could not update an owner notice (Discord code ${discordCode(error)})`);
		}
	}

	/** Tells the owner about the next waiting person, unless someone is already in hand. */
	async function notifyNext(): Promise<void> {
		if (active()) return;
		const next = db
			.prepare(
				`SELECT ${QUEUE} FROM owner_queue WHERE status = 'waiting'
				ORDER BY first_at, person_id LIMIT 1`
			)
			.get() as QueueRow | undefined;
		if (!next) return;
		const at = now();
		const said = store.unrouted(next.personId, at - expirySeconds, 'in').map(shown);
		if (!said.length) {
			db.prepare('DELETE FROM owner_queue WHERE person_id = ?').run(next.personId);
			return notifyNext();
		}
		const name = next.personName ?? next.personId;
		const sent = await toOwner(`New message from ${name} (${next.personId}): ${said.join('\n')}`, [
			{
				customId: componentId('conversations', 'link', next.personId),
				label: 'Link conversation',
				style: 'primary'
			}
		]);
		if (!sent) return;
		db.prepare(
			`UPDATE owner_queue SET status = 'notified', notice_message_id = ?, notice_channel_id = ?,
				updated_at = ? WHERE person_id = ?`
		).run(sent.messageId, sent.channelId, at, next.personId);
	}

	/** Ends a person's place in the queue and moves on to the next. */
	async function drop(personId: string, note: string | null): Promise<void> {
		const queued = row(personId);
		if (!queued) return;
		db.prepare('DELETE FROM owner_queue WHERE person_id = ?').run(personId);
		if (queued.status === 'notified' && note) await retire(queued, note);
		await notifyNext();
	}

	const side: OwnerSide = {
		waiting: (personId) => Boolean(row(personId)),

		async fallback(person: Person, messages: readonly StoredMessage[]) {
			const at = now();
			db.prepare(
				`INSERT INTO owner_queue(person_id, status, first_at, updated_at, person_name)
				VALUES (?, 'waiting', ?, ?, ?)
				ON CONFLICT(person_id) DO UPDATE SET updated_at = excluded.updated_at,
					person_name = excluded.person_name`
			).run(person.id, at, at, person.name);
			const queued = row(person.id)!;
			if (queued.status === 'notified') {
				await toOwner(`More from ${person.name} (${person.id}): ${messages.map(shown).join('\n')}`);
				return;
			}
			await notifyNext();
		},

		async relay(conversation, message) {
			if (message.direction !== 'in' || message.relayMessageId) return;
			const name = conversation.personName ?? conversation.personId;
			const sent = await toOwner(`**${name}:** ${shown(message)}`);
			if (!sent) return;
			store.setMessage(message.id, {
				relayMessageId: sent.messageId,
				relayChannelId: sent.channelId,
				status: 'delivered'
			});
			if (message.dmMessageId && message.dmChannelId) {
				enqueue(db, 'react', {
					channel_id: message.dmChannelId,
					message_id: message.dmMessageId,
					emoji: '✅'
				});
				void options.wakeSidecar();
			}
		},

		async closed(conversation, reason: CloseReason) {
			const name = conversation.personName ?? conversation.personId;
			db.prepare('DELETE FROM owner_queue WHERE person_id = ?').run(conversation.personId);
			const why = reason === 'expired' ? ' after 24 hours without messages' : '';
			await toOwner(`The conversation with ${name} (${conversation.personId}) ended${why}.`);
			await notifyNext();
		},

		async forget(personId) {
			await drop(personId, 'A team is handling them now.');
		},

		async tell(text) {
			await toOwner(text);
		}
	};

	return {
		...side,
		notifyNext,

		/** A DM from the owner to the bot: relayed to the linked person, unless it is a note. */
		async onOwnerMessage(message: OwnerMessage): Promise<void> {
			if (!ownerId || message.authorId !== ownerId) return;
			const conversation = store.openList('owner')[0];
			if (!conversation || message.content.trimStart().startsWith('//')) return;
			const content = stripMentions(message.content).slice(0, LIMIT);
			const attachments = message.attachments.map(({ url, name }) => ({ url, filename: name }));
			if (!content && !attachments.length) return;
			const at = now();
			db.transaction(() => {
				const outboxId = enqueue(
					db,
					'dm_send',
					{
						user_id: conversation.personId,
						content,
						nonce: newNonce(),
						...(attachments.length ? { attachments } : {})
					},
					at
				);
				store.addMessage({
					personId: conversation.personId,
					conversationId: conversation.id,
					direction: 'out',
					content,
					attachments,
					relayMessageId: message.id,
					relayChannelId: message.channelId,
					outboxId,
					createdAt: at
				});
				store.touch(conversation.id, at);
				store.allow(conversation.personId, at + expirySeconds);
			}).immediate();
			void options.wakeSidecar();
		},

		/** The Link and End buttons. Only the owner may use them. */
		async press(action: string, arg: string, userId: string): Promise<string> {
			if (!ownerId || userId !== ownerId) return 'Only the owner can do that.';
			const at = now();
			if (action === 'end') {
				const conversation = store.byId(Number(arg));
				if (!conversation || conversation.kind !== 'owner' || conversation.status !== 'open') {
					return 'This conversation has already ended.';
				}
				await core.close(conversation, 'owner_end', at);
				return 'Ended.';
			}
			const queued = row(arg);
			if (!queued || queued.status !== 'notified') return 'This notice has expired.';
			if (store.openFor(arg)) {
				await drop(arg, 'A team is handling them now.');
				return 'A team is already talking to them.';
			}
			const conversation = store.open(
				{ personId: arg, kind: 'owner', personName: queued.personName },
				at,
				at - expirySeconds
			);
			store.allow(arg, at + expirySeconds);
			db.prepare(
				`UPDATE owner_queue SET status = 'linked', updated_at = ? WHERE person_id = ?`
			).run(at, arg);
			await core.say(arg, conversation, ownerLinked, at);
			const name = queued.personName ?? arg;
			if (queued.noticeChannelId && queued.noticeMessageId) {
				try {
					await discord.edit(queued.noticeChannelId, queued.noticeMessageId, {
						buttons: [
							{
								customId: componentId('conversations', 'end', String(conversation.id)),
								label: 'End',
								style: 'danger'
							}
						]
					});
				} catch (error) {
					log.warn(`Could not update an owner notice (Discord code ${discordCode(error)})`);
				}
			}
			return `Linked with ${name}. What you write here is sent to them; start with // to keep a note.`;
		},

		/** Notices nobody linked within the expiry, and people left waiting that long. */
		async expire(at: number): Promise<void> {
			const stale = db
				.prepare(
					`SELECT ${QUEUE} FROM owner_queue WHERE status IN ('waiting', 'notified')
						AND updated_at <= ?`
				)
				.all(at - expirySeconds) as QueueRow[];
			for (const queued of stale) {
				db.prepare('DELETE FROM owner_queue WHERE person_id = ?').run(queued.personId);
				if (queued.status === 'notified') await retire(queued, 'That notice expired.');
			}
			await notifyNext();
		}
	};
}

export type OwnerRelay = ReturnType<typeof createOwnerRelay>;
