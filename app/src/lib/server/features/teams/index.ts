/**
 * Teams: one server is one team. Features read `store`, write log lines with `store.log`
 * and register into `hooks`.
 */
import {
	ApplicationCommandOptionType,
	escapeMarkdown,
	GatewayIntentBits,
	type InteractionReplyOptions,
	MessageFlags,
	Partials
} from 'discord.js';
import { RANKS } from '../../../ranks.ts';
import { SCRIM_GAME } from '../../../scrims.ts';
import type { Feature } from '../../bot/types.ts';
import type { Db } from '../../db/index.ts';
import { getGame } from '../../forms/games.ts';
import type { Logger } from '../../log.ts';
import type { TeamDiscord } from './discord.ts';
import { createTeamHooks } from './hooks.ts';
import { createLifecycle } from './lifecycle.ts';
import type { MemberLock } from './lock.ts';
import { createLogPoster } from './poster.ts';
import { createSetup, type SetupResult } from './setup.ts';
import { createTeamStore, type Team } from './store.ts';
import { createRoleSync } from './sync.ts';

const POST_EVERY_MS = 5_000;
const PURGE_EVERY_MS = 3_600_000;

export function createTeams(options: {
	db: Db;
	discord: TeamDiscord;
	log: Logger;
	memberLock?: MemberLock;
	now?: () => number;
}) {
	const { db, discord, log, now = () => Math.floor(Date.now() / 1000) } = options;
	const store = createTeamStore(db, now);
	const hooks = createTeamHooks(log);
	const sync = createRoleSync({ store, discord, hooks, log, memberLock: options.memberLock });
	const lifecycle = createLifecycle({ db, store, discord, sync, hooks, log, now });
	const setup = createSetup({ db, store, discord, sync, hooks, log, now });
	const poster = createLogPoster({ db, discord, log, now });

	return {
		store,
		hooks,
		sync,
		lifecycle,
		setup,
		poster,
		discord,
		/** A new rank range from the site. Listeners hear about real changes only. */
		async changeRange(guildId: string, minimum: string, maximum: string): Promise<void> {
			const before = store.get(guildId);
			if (!before) return;
			store.setRange(guildId, minimum, maximum);
			if (before.rankMin !== minimum || before.rankMax !== maximum) {
				await hooks.onTeamRangeChanged.run(guildId);
			}
		},
		/**
		 * Starts the background rounds. Only the process running the bot calls this. The
		 * returned function stops them and waits for the one in hand.
		 */
		start(): () => Promise<void> {
			const purge = () => {
				try {
					lifecycle.purge();
				} catch (error) {
					log.error('Removing old teams failed', error);
				}
			};
			purge();
			const timers = [
				setInterval(() => {
					poster.flush().catch((error: unknown) => log.error('Team log round failed', error));
				}, POST_EVERY_MS),
				setInterval(purge, PURGE_EVERY_MS)
			];
			for (const timer of timers) timer.unref();
			return async () => {
				for (const timer of timers) clearInterval(timer);
				await poster.idle();
			};
		}
	};
}

export type Teams = ReturnType<typeof createTeams>;

export const inviteLink = (publicOrigin: string, code: string) => `${publicOrigin}/?invite=${code}`;

function teamInvites(team: Team, publicOrigin: string): string {
	const website = `Team join link: <${inviteLink(publicOrigin, team.inviteCode)}>`;
	const discord = team.discordInviteUrl ? `<${team.discordInviteUrl}>` : 'Unavailable';
	return `${website}\nDiscord invite: ${discord}`;
}

function setupReply(result: SetupResult, publicOrigin: string): string {
	if (result.ok) {
		const { rankMin, rankMax, inviteCode } = result.team;
		return (
			`Setup is done for ${rankMin} to ${rankMax}.\n` +
			`Players join your team with this link:\n${inviteLink(publicOrigin, inviteCode)}\n` +
			'Share it only with people you want on the team.'
		);
	}
	if (result.reason === 'refused') return result.message;
	const items = result.missing.map((item) => `• ${item}`).join('\n');
	return `Nothing was changed. Fix these, then run /setup again:\n${items}`;
}

const rankOption = (name: string, description: string) => ({
	type: ApplicationCommandOptionType.String as const,
	name,
	description,
	required: true,
	autocomplete: true
});

export function teamsFeature(
	teams: Teams,
	options: { publicOrigin: string; ownerDiscordId?: string | null }
): Feature {
	const privateReply = {
		flags: MessageFlags.Ephemeral,
		allowedMentions: { parse: [] }
	} satisfies InteractionReplyOptions;
	return {
		key: 'teams',
		// Guild Members is privileged: it must be enabled in the Developer Portal.
		intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers],
		// So that changes and departures of members not seen since start-up arrive too.
		partials: [Partials.GuildMember],
		commands: [
			{
				definition: {
					name: 'setup',
					description: 'Set up this server as a scrim team, or repair it',
					options: [
						{
							type: ApplicationCommandOptionType.String,
							name: 'game',
							description: 'The game your team plays',
							required: true,
							choices: [{ name: getGame(SCRIM_GAME)!.name, value: SCRIM_GAME }]
						},
						rankOption('min_rank', 'The lowest rank you scrim against'),
						rankOption('max_rank', 'The highest rank you scrim against')
					]
				},
				async execute(interaction) {
					const { guildId, user, options: values } = interaction;
					if (!guildId) return;
					await interaction.deferReply({ flags: MessageFlags.Ephemeral });
					const result = await teams.setup.runSetup(
						guildId,
						user.id,
						values.getString('game', true),
						values.getString('min_rank', true),
						values.getString('max_rank', true)
					);
					// So that later role changes arrive with the roles from before.
					if (result.ok) void interaction.guild?.members.fetch().catch(() => {});
					await interaction.editReply({
						content: setupReply(result, options.publicOrigin),
						allowedMentions: { parse: [] }
					});
				}
			},
			{
				scope: 'guild',
				definition: {
					name: 'owner-invites',
					description: 'List invite links for all active teams (bot owner only)'
				},
				async execute(interaction) {
					if (interaction.user.id !== options.ownerDiscordId) {
						await interaction.reply({
							...privateReply,
							content: 'Only the bot owner can use this command.'
						});
						return;
					}
					const links = teams.store
						.all()
						.filter((team) => team.status === 'active' && team.inactiveSince === null)
						.map((team) => {
							const name = escapeMarkdown(team.name.replace(/\s+/g, ' '));
							return `${name} (${team.guildId})\n${teamInvites(team, options.publicOrigin)}`;
						})
						.join('\n\n');
					if (links.length > 2_000) {
						await interaction.reply({
							...privateReply,
							content: 'Invite links for all active teams',
							files: [{ attachment: Buffer.from(links, 'utf8'), name: 'team-invites.txt' }]
						});
						return;
					}
					await interaction.reply({
						...privateReply,
						content: links || 'No active teams have been set up.'
					});
				}
			},
			{
				scope: 'guild',
				definition: {
					name: 'team-invite',
					description: 'Show this server’s team invite links (Manager only)'
				},
				async execute(interaction) {
					const { guildId, member } = interaction;
					if (!guildId) return;
					const team = teams.store.get(guildId);
					const roleId = team?.managerRoleId;
					const roles = member?.roles;
					const isManager = roleId && roles &&
						(Array.isArray(roles) ? roles.includes(roleId) : roles.cache.has(roleId));
					if (!isManager || !team) {
						await interaction.reply({
							...privateReply,
							content: 'Only this server’s Managers can use this command.'
						});
						return;
					}
					const content =
						team.status === 'active' && team.inactiveSince === null
							? teamInvites(team, options.publicOrigin)
							: 'This team’s invite links are unavailable.';
					await interaction.reply({ ...privateReply, content });
				}
			}
		],
		components: [],
		events: {
			async clientReady(client) {
				const guilds = [...client.guilds.cache.values()];
				// With every team member cached, a role change arrives with the roles from before.
				await Promise.allSettled(
					guilds
						.filter((guild) => teams.store.get(guild.id))
						.map((guild) => guild.members.fetch())
				);
				await teams.lifecycle.reconcile(new Set(guilds.map((guild) => guild.id)));
			},
			guildDelete: (guild) => teams.lifecycle.deactivate(guild.id),
			guildUpdate(_before, guild) {
				teams.store.rename(guild.id, guild.name);
			},
			guildMemberUpdate: (before, member) =>
				teams.sync.memberUpdated(member.guild.id, member.id, {
					previous: before.partial ? null : [...before.roles.cache.keys()],
					current: [...member.roles.cache.keys()]
				}),
			guildMemberRemove: (member) => teams.sync.memberLeft(member.guild.id, member.id),
			async interactionCreate(interaction) {
				if (!interaction.isAutocomplete() || interaction.commandName !== 'setup') return;
				const typed = String(interaction.options.getFocused()).trim().toLowerCase();
				await interaction.respond(
					RANKS.filter((rank) => rank.toLowerCase().includes(typed))
						.slice(0, 25)
						.map((rank) => ({ name: rank, value: rank }))
				);
			}
		}
	};
}
