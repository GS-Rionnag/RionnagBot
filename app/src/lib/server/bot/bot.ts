import { Client, Events, GatewayIntentBits, Routes } from 'discord.js';
import type { Config } from '../config.ts';
import type { Logger } from '../log.ts';
import { restCommandApi, syncCommands, syncGuildCommands, type CommandApi } from './commands.ts';
import type { LoadedFeatures } from './features.ts';
import { bindFeatureEvents, routeInteraction } from './router.ts';

/** One client serves every server; intents and partials are the union of what features need. */
export function createClient({ features }: LoadedFeatures): Client {
	return new Client({
		intents: [...new Set([GatewayIntentBits.Guilds, ...features.flatMap((f) => f.intents)])],
		partials: [...new Set(features.flatMap((f) => f.partials ?? []))],
		allowedMentions: { parse: [] }
	});
}

export interface BotHandle {
	client: Client;
	stop(): Promise<void>;
}

export async function startBot(options: {
	config: Config;
	features: LoadedFeatures;
	log: Logger;
	client?: Client;
	api?: CommandApi;
}): Promise<BotHandle> {
	const { config, features, log } = options;
	const client = options.client ?? createClient(features);
	const token = config.discordToken.reveal();
	try {
		const application = await client.rest.setToken(token).get(Routes.oauth2CurrentApplication()) as {
			id?: string;
		} | null;
		if (application?.id !== config.clientId) {
			throw new Error('DISCORD_CLIENT_ID does not match the bot token application.');
		}
	} catch (error) {
		await client.destroy();
		throw error;
	}
	const api = options.api ?? restCommandApi(client.rest, config.clientId);

	client.on(Events.InteractionCreate, (interaction) => {
		void routeInteraction(interaction, features, log);
	});
	bindFeatureEvents(client, features, log);
	client.once(Events.ClientReady, () => {
		log.info('Gateway connected');
		void syncCommands(api, features, config.commandSync, log, [...client.guilds.cache.keys()]);
	});
	client.on(Events.GuildCreate, (guild) => {
		if (config.commandSync !== 'off') void syncGuildCommands(api, features, log, guild.id);
	});
	client.on(Events.Error, (error) => log.error('Discord client error', error));

	try {
		await client.login(token);
	} catch (error) {
		await client.destroy();
		throw error;
	}
	return { client, stop: () => client.destroy() };
}
