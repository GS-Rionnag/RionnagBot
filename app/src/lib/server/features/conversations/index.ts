/**
 * Conversations with people who DM the assistant account: the intake that finds their advert
 * line, the forum relay to the team, the owner fallback, and expiry. See spec sections 10 to 12.
 */
import {
	ActionRowBuilder,
	ButtonBuilder,
	ButtonStyle,
	ChannelType,
	GatewayIntentBits,
	MessageFlags,
	Partials,
	type MessageComponentInteraction,
	type ModalSubmitInteraction
} from 'discord.js';
import { componentId } from '../../bot/features.ts';
import type { Feature } from '../../bot/types.ts';
import type { DmConfig } from '../../config.ts';
import type { Db } from '../../db/index.ts';
import { expireQueued } from '../../link/outbox.ts';
import type { Logger } from '../../log.ts';
import type { BoardItem } from '../adverts/board.ts';
import type { OutreachEnd, OutreachSeed } from '../adverts/outreach.ts';
import type { BookingResult } from '../scrims/booking.ts';
import type { Responder } from './ai.ts';
import { createCore, type Sides } from './core.ts';
import { createDelivery } from './delivery.ts';
import type { RelayDiscord } from './discord.ts';
import { createExpiry } from './expiry.ts';
import { createForumRelay, type ButtonAnswer } from './forum.ts';
import { createIntake } from './intake.ts';
import { createDmLimits } from './limits.ts';
import { createOwnerRelay } from './owner.ts';
import { createConversationStore } from './store.ts';

const SWEEP_MS = 60_000;

type Wakes = { onWake(topic: 'dm' | 'outbox', handler: () => unknown): () => void };

export function createConversations(options: {
	db: Db;
	scrims: {
		board: { listed(now: number): BoardItem[] };
		confirmScrim(
			guildId: string,
			startsAt: number,
			by: string,
			opponentId?: string | null
		): BookingResult;
		cancelScrim(guildId: string, startsAt: number, by: string): 'ok' | 'not_booked';
		endOutreach(guildId: string, startsAt: number): unknown;
	};
	teamLog: (guildId: string, text: string) => void;
	discord: RelayDiscord;
	dms: Pick<DmConfig, 'timeZone' | 'limits' | 'debounce'>;
	responder: Responder | null;
	ownerId: string | null;
	expirySeconds: number;
	/** Messages Managers may add while an asked opponent has not answered. */
	unansweredMessages?: number;
	assistant: { name: string; avatarUrl: string | null };
	wakeSidecar: () => unknown;
	log: Logger;
	now?: () => number;
}) {
	const { db, scrims, discord, dms, expirySeconds, wakeSidecar, log } = options;
	const now = options.now ?? (() => Math.floor(Date.now() / 1000));
	const listed = (at: number) => scrims.board.listed(at);
	const store = createConversationStore(db);
	const limits = createDmLimits(db, dms.limits);
	const sides: Partial<Sides> = {};
	const core = createCore({
		db,
		store,
		sides,
		listed,
		endOutreach: (guildId, startsAt) => scrims.endOutreach(guildId, startsAt),
		wakeSidecar,
		expirySeconds,
		log
	});
	const forum = createForumRelay({
		db,
		store,
		core,
		discord,
		scrims,
		teamLog: options.teamLog,
		assistant: options.assistant,
		timeZone: dms.timeZone,
		expirySeconds,
		unansweredMessages: options.unansweredMessages,
		wakeSidecar,
		log,
		now
	});
	const owner = createOwnerRelay({
		db,
		store,
		core,
		discord,
		ownerId: options.ownerId,
		expirySeconds,
		wakeSidecar,
		log,
		now
	});
	sides.forum = forum;
	sides.owner = owner;
	const delivery = createDelivery({ store, discord, log });
	const intake = createIntake({
		db,
		store,
		core,
		sides,
		limits,
		responder: options.responder,
		listed,
		timeZone: dms.timeZone,
		expirySeconds,
		debounce: dms.debounce,
		log,
		now
	});
	const expiry = createExpiry({ store, core, owner, limits, expirySeconds });

	/** The minute's round: quiet conversations end and unposted messages are tried again. */
	async function sweep(at: number): Promise<void> {
		await expiry.run(at);
		await forum.retryUnposted();
	}

	const lastCaptcha = () =>
		db
			.prepare(`SELECT COALESCE(MAX(id), 0) FROM sidecar_outbox WHERE error = 'captcha_required'`)
			.pluck()
			.get() as number;
	let captchaTold = lastCaptcha();

	/** Applies send outcomes; queued DMs and reactions that waited too long fail first. */
	async function settle(): Promise<void> {
		expireQueued(db, now());
		await delivery.settle();
		const captcha = lastCaptcha();
		if (captcha <= captchaTold) return;
		captchaTold = captcha;
		// The sidecar sends nothing more until someone restarts it.
		await owner.tell(
			'Discord asked the assistant account for a captcha, so it has stopped sending. ' +
				'Solve it in that account, then restart the sidecar.'
		);
	}

	async function answer(
		interaction: MessageComponentInteraction | ModalSubmitInteraction,
		reply: Promise<ButtonAnswer>,
		id = ''
	) {
		const { content, ephemeral, confirm } = await reply;
		const button =
			confirm &&
			new ButtonBuilder()
				.setCustomId(componentId('conversations', confirm.action, id))
				.setLabel(confirm.label)
				.setStyle(ButtonStyle.Danger);
		await interaction.reply({
			content,
			allowedMentions: { parse: [] },
			...(button ? { components: [new ActionRowBuilder<ButtonBuilder>().addComponents(button)] } : {}),
			...(ephemeral ? { flags: MessageFlags.Ephemeral } : {})
		});
	}

	const forumButton = (action: string) => ({
		name: action,
		execute: async (
			interaction: MessageComponentInteraction | ModalSubmitInteraction,
			args: string[]
		) => {
			const press = () =>
				forum.press(action, args[0] ?? '', {
					userId: interaction.user.id,
					guildId: interaction.guildId,
					channelId: interaction.channelId
				});
			// Closing takes several Discord calls, longer than the three seconds an answer may.
			if (action !== 'close') return answer(interaction, press(), args[0] ?? '');
			await interaction.deferReply({ flags: MessageFlags.Ephemeral });
			const { content } = await press();
			await interaction.editReply({ content, allowedMentions: { parse: [] } });
		}
	});

	const ownerButton = (action: string) => ({
		name: action,
		execute: async (
			interaction: MessageComponentInteraction | ModalSubmitInteraction,
			args: string[]
		) => {
			// Acknowledged first: linking and ending message Discord several times.
			await interaction.deferReply();
			const text = await owner.press(action, args[0] ?? '', interaction.user.id);
			await interaction.editReply({ content: text, allowedMentions: { parse: [] } });
		}
	});

	const feature: Feature = {
		key: 'conversations',
		intents: [
			GatewayIntentBits.Guilds,
			GatewayIntentBits.GuildMessages,
			GatewayIntentBits.MessageContent,
			GatewayIntentBits.DirectMessages
		],
		partials: [Partials.Channel],
		commands: [],
		components: [
			forumButton('confirm'),
			forumButton('cancel'),
			forumButton('cancelyes'),
			forumButton('close'),
			ownerButton('link'),
			ownerButton('end')
		],
		events: {
			messageCreate: async (message) => {
				const attachments = [...message.attachments.values()].map((a) => ({
					url: a.url,
					name: a.name,
					size: a.size
				}));
				if (message.guildId && message.channel.isThread()) {
					await forum.onThreadMessage({
						id: message.id,
						channelId: message.channelId,
						guildId: message.guildId,
						authorId: message.author.id,
						fromHuman: !message.author.bot && !message.webhookId && !message.system,
						content: message.content,
						attachments
					});
				} else if (!message.guildId && !message.author.bot) {
					await owner.onOwnerMessage({
						id: message.id,
						channelId: message.channelId,
						authorId: message.author.id,
						content: message.content,
						attachments
					});
				}
			},
			threadUpdate: async (_before, thread) => {
				if (thread.archived || thread.locked) await forum.onThreadClosed(thread.id);
			},
			threadDelete: async (thread) => {
				await forum.onThreadGone(thread.id);
			},
			channelDelete: async (channel) => {
				if (channel.type === ChannelType.GuildForum) {
					await forum.onChannelGone(channel.guildId, channel.id);
				}
			}
		}
	};

	return {
		store,
		core,
		forum,
		owner,
		intake,
		delivery,
		expiry,
		feature,
		settle,
		sweep,
		onOutreach: (seed: OutreachSeed) => forum.onOutreach(seed),
		onOutreachEnded: (end: OutreachEnd) => forum.onOutreachEnded(end),
		teamInactive: (guildId: string) => forum.teamInactive(guildId),

		/** Handles DMs and send outcomes on wakes and on a sweep. Returns the stopper. */
		start(link: Wakes): () => Promise<void> {
			// Not waited for: a DM the AI is thinking about must not hold back the next wake.
			const readInbox = () => {
				intake.processInbox().catch((error) => log.error('Could not read the DM inbox', error));
			};
			const removers = [link.onWake('dm', readInbox), link.onWake('outbox', () => settle())];
			const timer = setInterval(() => {
				sweep(now()).catch((error) => log.error('The conversation sweep failed', error));
			}, SWEEP_MS);
			timer.unref();
			// DMs that arrived or were still waiting while the app was down.
			readInbox();
			return async () => {
				clearInterval(timer);
				removers.forEach((remove) => remove());
				// First, so a call cut short below is not taken for an answer.
				await intake.stop();
				await options.responder?.close();
			};
		}
	};
}

export type Conversations = ReturnType<typeof createConversations>;
