/**
 * Conversations with people who DM the assistant account: matching their DMs to advert lines,
 * the forum relay to the team, the owner fallback, and expiry. See spec sections 10 to 12.
 */
import {
	ChannelType,
	GatewayIntentBits,
	MessageFlags,
	Partials,
	type MessageComponentInteraction,
	type ModalSubmitInteraction
} from 'discord.js';
import type { Feature } from '../../bot/types.ts';
import type { DmConfig } from '../../config.ts';
import type { Db } from '../../db/index.ts';
import { expireQueued } from '../../link/outbox.ts';
import type { Logger } from '../../log.ts';
import type { BoardItem } from '../adverts/board.ts';
import type { OutreachEnd, OutreachSeed } from '../adverts/outreach.ts';
import type { BookingResult } from '../scrims/booking.ts';
import type { Classifier } from './ai.ts';
import { createCore, type Sides } from './core.ts';
import { createDelivery } from './delivery.ts';
import type { RelayDiscord } from './discord.ts';
import { createExpiry } from './expiry.ts';
import { createForumRelay } from './forum.ts';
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
	dms: Pick<DmConfig, 'timeZone' | 'limits'>;
	classifier: Classifier | null;
	ownerId: string | null;
	expirySeconds: number;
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
		classifier: options.classifier,
		listed,
		timeZone: dms.timeZone,
		expirySeconds,
		log,
		now
	});
	const expiry = createExpiry({ store, core, owner, limits, expirySeconds });

	/** Applies send outcomes; queued DMs and reactions that waited too long fail first. */
	async function settle(): Promise<void> {
		expireQueued(db, now());
		await delivery.settle();
	}

	async function answer(
		interaction: MessageComponentInteraction | ModalSubmitInteraction,
		reply: Promise<{ content: string; ephemeral: boolean }>
	) {
		const { content, ephemeral } = await reply;
		await interaction.reply({
			content,
			allowedMentions: { parse: [] },
			...(ephemeral ? { flags: MessageFlags.Ephemeral } : {})
		});
	}

	const forumButton = (action: string) => ({
		name: action,
		execute: (interaction: MessageComponentInteraction | ModalSubmitInteraction, args: string[]) =>
			answer(
				interaction,
				forum.press(action, args[0] ?? '', {
					userId: interaction.user.id,
					guildId: interaction.guildId,
					channelId: interaction.channelId
				})
			)
	});

	const ownerButton = (action: string) => ({
		name: action,
		execute: async (
			interaction: MessageComponentInteraction | ModalSubmitInteraction,
			args: string[]
		) => {
			const text = await owner.press(action, args[0] ?? '', interaction.user.id);
			await interaction.reply({ content: text, allowedMentions: { parse: [] } });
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
		onOutreach: (seed: OutreachSeed) => forum.onOutreach(seed),
		onOutreachEnded: (end: OutreachEnd) => forum.onOutreachEnded(end),
		teamInactive: (guildId: string) => forum.teamInactive(guildId),

		/** Handles DMs and send outcomes on wakes and on a sweep. Returns the stopper. */
		start(link: Wakes): () => Promise<void> {
			const removers = [
				link.onWake('dm', () => intake.processInbox()),
				link.onWake('outbox', () => settle())
			];
			const sweep = setInterval(() => {
				expiry.run(now()).catch((error) => log.error('Conversation expiry failed', error));
			}, SWEEP_MS);
			sweep.unref();
			return async () => {
				clearInterval(sweep);
				removers.forEach((remove) => remove());
			};
		}
	};
}

export type Conversations = ReturnType<typeof createConversations>;
