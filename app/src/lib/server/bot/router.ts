/**
 * The only place that connects Discord to server modules, so every command,
 * component and event is checked against its guild here.
 */
import {
	MessageFlags,
	type Client,
	type ClientEvents,
	type Interaction,
	type RepliableInteraction
} from 'discord.js';
import type { Logger } from '../log.ts';
import type { LoadedServer } from './registry.ts';
import type { GuildEvent } from './types.ts';

async function run(
	interaction: RepliableInteraction,
	what: string,
	action: () => unknown,
	log: Logger
): Promise<'handled'> {
	try {
		await action();
	} catch (error) {
		log.error(`${what} failed`, error);
		const answer = {
			content: 'Something went wrong. Please try again.',
			flags: MessageFlags.Ephemeral
		} as const;
		try {
			if (interaction.replied || interaction.deferred) await interaction.followUp(answer);
			else await interaction.reply(answer);
		} catch (replyError) {
			log.warn(`${what}: could not report the failure`, replyError);
		}
	}
	return 'handled';
}

export async function routeInteraction(
	servers: LoadedServer[],
	interaction: Interaction,
	log: Logger
): Promise<'handled' | 'ignored'> {
	const server = servers.find((s) => s.profile.guildId === interaction.guildId);
	if (!server) return 'ignored';

	if (interaction.isChatInputCommand()) {
		// Only this guild's own registration: never a global or another server's command.
		if (interaction.commandGuildId !== interaction.guildId) return 'ignored';
		const command = server.module.commands.find(
			(c) => c.definition.name === interaction.commandName
		);
		if (!command) return 'ignored';
		return run(
			interaction,
			`/${interaction.commandName}`,
			() => command.execute(interaction),
			log
		);
	}

	if (interaction.isMessageComponent() || interaction.isModalSubmit()) {
		const [key, name, ...args] = interaction.customId.split(':');
		if (key !== server.profile.key) return 'ignored';
		const handler = server.module.components.find((c) => c.name === name);
		if (!handler) return 'ignored';
		return run(
			interaction,
			`${key}:${name}`,
			() => handler.execute(interaction, args),
			log
		);
	}

	return 'ignored';
}

const guildOf: { [E in GuildEvent]: (...args: ClientEvents[E]) => string | null } = {
	guildMemberAdd: (member) => member.guild.id,
	guildMemberRemove: (member) => member.guild.id,
	messageCreate: (message) => message.guildId
};

export function bindGuildEvents(
	client: Pick<Client, 'on'>,
	servers: LoadedServer[],
	log: Logger
): void {
	const bind = <E extends GuildEvent>(event: E) => {
		const listening = servers.filter((s) => s.module.events[event]);
		if (!listening.length) return;
		client.on(event, async (...args: ClientEvents[E]) => {
			try {
				const guildId = guildOf[event](...args);
				const server = listening.find((s) => s.profile.guildId === guildId);
				await server?.module.events[event]?.(...args);
			} catch (error) {
				log.error(`${event} listener failed`, error);
			}
		});
	};
	for (const event of Object.keys(guildOf) as GuildEvent[]) bind(event);
}
