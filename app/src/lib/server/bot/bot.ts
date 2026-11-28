import { Client, Events, GatewayIntentBits, Partials } from 'discord.js';
import type { Config } from '../config.ts';
import type { Logger } from '../log.ts';
import { restCommandApi, syncCommands, type CommandApi } from './commands.ts';
import type { LoadedServer } from './registry.ts';
import { bindGuildEvents, routeInteraction } from './router.ts';

/** One client serves every server; intents are the union of what the modules need. */
export function createClient(servers: LoadedServer[]): Client {
	return new Client({
		intents: [...new Set([GatewayIntentBits.Guilds, ...servers.flatMap((s) => s.module.intents)])],
		// Without this, leave events for members that are not cached are dropped.
		partials: [Partials.GuildMember],
		allowedMentions: { parse: [] }
	});
}

export interface BotHandle {
	client: Client;
	stop(): Promise<void>;
}

export async function startBot(options: {
	config: Config;
	servers: LoadedServer[];
	log: Logger;
	client?: Client;
	api?: CommandApi;
}): Promise<BotHandle> {
	const { config, servers, log } = options;
	const client = options.client ?? createClient(servers);
	const api = options.api ?? restCommandApi(client.rest, config.clientId);
	// A mismatched client ID would aim command registration at the wrong application.
	let sameApplication = true;

	client.on(Events.InteractionCreate, (interaction) => {
		void routeInteraction(servers, interaction, log);
	});
	bindGuildEvents(client, servers, log);
	client.on(Events.GuildCreate, (guild) => {
		if (sameApplication) void syncCommands(api, servers, config.commandSync, log, guild.id);
	});
	client.once(Events.ClientReady, (ready) => {
		sameApplication = ready.application.id === config.clientId;
		if (!sameApplication) {
			log.error('DISCORD_CLIENT_ID does not match the bot token application; commands not synced');
			return;
		}
		log.info('Gateway connected');
		void syncCommands(api, servers, config.commandSync, log);
	});
	client.on(Events.Error, (error) => log.error('Discord client error', error));

	await client.login(config.discordToken.reveal());
	return { client, stop: () => client.destroy() };
}
