/**
 * Routes each DM the assistant account received (spec section 10): into the person's open
 * conversation; else to the listed item it names; else, within limits, to the item the AI picks;
 * "Which one?" when it is unclear; and to the owner when it is not about a listed scrim.
 *
 * Each person's DMs are handled in order, one at a time, and everyone's take turns at acting on
 * them. The exception is waiting for the AI, which takes a while: that gives up the turn.
 */
import type { Db } from '../../db/index.ts';
import type { Logger } from '../../log.ts';
import { fitting, type BoardItem } from '../adverts/board.ts';
import type { Classification, Classifier } from './ai.ts';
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

const HOUR = 3600;

/** Waits for the AI's answer about a stored DM, letting others be handled meanwhile. */
type Aside = <T>(message: StoredMessage, work: () => Promise<T>) => Promise<T>;

/** One holder at a time, in the order asked. Resolves with what gives the turn up. */
function turns() {
	let last = Promise.resolve();
	return async (): Promise<() => void> => {
		let release!: () => void;
		const mine = new Promise<void>((done) => (release = done));
		const before = last;
		last = before.then(() => mine);
		await before;
		return release;
	};
}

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
	const takeTurn = turns();
	/** The last DM in each person's line. */
	const lines = new Map<string, Promise<void>>();
	/** DMs in a line and not yet done. */
	const taken = new Set<string>();
	/** The stored message of each DM the AI is being asked about, by DM message ID. */
	const asking = new Map<string, number>();
	let stopped = false;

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

	async function open(person: Person, message: StoredMessage, item: BoardItem, at: number) {
		if (!(await core.openItem(person, item, at))) await owner().fallback(person, message);
	}

	/** "Which one?", within the limit. */
	async function ask(person: Person, message: StoredMessage, choices: BoardItem[], at: number) {
		if (!limits.allow(person.id, 'unclear', at)) return owner().fallback(person, message);
		await core.say(person.id, null, whichOne(choices), at);
	}

	async function route(
		person: Person,
		message: StoredMessage,
		at: number,
		aside: Aside
	): Promise<void> {
		const toOwner = () => owner().fallback(person, message);
		const items = listed(at);
		const text = message.content.trim();
		if (!items.length || !text) return toOwner();

		const match = matchDeterministic(text, items, timeZone);
		if (match?.kind === 'item') {
			return open(person, message, items.find((i) => i.number === match.item)!, at);
		}
		if (match?.kind === 'choose') {
			return ask(person, message, items.filter((i) => match.items.includes(i.number)), at);
		}

		if (!classifier || !limits.allow(person.id, 'ai', at)) return toOwner();
		const recent = store
			.unrouted(person.id, at - HOUR, 'in')
			.map((m) => m.content)
			.filter(Boolean);
		// Only what an advert can show, so a call costs no more as teams are added.
		const shown = fitting(items);
		const answer = await aside(message, () => classifier.classify(recent, shown));
		if (!stopped) await classified(person, message, shown, answer);
	}

	/** Acts on the AI's answer as things stand now, which may have changed while it thought. */
	async function classified(
		person: Person,
		message: StoredMessage,
		shown: BoardItem[],
		answer: Classification
	): Promise<void> {
		const at = now();
		const conversation = store.openFor(person.id);
		if (conversation) return append(conversation, store.message(message.id)!, at);
		const items = listed(at);
		if (answer.kind === 'not_scrim' || !items.length) return owner().fallback(person, message);
		// Only the very listing the AI was shown: it may have gone, and its number moved on.
		const meant = shown.find((i) => i.number === answer.item);
		const still = items.find(
			(i) =>
				i.number === meant?.number &&
				i.guildId === meant.guildId &&
				i.startsAt === meant.startsAt
		);
		if (still) return open(person, message, still, at);
		return ask(person, message, fitting(items), at);
	}

	async function handle(row: InboxRow, aside: Aside): Promise<void> {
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
		else await route(person, message, at, aside);
	}

	/** Handles one DM when it is its turn. */
	async function work(row: InboxRow): Promise<void> {
		let release = await takeTurn();
		const aside: Aside = async (message, ai) => {
			asking.set(row.messageId, message.id);
			release();
			try {
				return await ai();
			} finally {
				release = await takeTurn();
				asking.delete(row.messageId);
			}
		};
		try {
			if (stopped) return;
			db.prepare('UPDATE dm_inbox SET processed_at = ? WHERE message_id = ?').run(
				now(),
				row.messageId
			);
			await handle(row, aside);
		} catch (error) {
			log.error('Could not handle a DM', error);
		} finally {
			release();
		}
	}

	/** Puts the DM behind the others from the same person. */
	function lineUp(row: InboxRow): Promise<void> {
		const before = lines.get(row.authorId) ?? Promise.resolve();
		const done: Promise<void> = before
			.then(() => work(row))
			.finally(() => {
				taken.delete(row.messageId);
				if (lines.get(row.authorId) === done) lines.delete(row.authorId);
			});
		taken.add(row.messageId);
		lines.set(row.authorId, done);
		return done;
	}

	/** Undoes the taking of a DM that nothing has yet been done about. */
	function giveBack(dmMessageId: string, storedId: number): void {
		db.transaction(() => {
			const removed = db
				.prepare('DELETE FROM conversation_messages WHERE id = ? AND conversation_id IS NULL')
				.run(storedId).changes;
			// In a conversation by now, it has been passed on and stays handled.
			if (!removed) return;
			db.prepare('UPDATE dm_inbox SET processed_at = NULL WHERE message_id = ?').run(dmMessageId);
		}).immediate();
	}

	return {
		/**
		 * Takes every DM not yet handled, oldest first, into its sender's line, so one person
		 * waiting for the AI holds up nobody else. Each is marked handled before it is routed, so
		 * a crash can lose one but never answer it twice. Resolves with how many were taken, once
		 * they are done.
		 */
		async processInbox(): Promise<number> {
			if (stopped) return 0;
			const rows = (
				db
					.prepare(
						`SELECT message_id AS messageId, channel_id AS channelId, author_id AS authorId,
							author_name AS authorName, author_avatar_url AS authorAvatarUrl, content,
							attachments, created_at AS createdAt
						FROM dm_inbox WHERE processed_at IS NULL ORDER BY created_at, message_id`
					)
					.all() as InboxRow[]
			).filter((row) => !taken.has(row.messageId));
			await Promise.all(rows.map(lineUp));
			return rows.length;
		},

		/**
		 * Handles nothing more, and resolves once nothing is being acted on. DMs the AI has not
		 * answered about, and those behind them, are left for the next start.
		 */
		async stop(): Promise<void> {
			stopped = true;
			for (const [dmMessageId, storedId] of asking) giveBack(dmMessageId, storedId);
			asking.clear();
			(await takeTurn())();
		}
	};
}

export type Intake = ReturnType<typeof createIntake>;
