/**
 * `/setup`: makes this server a team, or repairs one. Everything is found again by ID, so a
 * second run creates only what is missing. Each ID is saved as soon as it exists, so a run that
 * fails part way can be finished by running it again.
 */
import { ChannelType, OverwriteType, PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import { isRankRange } from '../../../ranks.ts';
import { SCRIM_GAME } from '../../../scrims.ts';
import { SCRIM_POST_GUILD_ID } from '../../config.ts';
import type { Db } from '../../db/index.ts';
import { getGame } from '../../forms/games.ts';
import type { Logger } from '../../log.ts';
import { upsertMember } from '../../web/members.ts';
import type { ChannelState, NewChannel, Overwrite, TeamDiscord } from './discord.ts';
import type { TeamHooks } from './hooks.ts';
import { keyedLock } from './lock.ts';
import {
	actor,
	channelPermissions,
	checkSetup,
	guildPermissions,
	type ChannelNeed
} from './permissions.ts';
import type { Team, TeamResources, TeamStore } from './store.ts';
import type { RoleSync } from './sync.ts';

export type SetupResult =
	| { ok: true; team: Team }
	| { ok: false; reason: 'missing'; missing: string[] }
	| { ok: false; reason: 'refused'; message: string };

const ROLES = [
	['managerRoleId', 'Manager'],
	['memberRoleId', 'Member'],
	['tryoutRoleId', 'Tryout']
] as const;

const P = PermissionFlagsBits;
const sum = (...bits: bigint[]) => bits.reduce((all, bit) => all | bit, 0n);
const CHAT = sum(P.ViewChannel, P.SendMessages, P.ReadMessageHistory);
const POSTING = sum(
	P.ViewChannel,
	P.SendMessages,
	P.SendMessagesInThreads,
	P.ReadMessageHistory,
	P.EmbedLinks,
	P.AttachFiles,
	P.AddReactions
);

class StepFailed extends Error {
	override name = 'StepFailed';
	readonly what: string;
	readonly reason: unknown;
	constructor(what: string, reason: unknown) {
		super(`Setup step failed: ${what}`);
		this.what = what;
		this.reason = reason;
	}
}

async function step<T>(what: string, action: () => Promise<T>): Promise<T> {
	try {
		return await action();
	} catch (error) {
		throw new StepFailed(what, error);
	}
}

export function createSetup(options: {
	db: Db;
	store: TeamStore;
	discord: TeamDiscord;
	sync: RoleSync;
	hooks: TeamHooks;
	log: Logger;
	now: () => number;
}) {
	const { db, store, discord, sync, hooks, log, now } = options;
	/** One run per server at a time, so two cannot both create the same thing. */
	const locked = keyedLock();
	const refused = (message: string) => ({ ok: false, reason: 'refused', message }) as const;

	async function build(
		guildId: string,
		userId: string,
		game: string,
		rankMin: string,
		rankMax: string
	): Promise<SetupResult> {
		const guild = await discord.guild(guildId);
		if (!guild) return refused('I can’t see this server. Invite me again, then run /setup.');
		const [user, bot, channels] = await Promise.all([
			discord.member(guildId, userId),
			discord.member(guildId, discord.botId),
			discord.channels(guildId)
		]);
		if (!user || !bot) return refused('I can’t see you in this server. Please try again.');

		const before = store.get(guildId);
		const found = (id: string | null | undefined): ChannelState | undefined =>
			channels.find((channel) => channel.id === id);
		const needs: ChannelNeed[] = [];
		for (const [id, bits] of [
			[before?.logChannelId, [P.ViewChannel, P.SendMessages, P.CreateInstantInvite]],
			[before?.forumChannelId, [P.ViewChannel, P.ManageWebhooks]]
		] as const) {
			const channel = found(id);
			if (!channel) continue;
			needs.push({
				name: channel.name,
				needs: [...bits],
				bot: new PermissionsBitField(channelPermissions(guildId, guild, bot, channel))
			});
		}
		const teamRoles = guild.roles.filter((role) =>
			ROLES.some(([key]) => before?.[key] === role.id)
		);
		const missing = checkSetup(
			actor(guildId, guild, user),
			actor(guildId, guild, bot),
			needs,
			teamRoles
		);
		if (missing.length) return { ok: false, reason: 'missing', missing };

		let team = store.upsert({
			guildId,
			game,
			name: guild.name,
			rankMin,
			rankMax,
			createdBy: userId
		});
		if (team.inactiveSince !== null) store.restore(guildId);

		const save = (resources: Partial<TeamResources>) => {
			store.saveResources(guildId, resources);
			team = store.get(guildId)!;
		};
		for (const [key, name] of ROLES) {
			if (guild.roles.some((role) => role.id === team[key])) continue;
			save({ [key]: await step(`the ${name} role`, () => discord.createRole(guildId, name)) });
		}

		// Discord only lets a bot set permissions it holds itself.
		const held = guildPermissions(guildId, guild, bot);
		const rule = (id: string, allow: bigint, deny = 0n, type = OverwriteType.Role): Overwrite => ({
			id,
			type,
			allow: allow & held,
			deny: deny & held
		});
		const own = (allow: bigint) => rule(discord.botId, allow, 0n, OverwriteType.Member);
		const [manager, member, tryout] = ROLES.map(([key]) => team[key]!);

		async function channel(
			key: 'categoryId' | 'logChannelId' | 'chatChannelId' | 'forumChannelId',
			what: string,
			spec: NewChannel
		): Promise<string> {
			const existing = found(team[key]);
			return step(what, async () => {
				if (existing?.type === spec.type) {
					// Give back access that went with a deleted role; leave other changes alone.
					for (const overwrite of spec.overwrites) {
						if (existing.overwrites.some(({ id }) => id === overwrite.id)) continue;
						await discord.setOverwrite(existing.id, overwrite);
					}
					return existing.id;
				}
				const id = await discord.createChannel(guildId, spec);
				save({ [key]: id });
				return id;
			});
		}

		const parentId = await channel('categoryId', 'the category', {
			name: `${getGame(game)!.name} Esports`,
			type: ChannelType.GuildCategory,
			overwrites: []
		});
		const logId = await channel('logChannelId', '#team-log', {
			name: 'team-log',
			type: ChannelType.GuildText,
			parentId,
			overwrites: [
				rule(
					guildId,
					sum(P.ViewChannel, P.ReadMessageHistory),
					sum(
						P.SendMessages,
						P.SendMessagesInThreads,
						P.CreatePublicThreads,
						P.CreatePrivateThreads
					)
				),
				own(POSTING | P.CreateInstantInvite)
			]
		});
		await channel('chatChannelId', '#team-chat', {
			name: 'team-chat',
			type: ChannelType.GuildText,
			parentId,
			overwrites: [
				rule(guildId, 0n, P.ViewChannel),
				rule(tryout, CHAT),
				rule(member, CHAT),
				rule(manager, CHAT),
				own(POSTING)
			]
		});
		const forumId = await channel('forumChannelId', '#scrim-requests', {
			name: 'scrim-requests',
			type: ChannelType.GuildForum,
			parentId,
			overwrites: [
				rule(guildId, 0n, P.ViewChannel),
				// Manage Threads lets managers close a post, which ends its conversation.
				rule(
					manager,
					sum(
						P.ViewChannel,
						P.ReadMessageHistory,
						P.SendMessagesInThreads,
						P.ManageThreads,
						P.AttachFiles,
						P.AddReactions
					)
				),
				own(POSTING | P.ManageThreads | P.ManageWebhooks)
			]
		});

		await step('the relay webhook', async () => {
			if (team.webhookId && (await discord.webhookChannel(team.webhookId)) === forumId) return;
			const webhook = await discord.createWebhook(forumId, 'Scrim relay');
			save({ webhookId: webhook.id, webhookToken: webhook.token });
		});
		await step('the server invite', async () => {
			if (team.discordInviteUrl && (await discord.inviteExists(team.discordInviteUrl))) return;
			save({ discordInviteUrl: await discord.createInvite(logId) });
		});

		const { username, displayName, avatarHash } = user;
		upsertMember(db, { id: userId, username, displayName, avatar: avatarHash }, now());
		await sync.setTier(guildId, userId, 'manager', null);
		await sync.applyAll(guildId);
		if (before && (before.rankMin !== rankMin || before.rankMax !== rankMax)) {
			await hooks.onTeamRangeChanged.run(guildId);
		}
		return { ok: true, team: store.get(guildId)! };
	}

	return {
		runSetup(
			guildId: string,
			userId: string,
			game: string,
			rankMin: string,
			rankMax: string
		): Promise<SetupResult> {
			return locked(guildId, async () => {
				if (guildId === SCRIM_POST_GUILD_ID) {
					return refused('This server holds the shared scrim advert, so it can’t be a team.');
				}
				if (game !== SCRIM_GAME) return refused('Marvel Rivals is the only game for now.');
				if (!isRankRange(rankMin, rankMax)) {
					return refused('Pick both ranks from the list, with the lowest first.');
				}
				try {
					return await build(guildId, userId, game, rankMin, rankMax);
				} catch (error) {
					if (!(error instanceof StepFailed)) throw error;
					log.warn(`Setup of server ${guildId} stopped at ${error.what}`, error.reason);
					const forum =
						error.what === '#scrim-requests'
							? ' Forum channels may need Community turned on in Server Settings.'
							: '';
					return refused(
						`I couldn’t create ${error.what}. Check my permissions, then run /setup again to ` +
							`finish.${forum}`
					);
				}
			});
		}
	};
}
