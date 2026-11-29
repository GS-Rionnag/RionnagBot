/**
 * Routes each DM the assistant account received (spec section 10): into the person's open
 * conversation, else through the intake. DMs that name one listed item are asked to confirm it,
 * and a yes opens it. Everything else is, within limits, a turn for the AI, which replies, picks
 * a listed item they agreed to, or leaves them to the owner.
 *
 * DMs from someone without a conversation wait until they pause, and are handled together.
 *
 * Each person's DMs are handled in order, a batch at a time, and everyone's take turns at acting
 * on them. The exception is waiting for the AI, which takes a while: that gives up the turn.
 */
import type { DebounceSettings } from '../../config.ts';
import type { Db } from '../../db/index.ts';
import type { Logger } from '../../log.ts';
import { fitting, type BoardItem } from '../adverts/board.ts';
import type { Responder, Said, Turn } from './ai.ts';
import type { Core, Person, Sides } from './core.ts';
import type { DmLimits } from './limits.ts';
import { matchDeterministic } from './match.ts';
import { createIntakeSessions, type ListedItemRef } from './session.ts';
import type { Attachment, Conversation, ConversationStore, StoredMessage } from './store.ts';
import { confirmItem, noted, ownerRequested, whichOne } from './templates.ts';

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

/** A whole message that agrees, whatever its punctuation. */
const YES = /^(?:yes|y|yeah|yep|sure|ok|okay|ye|yea)\s*\p{P}*$/iu;

/** Whether two refer to the same listing, and not just the same, reused number. */
const sameListing = (a: ListedItemRef, b: ListedItemRef) =>
	a.number === b.number && a.guildId === b.guildId && a.startsAt === b.startsAt;

/** Waits for the AI's answer about stored DMs, letting others be handled meanwhile. */
type Aside = <T>(messages: StoredMessage[], work: () => Promise<T>) => Promise<T>;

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

function afterDelay(run: () => void, ms: number): () => void {
	const timer = setTimeout(run, ms);
	timer.unref();
	return () => clearTimeout(timer);
}

export function createIntake(options: {
	db: Db;
	store: ConversationStore;
	core: Core;
	sides: Partial<Sides>;
	limits: DmLimits;
	/** Null when AI is off. */
	responder: Responder | null;
	listed: (now: number) => BoardItem[];
	timeZone: string;
	expirySeconds: number;
	debounce: DebounceSettings;
	/** Runs `run` after `ms` milliseconds, unless the returned function is called first. */
	later?: (run: () => void, ms: number) => () => void;
	log: Logger;
	now: () => number;
}) {
	const { db, store, core, sides, limits, responder, listed, timeZone, expirySeconds } = options;
	const { debounce, later = afterDelay, log, now } = options;
	const sessions = createIntakeSessions(db, expirySeconds);
	const owner = () => sides.owner!;
	const takeTurn = turns();
	/** People whose DMs are being handled. */
	const busy = new Set<string>();
	/** The stored DMs the AI is being asked about, by person. */
	const asking = new Map<string, StoredMessage[]>();
	/** Calls off the next look at DMs that are still waiting. */
	let callOff: (() => void) | undefined;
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

	/** Appends DMs to a conversation that opened while they were being thought about. */
	async function appendAll(conversation: Conversation, messages: StoredMessage[], at: number) {
		for (const message of messages) {
			await append(conversation, store.message(message.id)!, at);
		}
	}

	/** Leaves the person to the owner, telling them so unless they are waiting already. */
	async function handOff(person: Person, batch: StoredMessage[]) {
		const waitingAlready = owner().waiting(person.id);
		sessions.reset(person.id);
		if (!waitingAlready) await core.say(person.id, null, ownerRequested, now());
		await owner().fallback(person, batch);
	}

	async function open(person: Person, batch: StoredMessage[], item: BoardItem, at: number) {
		if (!(await core.openItem(person, item, at))) await handOff(person, batch);
	}

	/** "Which one?", within the limit. Only with AI off; otherwise the AI asks. */
	async function ask(person: Person, batch: StoredMessage[], choices: BoardItem[], at: number) {
		if (!limits.allow(person.id, 'unclear', at)) return handOff(person, batch);
		await core.say(person.id, null, whichOne(choices), at);
	}

	async function route(
		person: Person,
		batch: StoredMessage[],
		at: number,
		aside: Aside
	): Promise<void> {
		const conversation = store.openFor(person.id);
		if (conversation) return appendAll(conversation, batch, at);
		const items = listed(at);
		const texts = batch.map((m) => m.content.trim()).filter(Boolean);
		if (!items.length || !texts.length) return handOff(person, batch);

		const session = sessions.get(person.id, batch[0].createdAt);
		const began = session?.firstMessageId ?? batch[0].id;
		if (!session) {
			const match = matchDeterministic(texts.join('\n'), items, timeZone);
			if (match?.kind === 'item') {
				const item = items.find((i) => i.number === match.item)!;
				sessions.confirming(person.id, item, began, at);
				await core.say(person.id, null, confirmItem(item), at);
				return;
			}
			if (match?.kind === 'choose' && !responder) {
				return ask(person, batch, items.filter((i) => match.items.includes(i.number)), at);
			}
		} else if (session.item && texts.every((text) => YES.test(text))) {
			const asked = session.item;
			const item = items.find((i) => sameListing(i, asked));
			if (item) return open(person, batch, item, at);
		}
		await think(person, batch, began, items, aside);
	}

	/** The AI's turn, in the intake conversation that began with the message `began`. */
	async function think(
		person: Person,
		batch: StoredMessage[],
		began: number,
		items: BoardItem[],
		aside: Aside
	): Promise<void> {
		const at = now();
		if (!responder || !limits.allow(person.id, 'ai', at)) return handOff(person, batch);
		sessions.ai(person.id, began, at);
		const conversation: Said[] = store
			.since(person.id, began)
			.filter((m) => m.content.trim())
			.map((m) => ({ from: m.direction === 'in' ? 'them' : 'you', text: m.content }));
		// Only what an advert can show, so a call costs no more as teams are added.
		const shown = fitting(items);
		const turn = await aside(batch, () => responder.answer(conversation, shown, at));
		if (!stopped) await act(person, batch, began, shown, turn);
	}

	/** Acts on the AI's turn as things stand now, which may have changed while it thought. */
	async function act(
		person: Person,
		batch: StoredMessage[],
		began: number,
		shown: BoardItem[],
		turn: Turn
	): Promise<void> {
		const at = now();
		const conversation = store.openFor(person.id);
		if (conversation) return appendAll(conversation, batch, at);
		const items = listed(at);
		if (turn.action === 'match') {
			// Only the very listing the AI was shown: it may have gone, and its number moved on.
			const meant = shown.find((i) => i.number === turn.item);
			const still = meant && items.find((i) => sameListing(i, meant));
			if (still) return open(person, batch, still, at);
		} else if (turn.action === 'reply' && items.length) {
			sessions.ai(person.id, began, at);
			await core.say(person.id, null, turn.reply, at);
			return;
		}
		await handOff(person, batch);
	}

	/** Stores a batch of one person's DMs and acts on it. */
	async function handle(rows: InboxRow[], aside: Aside): Promise<void> {
		const at = now();
		const latest = rows[rows.length - 1];
		const person: Person = {
			id: latest.authorId,
			name: latest.authorName,
			avatarUrl: latest.authorAvatarUrl
		};
		/** Those still to be routed: the ones that did not go into an open conversation. */
		const unrouted: StoredMessage[] = [];
		for (const row of rows) {
			// By when they were sent: a backlog handled at once is not a flood.
			const check = limits.noteMessage(person.id, at, row.createdAt);
			if (check === 'muted') continue;
			if (check === 'newly_muted') {
				await owner().tell(
					`Muted ${person.name} (${person.id}) for an hour: too many DMs in a minute. ` +
						'Their messages meanwhile are dropped.'
				);
				continue;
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
			else unrouted.push(message);
		}
		if (unrouted.length) await route(person, unrouted, at, aside);
	}

	/** DMs not yet handled, oldest first: everyone's, or one person's. */
	const waiting = (personId: string | null = null) =>
		db
			.prepare(
				`SELECT message_id AS messageId, channel_id AS channelId, author_id AS authorId,
					author_name AS authorName, author_avatar_url AS authorAvatarUrl, content,
					attachments, created_at AS createdAt
				FROM dm_inbox WHERE processed_at IS NULL AND (? IS NULL OR author_id = ?)
				ORDER BY created_at, message_id`
			)
			.all(personId, personId) as InboxRow[];

	/**
	 * When a person's waiting DMs are to be handled. At once in an open conversation; else when
	 * they have been quiet long enough, or the first has waited as long as it may.
	 */
	function dueAt(rows: InboxRow[]): number {
		const first = rows[0];
		if (store.openFor(first.authorId)) return 0;
		const session = sessions.get(first.authorId, first.createdAt);
		const quiet = session ? debounce.seconds : debounce.firstSeconds;
		const last = rows[rows.length - 1];
		return Math.min(last.createdAt + quiet, first.createdAt + debounce.maxSeconds);
	}

	/**
	 * What to handle next for a person, if anything is due: the next DM into their open
	 * conversation, else everything they have sent.
	 */
	function nextBatch(personId: string): InboxRow[] | null {
		const rows = waiting(personId);
		if (!rows.length || now() < dueAt(rows)) return null;
		return store.openFor(personId) ? rows.slice(0, 1) : rows;
	}

	/** Handles one batch when it is its turn. False when its DMs were left in the inbox. */
	async function work(batch: InboxRow[]): Promise<boolean> {
		const personId = batch[0].authorId;
		let release = await takeTurn();
		let taken = false;
		const aside: Aside = async (messages, ai) => {
			asking.set(personId, messages);
			release();
			try {
				return await ai();
			} finally {
				release = await takeTurn();
				asking.delete(personId);
			}
		};
		try {
			if (stopped) return false;
			// Marked before routing, so a crash can lose a DM but never answer it twice.
			const mark = db.prepare('UPDATE dm_inbox SET processed_at = ? WHERE message_id = ?');
			db.transaction(() => {
				for (const row of batch) mark.run(now(), row.messageId);
			}).immediate();
			taken = true;
			await handle(batch, aside);
		} catch (error) {
			log.error('Could not handle a DM', error);
		} finally {
			release();
		}
		return taken;
	}

	/** Handles a person's batches while any is due. Resolves with how many DMs that was. */
	async function serve(personId: string): Promise<number> {
		let handled = 0;
		try {
			for (;;) {
				const batch = stopped ? null : nextBatch(personId);
				if (!batch || !(await work(batch))) return handled;
				handled += batch.length;
			}
		} finally {
			busy.delete(personId);
			arm();
		}
	}

	/** Sets the timer for the soonest of the DMs still waiting. */
	function arm(): void {
		callOff?.();
		callOff = undefined;
		if (stopped) return;
		const people = Map.groupBy(waiting(), (row) => row.authorId);
		let soonest = Infinity;
		for (const [personId, rows] of people) {
			// Whoever is being served is looked at again when that is done.
			if (!busy.has(personId)) soonest = Math.min(soonest, dueAt(rows));
		}
		if (soonest === Infinity) return;
		// The clock counts whole seconds; a little over lands inside the one meant.
		const ms = Math.max(soonest - now(), 1) * 1000 + 50;
		callOff = later(() => {
			processInbox().catch((error) => log.error('Could not read the DM inbox', error));
		}, ms);
	}

	/** Undoes the taking of DMs that nothing has yet been done about. */
	function giveBack(messages: StoredMessage[]): void {
		const remove = db.prepare(
			'DELETE FROM conversation_messages WHERE id = ? AND conversation_id IS NULL'
		);
		const unmark = db.prepare('UPDATE dm_inbox SET processed_at = NULL WHERE message_id = ?');
		db.transaction(() => {
			for (const message of messages) {
				// In a conversation by now, it has been passed on and stays handled.
				if (!remove.run(message.id).changes) continue;
				sessions.forgetBegunBy(message.personId, message.id);
				unmark.run(message.dmMessageId);
				limits.forgetMessage(message.personId, message.createdAt);
			}
		}).immediate();
	}

	/**
	 * Takes every DM that is due into its sender's line, so one person waiting for the AI holds up
	 * nobody else, and sets a timer for those not yet due. Resolves with how many were handled,
	 * once they are done.
	 */
	async function processInbox(): Promise<number> {
		if (stopped) return 0;
		const due = [...new Set(waiting().map((row) => row.authorId))].filter(
			(personId) => !busy.has(personId) && nextBatch(personId)
		);
		const served = due.map((personId) => {
			busy.add(personId);
			return serve(personId);
		});
		arm();
		const counts = await Promise.all(served);
		return counts.reduce((sum, count) => sum + count, 0);
	}

	return {
		processInbox,

		/**
		 * Handles nothing more, and resolves once nothing is being acted on. DMs the AI has not
		 * answered about, and those not yet due, are left for the next start.
		 */
		async stop(): Promise<void> {
			stopped = true;
			callOff?.();
			for (const messages of asking.values()) giveBack(messages);
			asking.clear();
			(await takeTurn())();
		}
	};
}

export type Intake = ReturnType<typeof createIntake>;
