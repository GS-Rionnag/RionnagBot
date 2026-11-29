/**
 * The forum relay (spec section 11): one post per conversation in the team's scrim requests
 * forum. The person's DMs and the assistant's replies are posted through the forum's webhook;
 * what Managers write in the post is sent to the person as a DM, with ✅ once delivered.
 */
import { componentId } from '../../bot/features.ts';
import type { Db } from '../../db/index.ts';
import { enqueue, newNonce } from '../../link/outbox.ts';
import type { Logger } from '../../log.ts';
import type { OutreachEnd, OutreachSeed } from '../adverts/outreach.ts';
import type { BookingResult } from '../scrims/booking.ts';
import type { CloseReason, ConversationItem, Core, ForumSide } from './core.ts';
import { failureReason } from './delivery.ts';
import {
	discordCode,
	isGone,
	UNKNOWN_WEBHOOK,
	type RelayDiscord,
	type RelayFile
} from './discord.ts';
import type { Attachment, Conversation, ConversationStore, StoredMessage } from './store.ts';

/** What Discord lets a webhook upload, per file and per message. */
export const UPLOAD_LIMIT_BYTES = 10 * 1024 * 1024;
const MAX_FILES = 10;
const CHUNK = 1900;
const WEBHOOK_NAME = 'Scrim requests';
/** Sweeps that may try to post a message before it is given up: about ten minutes. */
const RELAY_ATTEMPTS = 10;
const EPOCH_MS = 1_420_070_400_000n;

export interface ThreadMessage {
	id: string;
	channelId: string;
	guildId: string;
	authorId: string;
	/** Bots, webhooks and system messages are not relayed. */
	fromHuman: boolean;
	content: string;
	attachments: { url: string; name: string; size: number }[];
}

export interface ButtonPress {
	userId: string;
	guildId: string | null;
	channelId: string | null;
}

export type ButtonAnswer = {
	content: string;
	ephemeral: boolean;
	/** A follow-up button to ask for, such as "are you sure?". */
	confirm?: { action: string; label: string };
};

type ScrimActions = {
	confirmScrim(
		guildId: string,
		startsAt: number,
		by: string,
		opponentId?: string | null
	): BookingResult;
	cancelScrim(guildId: string, startsAt: number, by: string): 'ok' | 'not_booked';
};

interface TeamRow {
	forumId: string | null;
	managerRoleId: string | null;
	webhookId: string | null;
	webhookToken: string | null;
	inactive: number;
}

/** When a Discord account was made, from its ID. */
export const accountCreatedAt = (userId: string): number =>
	Number(((BigInt(userId) >> 22n) + EPOCH_MS) / 1000n);

export function postTitle(name: string, number: number | null, startsAt: number, timeZone: string) {
	const time = new Date(startsAt * 1000).toLocaleString('en-US', {
		timeZone,
		weekday: 'short',
		month: 'short',
		day: 'numeric',
		hour: 'numeric',
		minute: '2-digit',
		timeZoneName: 'short'
	});
	const tag = number === null ? 'outreach' : `#${number}`;
	const tail = ` · ${tag} · ${time}`;
	return name.replace(/\s+/g, ' ').slice(0, 100 - tail.length) + tail;
}

/** Mentions are removed so a DM never carries one. */
export const stripMentions = (text: string) =>
	text
		.replace(/<@[!&]?\d+>|<#\d+>|<\/[^:>]+:\d+>/g, '')
		.replace(/@(everyone|here)\b/g, '$1')
		.replace(/[ \t]{2,}/g, ' ')
		.trim();

function chunks(text: string): string[] {
	const parts: string[] = [];
	for (let at = 0; at < text.length; at += CHUNK) parts.push(text.slice(at, at + CHUNK));
	return parts.length ? parts : [''];
}

export function createForumRelay(options: {
	db: Db;
	store: ConversationStore;
	core: Core;
	discord: RelayDiscord;
	scrims: ScrimActions;
	teamLog: (guildId: string, text: string) => void;
	assistant: { name: string; avatarUrl: string | null };
	timeZone: string;
	expirySeconds: number;
	/** Messages Managers may add while an asked opponent has not answered. */
	unansweredMessages?: number;
	wakeSidecar: () => unknown;
	log: Logger;
	now: () => number;
}) {
	const { db, store, core, discord, scrims, teamLog, assistant, timeZone, log, now } = options;
	const { unansweredMessages = 2 } = options;
	/** Messages and conversations being posted right now, which a retry must leave alone. */
	const posting = new Set<number>();
	const replaying = new Set<number>();
	const failures = new Map<number, number>();

	const team = (guildId: string) =>
		db
			.prepare(
				`SELECT forum_channel_id AS forumId, manager_role_id AS managerRoleId, webhook_id AS webhookId,
					webhook_token AS webhookToken, inactive_since IS NOT NULL AS inactive
				FROM teams WHERE guild_id = ?`
			)
			.get(guildId) as TeamRow | undefined;

	const when = (c: Conversation) => `<t:${c.startsAt}:F>`;

	/** The post can no longer be used: say so in the team log and end the conversation. */
	async function lost(conversation: Conversation, error: unknown): Promise<void> {
		log.warn(`A scrim request post stopped working (Discord code ${discordCode(error)})`);
		await core.close(conversation, 'failure', now());
	}

	/** Posts through the forum's webhook, making a new webhook once if it was deleted. */
	async function viaWebhook(
		conversation: Conversation,
		message: {
			content: string;
			username: string;
			avatarUrl: string | null;
			files?: RelayFile[];
		}
	): Promise<string> {
		const guildId = conversation.guildId!;
		const row = team(guildId);
		if (!row?.forumId || row.inactive) throw new Error('The team has no forum.');
		let webhook =
			row.webhookId && row.webhookToken ? { id: row.webhookId, token: row.webhookToken } : null;
		for (let attempt = 0; ; attempt++) {
			try {
				if (!webhook) throw Object.assign(new Error('no webhook'), { missing: true });
				return await discord.executeWebhook(webhook, conversation.threadId!, message);
			} catch (error) {
				const missing = !webhook || discordCode(error) === UNKNOWN_WEBHOOK;
				if (!missing || attempt > 0) throw error;
				webhook = await discord.createWebhook(row.forumId, WEBHOOK_NAME);
				db.prepare('UPDATE teams SET webhook_id = ?, webhook_token = ? WHERE guild_id = ?').run(
					webhook.id,
					webhook.token,
					guildId
				);
				teamLog(guildId, 'The scrim requests webhook was missing, so a new one was made.');
			}
		}
	}

	/** Downloads what fits under the upload limit; the rest is linked. */
	async function files(
		attachments: Attachment[]
	): Promise<{ files: RelayFile[]; links: string[] }> {
		const out: RelayFile[] = [];
		const links: string[] = [];
		let total = 0;
		for (const a of attachments) {
			const size = a.size ?? 0;
			const fits = out.length < MAX_FILES && size <= UPLOAD_LIMIT_BYTES - total;
			const data = fits ? await discord.download(a.url, UPLOAD_LIMIT_BYTES - total) : null;
			if (data) {
				out.push({ name: a.filename, data });
				total += data.length;
			} else {
				links.push(a.url);
			}
		}
		return { files: out, links };
	}

	const relay: ForumSide['relay'] = async (conversation, message) => {
		if (conversation.status !== 'open' || !conversation.threadId) return;
		// Read afresh: the replay and a retry may each hold an older copy.
		if (posting.has(message.id) || store.message(message.id)?.relayMessageId) return;
		posting.add(message.id);
		try {
			await post(conversation, message);
		} finally {
			posting.delete(message.id);
		}
	};

	async function post(conversation: Conversation, message: StoredMessage): Promise<void> {
		const fromPerson = message.direction === 'in';
		const who = fromPerson
			? {
					username: conversation.personName ?? conversation.personId,
					avatarUrl: conversation.personAvatarUrl
				}
			: { username: assistant.name, avatarUrl: assistant.avatarUrl };
		const upload = fromPerson ? await files(message.attachments) : { files: [], links: [] };
		let text = [message.content, ...upload.links].filter(Boolean).join('\n');
		if (!text && !upload.files.length) text = '*(a sticker or forwarded message)*';
		const parts = chunks(text);
		let first: string | null = null;
		try {
			for (const [index, part] of parts.entries()) {
				const last = index === parts.length - 1;
				const id = await viaWebhook(conversation, {
					content: part,
					...who,
					files: last && upload.files.length ? upload.files : undefined
				});
				first ??= id;
			}
		} catch (error) {
			if (isGone(error) || (error as Error).message === 'The team has no forum.') {
				return lost(conversation, error);
			}
			log.warn(
				`Could not relay a message into a scrim request post (Discord code ${discordCode(error)})`
			);
			return;
		}
		store.setMessage(message.id, {
			relayMessageId: first,
			relayChannelId: conversation.threadId
		});
		if (fromPerson && message.dmMessageId && message.dmChannelId) {
			enqueue(db, 'react', {
				channel_id: message.dmChannelId,
				message_id: message.dmMessageId,
				emoji: '✅'
			});
			store.setMessage(message.id, { status: 'delivered' });
			void options.wakeSidecar();
		}
	}

	/** A note from the bot in a post, which may itself be out of reach. */
	async function note(threadId: string, content: string): Promise<void> {
		try {
			await discord.send(threadId, { content });
		} catch (error) {
			log.warn(`Could not write in a scrim request post (Discord code ${discordCode(error)})`);
		}
	}

	/**
	 * Tries again what the webhook could not take, oldest first so the order holds, and gives a
	 * message up after enough failures, saying so in the post.
	 */
	async function retryUnposted(): Promise<void> {
		for (const { id } of store.openList('forum')) {
			if (replaying.has(id)) continue;
			for (const message of store.messages(id)) {
				if (message.relayMessageId || message.status !== 'pending') continue;
				const conversation = store.byId(id)!;
				if (conversation.status !== 'open' || !conversation.threadId) break;
				if (posting.has(message.id)) break;
				await relay(conversation, message);
				if (store.message(message.id)?.relayMessageId) {
					failures.delete(message.id);
					continue;
				}
				const failed = (failures.get(message.id) ?? 0) + 1;
				if (failed < RELAY_ATTEMPTS) {
					failures.set(message.id, failed);
					break;
				}
				failures.delete(message.id);
				store.setMessage(message.id, { status: 'failed' });
				const whose = message.direction === 'in' ? 'their' : 'the assistant’s';
				await note(
					conversation.threadId,
					`Couldn’t post one of ${whose} messages here. It is in the assistant’s DMs.`
				);
			}
		}
	}

	async function start(conversation: Conversation, item: ConversationItem & { offerUrl?: string }) {
		const guildId = conversation.guildId!;
		const row = team(guildId);
		if (!row?.forumId || row.inactive) {
			if (row && !row.inactive)
				teamLog(
					guildId,
					'A scrim request came in, but the team has no forum. Run /setup to repair it.'
				);
			return false;
		}
		const name = conversation.personName ?? conversation.personId;
		const created = accountCreatedAt(conversation.personId);
		const fields = [
			{ name: 'Discord name', value: name.slice(0, 1024), inline: true },
			{ name: 'ID', value: conversation.personId, inline: true },
			{
				name: 'Account age',
				value: `<t:${created}:R> (<t:${created}:D>)`,
				inline: true
			},
			{
				name: item.number === null ? 'Outreach' : `Item #${item.number}`,
				value: `<t:${item.startsAt}:F> (<t:${item.startsAt}:R>)`,
				inline: true
			},
			{
				name: 'Rank range',
				value: `${item.rankMin} - ${item.rankMax}`,
				inline: true
			}
		];
		if (item.offerUrl)
			fields.push({
				name: 'Their advert',
				value: item.offerUrl,
				inline: false
			});
		const id = String(conversation.id);
		let threadId: string;
		try {
			threadId = await discord.createForumPost(
				row.forumId,
				postTitle(name, item.number, item.startsAt, timeZone),
				{
					managerRoleId: row.managerRoleId ?? undefined,
					embeds: [
						{
							title: 'Scrim request',
							description:
								'Messages here are sent to them as DMs from the assistant. Start a message with ; to keep it here.',
							fields
						}
					],
					buttons: [
						{
							customId: componentId('conversations', 'confirm', id),
							label: 'Confirm scrim',
							style: 'success'
						},
						{
							customId: componentId('conversations', 'cancel', id),
							label: 'Cancel scrim',
							style: 'danger'
						},
						{
							customId: componentId('conversations', 'close', id),
							label: 'Close conversation',
							style: 'secondary'
						}
					]
				}
			);
		} catch (error) {
			log.warn(`Could not open a scrim request post (Discord code ${discordCode(error)})`);
			teamLog(
				guildId,
				'A scrim request came in, but its post could not be made in the scrim requests forum. Run /setup to repair it.'
			);
			return false;
		}
		store.setThread(conversation.id, threadId, threadId);
		teamLog(guildId, `A scrim request conversation opened for <t:${item.startsAt}:F>.`);
		const opened = store.byId(conversation.id)!;
		replaying.add(conversation.id);
		try {
			for (const message of store.messages(conversation.id)) {
				const current = store.byId(conversation.id)!;
				if (current.status !== 'open') break;
				await relay(opened, message);
			}
		} finally {
			replaying.delete(conversation.id);
		}
		return true;
	}

	const closed: ForumSide['closed'] = async (conversation, reason, detail) => {
		const guildId = conversation.guildId!;
		const notes: Partial<Record<CloseReason, string>> = {
			button: `Conversation closed${detail ? ` by ${detail}` : ''}. Their next DM starts afresh.`,
			expired: 'Closed after 24 hours without messages.',
			outreach_failed: `Closed: the assistant couldn’t message them (${failureReason(detail ?? null)}).`,
			outreach_withdrawn: 'Closed: the message to them was withdrawn before it was sent.'
		};
		const logs: Partial<Record<CloseReason, string>> = {
			button: `A scrim request conversation for ${when(conversation)} was closed.`,
			thread: `A scrim request conversation for ${when(conversation)} was closed.`,
			expired: `A scrim request conversation for ${when(conversation)} expired.`,
			failure: `A scrim request conversation for ${when(conversation)} ended: its post, the forum or the webhook is gone.`,
			outreach_failed: `A scrim request conversation for ${when(conversation)} ended: the opponent couldn’t be messaged.`,
			outreach_withdrawn: `A scrim request conversation for ${when(conversation)} ended: the message was withdrawn.`
		};
		if (logs[reason] && conversation.threadId && !team(guildId)?.inactive)
			teamLog(guildId, logs[reason]);
		if (
			!conversation.threadId ||
			reason === 'thread' ||
			reason === 'failure' ||
			reason === 'inactive'
		)
			return;
		const note = notes[reason];
		if (note) {
			try {
				await discord.send(conversation.threadId, { content: note });
			} catch (error) {
				log.warn(`Could not send a post's closing note (Discord code ${discordCode(error)})`);
			}
		}
		if (conversation.starterMessageId) {
			try {
				await discord.edit(conversation.threadId, conversation.starterMessageId, { buttons: [] });
			} catch (error) {
				log.warn(`Could not remove a post's buttons (Discord code ${discordCode(error)})`);
			}
		}
		try {
			await discord.closeThread(conversation.threadId);
		} catch (error) {
			log.warn(`Could not close a scrim request post (Discord code ${discordCode(error)})`);
		}
	};

	const isManager = (guildId: string, userId: string) =>
		Boolean(
			db
				.prepare(
					`SELECT 1 FROM team_members WHERE guild_id = ? AND discord_id = ? AND tier = 'manager'`
				)
				.get(guildId, userId)
		);

	/**
	 * Whether a team has said all it may to an opponent it asked who has not answered, so one
	 * request cannot become a stream of unwanted DMs.
	 */
	function saidEnough(conversation: Conversation): boolean {
		// Only a conversation that outreach opened has no listed item.
		if (conversation.itemNumber !== null) return false;
		const said = store.messages(conversation.id);
		// With no answer, everything said is ours: the request itself and the follow-ups.
		return !said.some((m) => m.direction === 'in') && said.length > unansweredMessages;
	}

	/** The conversation a button belongs to, if it was pressed in that conversation's post. */
	function pressed(id: string, press: ButtonPress): Conversation | null {
		const conversation = store.byId(Number(id));
		if (!conversation || conversation.kind !== 'forum' || conversation.status !== 'open')
			return null;
		if (conversation.guildId !== press.guildId || conversation.threadId !== press.channelId)
			return null;
		return conversation;
	}

	return {
		start,
		relay,
		closed,
		retryUnposted,

		/** A message in a forum post: Managers' words go to the person. */
		async onThreadMessage(message: ThreadMessage): Promise<void> {
			if (!message.fromHuman) return;
			const conversation = store.byThread(message.channelId);
			if (!conversation || conversation.guildId !== message.guildId) return;
			if (message.content.trimStart().startsWith(';')) return;
			const content = stripMentions(message.content).slice(0, 2000);
			const attachments = message.attachments.map(({ url, name }) => ({
				url,
				filename: name
			}));
			if (!content && !attachments.length) return;
			if (saidEnough(conversation)) {
				try {
					await discord.react(message.channelId, message.id, '❌');
				} catch (error) {
					log.warn(`Could not mark a message (Discord code ${discordCode(error)})`);
				}
				await note(
					message.channelId,
					'Not sent: they haven’t answered yet. Until they do, the assistant sends at most ' +
						`${unansweredMessages} more messages after the first.`
				);
				return;
			}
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
				store.allow(conversation.personId, at + options.expirySeconds);
			}).immediate();
			void options.wakeSidecar();
		},

		/** The post was archived or locked in Discord: the relay ends. */
		async onThreadClosed(threadId: string): Promise<void> {
			const conversation = store.byThread(threadId);
			if (conversation) await core.close(conversation, 'thread', now());
		},

		/** The post or the whole forum was deleted. */
		async onThreadGone(threadId: string): Promise<void> {
			const conversation = store.byThread(threadId);
			if (conversation) await core.close(conversation, 'failure', now());
		},

		async onChannelGone(guildId: string, channelId: string): Promise<void> {
			if (team(guildId)?.forumId !== channelId) return;
			for (const conversation of store.openList('forum')) {
				if (conversation.guildId === guildId) await core.close(conversation, 'failure', now());
			}
		},

		/** The bot left the server: its conversations end without touching Discord. */
		async teamInactive(guildId: string): Promise<void> {
			for (const conversation of store.openList('forum')) {
				if (conversation.guildId === guildId) await core.close(conversation, 'inactive', now());
			}
		},

		/** An outreach message was queued: open its post. The message itself is already queued. */
		async onOutreach(seed: OutreachSeed): Promise<void> {
			if (store.openFor(seed.personId)) return;
			const at = now();
			let person: { name: string; avatarUrl: string | null } | null = null;
			try {
				person = await discord.user(seed.personId);
			} catch (error) {
				log.warn(`Could not look up an opponent (Discord code ${discordCode(error)})`);
			}
			// Only what follows the message belongs to this team: earlier DMs were not meant for it.
			const conversation = store.open(
				{
					personId: seed.personId,
					kind: 'forum',
					guildId: seed.guildId,
					startsAt: seed.startsAt,
					personName: person?.name ?? seed.personId,
					personAvatarUrl: person?.avatarUrl ?? null
				},
				at,
				seed.at
			);
			const asked = store.addMessage({
				personId: seed.personId,
				conversationId: conversation.id,
				direction: 'out',
				content: seed.content,
				outboxId: seed.outboxId,
				createdAt: seed.at
			});
			store.allow(seed.personId, at + options.expirySeconds);
			const item = {
				guildId: seed.guildId,
				number: null,
				startsAt: seed.startsAt,
				endsAt: seed.endsAt,
				rankMin: seed.rankMin,
				rankMax: seed.rankMax,
				offerUrl: seed.offer.url
			};
			if (await start(conversation, item)) {
				if (store.byId(conversation.id)?.status === 'open') await core.takeOver(seed.personId);
				return;
			}
			// No post (already logged): their replies route as any DM would, and the outreach is
			// given up as unanswered in time. The message to them stays in the send queue only: kept
			// here unattached, it would be replayed into whichever team's post they reached next.
			db.prepare('DELETE FROM conversation_messages WHERE id = ?').run(asked.id);
			db.prepare(
				'UPDATE conversation_messages SET conversation_id = NULL WHERE conversation_id = ?'
			).run(conversation.id);
			db.prepare('DELETE FROM conversations WHERE id = ?').run(conversation.id);
		},

		/** An outreach ended: a message that never reached the person ends its conversation. */
		async onOutreachEnded(end: OutreachEnd): Promise<void> {
			const conversation = store.openFor(end.personId);
			if (
				!conversation ||
				conversation.guildId !== end.guildId ||
				conversation.startsAt !== end.startsAt
			)
				return;
			if (end.reason === 'failed') {
				await core.close(conversation, 'outreach_failed', now(), end.error);
				return;
			}
			const answered = store.messages(conversation.id).some((m) => m.direction === 'in');
			if (!end.sent && !answered) await core.close(conversation, 'outreach_withdrawn', now());
		},

		/** The buttons on a post's first message. Only the team's Managers may use them. */
		async press(action: string, id: string, press: ButtonPress): Promise<ButtonAnswer> {
			const conversation = pressed(id, press);
			if (!conversation) return { content: 'This conversation has ended.', ephemeral: true };
			if (!isManager(conversation.guildId!, press.userId)) {
				return {
					content: 'Only the team’s Managers can do that.',
					ephemeral: true
				};
			}
			const { guildId, startsAt } = conversation as Conversation & {
				guildId: string;
				startsAt: number;
			};
			if (action === 'close') {
				await core.close(conversation, 'button', now(), `<@${press.userId}>`);
				return { content: 'Conversation closed.', ephemeral: true };
			}
			if (action === 'confirm') {
				const result = scrims.confirmScrim(guildId, startsAt, press.userId, conversation.personId);
				const answers: Record<BookingResult, string> = {
					ok: `Scrim confirmed by <@${press.userId}>.`,
					booked: 'That scrim is already confirmed.',
					not_ready: 'That time no longer has six players.',
					lineup_changed: 'The lineup changed; try again.',
					invalid_time: 'That time can no longer be confirmed.',
					ineligible: 'That time can no longer be confirmed.',
					not_booked: 'That time can no longer be confirmed.'
				};
				return { content: answers[result], ephemeral: result !== 'ok' };
			}
			// Cancelling removes the scrim for everyone, so the first press only asks.
			if (action === 'cancel') {
				return {
					content: `Are you sure? This cancels the confirmed scrim at <t:${startsAt}:F> for the whole team and can’t be undone.`,
					ephemeral: true,
					confirm: { action: 'cancelyes', label: 'Yes, cancel the scrim' }
				};
			}
			if (action !== 'cancelyes') {
				return { content: 'This button is no longer active.', ephemeral: true };
			}
			const result = scrims.cancelScrim(guildId, startsAt, press.userId);
			return result === 'ok'
				? {
						content: `Scrim cancelled by <@${press.userId}>.`,
						ephemeral: false
					}
				: {
						content: 'There is no confirmed scrim at that time.',
						ephemeral: true
					};
		}
	};
}

export type ForumRelay = ReturnType<typeof createForumRelay>;
