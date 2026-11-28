/**
 * Teams: one server is one team. The website and the bot share one `Teams` object; other
 * features read `store`, write log lines with `store.log` and register into `hooks`.
 */
import { ApplicationCommandOptionType, GatewayIntentBits, MessageFlags } from 'discord.js';
import { RANKS } from '../../../ranks.ts';
import { SCRIM_GAME } from '../../../scrims.ts';
import type { Feature } from '../../bot/types.ts';
import type { Db } from '../../db/index.ts';
import { getGame } from '../../forms/games.ts';
import type { Logger } from '../../log.ts';
import type { TeamDiscord } from './discord.ts';
import { createTeamHooks } from './hooks.ts';
import { createLogPoster } from './poster.ts';
import { createSetup, type SetupResult } from './setup.ts';
import { createTeamStore } from './store.ts';
import { createRoleSync } from './sync.ts';

const POST_EVERY_MS = 5_000;

export function createTeams(options: {
	db: Db;
	discord: TeamDiscord;
	log: Logger;
	now?: () => number;
}) {
	const { db, discord, log, now = () => Math.floor(Date.now() / 1000) } = options;
	const store = createTeamStore(db, now);
	const hooks = createTeamHooks(log);
	const sync = createRoleSync({ store, discord, log });
	const setup = createSetup({ db, store, discord, sync, hooks, log, now });
	const poster = createLogPoster({ db, discord, log, now });

	return {
		store,
		hooks,
		sync,
		setup,
		poster,
		discord,
		/**
		 * Starts the background rounds. Only the process running the bot calls this. The
		 * returned function stops them and waits for the one in hand.
		 */
		start(): () => Promise<void> {
			const post = setInterval(() => {
				poster.flush().catch((error: unknown) => log.error('Team log round failed', error));
			}, POST_EVERY_MS);
			post.unref();
			return async () => {
				clearInterval(post);
				await poster.idle();
			};
		}
	};
}

export type Teams = ReturnType<typeof createTeams>;

export const inviteLink = (publicOrigin: string, code: string) => `${publicOrigin}/?invite=${code}`;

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

export function teamsFeature(teams: Teams, options: { publicOrigin: string }): Feature {
	return {
		key: 'teams',
		intents: [GatewayIntentBits.Guilds],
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
					await interaction.editReply({
						content: setupReply(result, options.publicOrigin),
						allowedMentions: { parse: [] }
					});
				}
			}
		],
		components: [],
		events: {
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
