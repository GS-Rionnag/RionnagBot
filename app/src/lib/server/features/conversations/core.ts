/**
 * Opening and closing conversations, and the assistant's own messages. The forum and owner
 * sides do the Discord work; this keeps the rules that hold for both: one open conversation per
 * person, everything recorded, the next queued item opened when one closes, and an outreach
 * given up when its conversation ends.
 */
import type { Db } from '../../db/index.ts';
import { enqueue, newNonce } from '../../link/outbox.ts';
import type { Logger } from '../../log.ts';
import type { BoardItem } from '../adverts/board.ts';
import type { Conversation, ConversationStore, StoredMessage } from './store.ts';
import { forumEnded, gotIt, ownerEnded } from './templates.ts';

/** What a conversation is about: a listed item, or an outreach time (no number). */
export interface ConversationItem {
	guildId: string;
	number: number | null;
	startsAt: number;
	endsAt: number;
	rankMin: string;
	rankMax: string;
}

/** Why a conversation ended, which decides what is done in Discord. */
export type CloseReason =
	| 'button'
	| 'thread'
	| 'expired'
	| 'failure'
	| 'outreach_failed'
	| 'outreach_withdrawn'
	| 'inactive'
	| 'owner_end';

export interface Person {
	id: string;
	name: string;
	avatarUrl: string | null;
}

export interface ForumSide {
	/** Creates the post and replays the conversation. False when it cannot (already logged). */
	start(conversation: Conversation, item: ConversationItem): Promise<boolean>;
	/** Mirrors one stored message into the post. */
	relay(conversation: Conversation, message: StoredMessage): Promise<void>;
	/** The conversation has ended: lock the post if that is still to be done. */
	closed(conversation: Conversation, reason: CloseReason, detail?: string): Promise<void>;
}

export interface OwnerSide {
	/** Nobody else can handle the person: queue them for the owner, with what they just sent. */
	fallback(person: Person, messages: readonly StoredMessage[]): Promise<void>;
	/** Whether the person is already queued for the owner. */
	waiting(personId: string): boolean;
	relay(conversation: Conversation, message: StoredMessage): Promise<void>;
	closed(conversation: Conversation, reason: CloseReason): Promise<void>;
	/** The person was matched to a team, so the owner need not handle them. */
	forget(personId: string): Promise<void>;
	/** A short notice to the owner. */
	tell(text: string): Promise<void>;
}

export interface Sides {
	forum: ForumSide;
	owner: OwnerSide;
}

export function createCore(options: {
	db: Db;
	store: ConversationStore;
	/** Filled in once the sides exist; they call back into the core. */
	sides: Partial<Sides>;
	listed: (now: number) => BoardItem[];
	/** Gives up the team's outreach for that time, so the next advert may be asked. */
	endOutreach: (guildId: string, startsAt: number) => unknown;
	wakeSidecar: () => unknown;
	expirySeconds: number;
	log: Logger;
}) {
	const { db, store, sides, listed, endOutreach, wakeSidecar, expirySeconds, log } = options;
	const side = <K extends keyof Sides>(key: K): Sides[K] => {
		const found = sides[key];
		if (!found) throw new Error(`The ${key} side of conversations is not set up.`);
		return found;
	};

	/** Queues a DM from the assistant and records it in the conversation, if any. */
	async function say(
		personId: string,
		conversation: Conversation | null,
		content: string,
		now: number
	): Promise<StoredMessage> {
		const message = db
			.transaction(() => {
				const outboxId = enqueue(db, 'dm_send', { user_id: personId, content, nonce: newNonce() }, now);
				return store.addMessage({
					personId,
					conversationId: conversation?.id ?? null,
					direction: 'out',
					content,
					outboxId,
					createdAt: now
				});
			})
			.immediate();
		void wakeSidecar();
		if (conversation?.kind === 'forum') await side('forum').relay(conversation, message);
		return message;
	}

	/** A team is talking to the person now, so the owner need not. */
	const takeOver = (personId: string) => side('owner').forget(personId);

	/**
	 * Opens a post for the item, replays what came before and tells the person. False, with
	 * nothing open, when the post could not be made.
	 */
	async function openItem(
		person: Person,
		item: ConversationItem,
		now: number,
		options: { announce?: boolean } = {}
	): Promise<Conversation | null> {
		const conversation = store.open(
			{
				personId: person.id,
				kind: 'forum',
				guildId: item.guildId,
				itemNumber: item.number,
				startsAt: item.startsAt,
				personName: person.name,
				personAvatarUrl: person.avatarUrl
			},
			now,
			now - expirySeconds
		);
		store.allow(person.id, now + expirySeconds);
		let started = false;
		try {
			started = await side('forum').start(conversation, item);
		} catch (error) {
			log.error('Could not open a scrim request post', error);
		}
		if (!started) {
			// Give the messages back so the owner sees them.
			db.prepare('UPDATE conversation_messages SET conversation_id = NULL WHERE conversation_id = ?').run(
				conversation.id
			);
			db.prepare('DELETE FROM conversations WHERE id = ?').run(conversation.id);
			return null;
		}
		const opened = store.byId(conversation.id)!;
		// Its post stopped working while the conversation so far was replayed.
		if (opened.status !== 'open') return null;
		await takeOver(person.id);
		if (options.announce !== false && item.number !== null) {
			await say(person.id, opened, gotIt({ ...item, number: item.number }), now);
		}
		return opened;
	}

	/** Opens the first queued item that is still listed; drops the ones that are not. */
	async function openQueued(person: Person, now: number): Promise<void> {
		for (const number of store.queued(person.id)) {
			const same = store.stillListed(person.id, number);
			store.unqueue(person.id, number);
			const item = same ? listed(now).find((i) => i.number === number) : undefined;
			if (item && (await openItem(person, item, now))) return;
		}
	}

	/** Ends an open conversation. False when it was not open. */
	async function close(
		conversation: Conversation,
		reason: CloseReason,
		now: number,
		detail?: string
	): Promise<boolean> {
		const status = reason === 'expired' ? 'expired' : 'closed';
		if (!store.close(conversation.id, status, now)) return false;
		const ended = { ...conversation, status } as Conversation;
		try {
			if (ended.kind === 'forum') await side('forum').closed(ended, reason, detail);
			else await side('owner').closed(ended, reason);
		} catch (error) {
			log.error('Could not finish closing a conversation', error);
		}
		const { guildId, startsAt, personId } = ended;
		// Ended by hand: the person learns the AI answers again. Expiry stays silent.
		if (reason === 'button' || reason === 'thread' || reason === 'owner_end') {
			await say(personId, null, ended.kind === 'forum' ? forumEnded : ownerEnded, now);
		}
		if (guildId !== null && startsAt !== null && reason !== 'outreach_failed') {
			const asked = db
				.prepare(
					`SELECT 1 FROM outreach WHERE guild_id = ? AND starts_at = ? AND person_id = ?
						AND status = 'open'`
				)
				.get(guildId, startsAt, personId);
			if (asked) endOutreach(guildId, startsAt);
		}
		await openQueued(
			{ id: personId, name: ended.personName ?? personId, avatarUrl: ended.personAvatarUrl },
			now
		);
		return true;
	}

	return { say, openItem, close, openQueued, takeOver };
}

export type Core = ReturnType<typeof createCore>;
