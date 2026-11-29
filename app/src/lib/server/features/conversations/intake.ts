/**
 * Routes each DM the assistant account received (spec section 10): into the person's open
 * conversation; else to the listed item it names; else, within limits, to the item the AI picks;
 * "Which one?" when it is unclear; and to the owner when it is not about a listed scrim.
 */
import type { Db } from '../../db/index.ts';
import type { Logger } from '../../log.ts';
import { fitting, type BoardItem } from '../adverts/board.ts';
import type { Classifier } from './ai.ts';
import type { Core, Person, Sides } from './core.ts';
import type { DmLimits } from './limits.ts';
import { matchDeterministic } from './match.ts';
import type { Attachment, Conversation, ConversationStore, StoredMessage } from './store.ts';
import { noted, whichOne } from './templates.ts';

interface InboxRow {
	messageId: string;
	channelId: string;
	authorId: string;
	authorName: string;
	authorAvatarUrl: string | null;
	content: string;
	attachments: string;
	createdAt: number;
}

const BATCH = 50;
const HOUR = 3600;

export function createIntake(options: {
	db: Db;
	store: ConversationStore;
	core: Core;
	sides: Partial<Sides>;
	limits: DmLimits;
	/** Null when AI matching is off. */
	classifier: Classifier | null;
	listed: (now: number) => BoardItem[];
	timeZone: string;
	expirySeconds: number;
	log: Logger;
	now: () => number;
}) {
	const { db, store, core, sides, limits, classifier, listed, timeZone, expirySeconds, log, now } =
		options;
	const owner = () => sides.owner!;

	/** A DM inside an open conversation goes there; a different item it names is queued. */
	async function append(conversation: Conversation, message: StoredMessage, at: number) {
		store.touch(conversation.id, at);
		store.allow(conversation.personId, at + expirySeconds);
		if (conversation.kind === 'owner') return owner().relay(conversation, message);
		await sides.forum!.relay(conversation, message);
		const other = message.content ? namedElsewhere(conversation, message.content, at) : null;
		if (other !== null && store.queueItem(conversation.personId, other, at)) {
			await core.say(conversation.personId, conversation, noted(other), at);
		}
	}

	/** The number of another listed item the message clearly names, or null. */
	function namedElsewhere(conversation: Conversation, text: string, at: number): number | null {
		const { guildId, startsAt, itemNumber } = conversation;
		const others = listed(at).filter((i) => i.guildId !== guildId || i.startsAt !== startsAt);
		if (!others.length) return null;
		// Its own time stands beside the others as number 0, so talk about this scrim queues
		// nothing, also once it has left the advert or another team lists the same time.
		const own = startsAt === null ? [] : [{ ...others[0], number: 0, startsAt }];
		const match = matchDeterministic(text, [...others, ...own], timeZone, {
			loneNumbersOnly: true
		});
		if (match?.kind !== 'item' || match.item === 0 || match.item === itemNumber) return null;
		return match.item;
	}

	async function route(person: Person, message: StoredMessage, at: number): Promise<void> {
		const toOwner = () => owner().fallback(person, message);
		const items = listed(at);
		const text = message.content.trim();
		if (!items.length || !text) return toOwner();

		const open = async (item: BoardItem) => {
			if (!(await core.openItem(person, item, at))) await toOwner();
		};
		const ask = async (choices: BoardItem[]) => {
			if (!limits.allow(person.id, 'unclear', at)) return toOwner();
			await core.say(person.id, null, whichOne(choices), at);
		};

		const match = matchDeterministic(text, items, timeZone);
		if (match?.kind === 'item') return open(items.find((i) => i.number === match.item)!);
		if (match?.kind === 'choose') return ask(items.filter((i) => match.items.includes(i.number)));

		if (!classifier || !limits.allow(person.id, 'ai', at)) return toOwner();
		const recent = store
			.unrouted(person.id, at - HOUR, 'in')
			.map((m) => m.content)
			.filter(Boolean);
		// Only what an advert can show, so a call costs no more as teams are added.
		const shown = fitting(items);
		const answer = await classifier.classify(recent, shown);
		const picked = answer.kind === 'item' ? shown.find((i) => i.number === answer.item) : undefined;
		if (picked) return open(picked);
		if (answer.kind === 'unclear') return ask(shown);
		return toOwner();
	}

	async function handle(row: InboxRow): Promise<void> {
		const at = now();
		const person: Person = {
			id: row.authorId,
			name: row.authorName,
			avatarUrl: row.authorAvatarUrl
		};
		// By when they were sent: a backlog handled at once is not a flood.
		const check = limits.noteMessage(person.id, at, row.createdAt);
		if (check === 'muted') return;
		if (check === 'newly_muted') {
			await owner().tell(
				`Muted ${person.name} (${person.id}) for an hour: too many DMs in a minute. ` +
					'Their messages meanwhile are dropped.'
			);
			return;
		}
		const conversation = store.openFor(person.id);
		const message = store.addMessage({
			personId: person.id,
			conversationId: conversation?.id ?? null,
			direction: 'in',
			content: row.content,
			attachments: JSON.parse(row.attachments) as Attachment[],
			dmMessageId: row.messageId,
			dmChannelId: row.channelId,
			createdAt: row.createdAt
		});
		if (conversation) await append(conversation, message, at);
		else await route(person, message, at);
	}

	return {
		/**
		 * Handles every DM not yet handled, oldest first. Each is marked handled before it is
		 * routed, so a crash can lose one but never answer it twice. Returns how many.
		 */
		async processInbox(): Promise<number> {
			let handled = 0;
			for (;;) {
				const rows = db
					.prepare(
						`SELECT message_id AS messageId, channel_id AS channelId, author_id AS authorId,
							author_name AS authorName, author_avatar_url AS authorAvatarUrl, content,
							attachments, created_at AS createdAt
						FROM dm_inbox WHERE processed_at IS NULL
						ORDER BY created_at, message_id LIMIT ${BATCH}`
					)
					.all() as InboxRow[];
				if (!rows.length) return handled;
				for (const row of rows) {
					db.prepare('UPDATE dm_inbox SET processed_at = ? WHERE message_id = ?').run(
						now(),
						row.messageId
					);
					handled++;
					try {
						await handle(row);
					} catch (error) {
						log.error('Could not handle a DM', error);
					}
				}
			}
		}
	};
}

export type Intake = ReturnType<typeof createIntake>;
