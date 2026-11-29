/** The only place that connects Discord to features. */
import {
	MessageFlags,
	type Client,
	type ClientEvents,
	type Interaction,
	type RepliableInteraction
} from 'discord.js';
import type { Logger } from '../log.ts';
import type { LoadedFeatures } from './features.ts';

const privately = (content: string) => ({ content, flags: MessageFlags.Ephemeral }) as const;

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
		const answer = privately('Something went wrong. Please try again.');
		try {
			if (interaction.replied || interaction.deferred) await interaction.followUp(answer);
			else await interaction.reply(answer);
		} catch (replyError) {
			log.warn(`${what}: could not report the failure`, replyError);
		}
	}
	return 'handled';
}

/** Runs the command or component. Other interactions are left to feature event listeners. */
export async function routeInteraction(
	interaction: Interaction,
	loaded: LoadedFeatures,
	log: Logger
): Promise<'handled' | 'ignored'> {
	if (interaction.isChatInputCommand()) {
		const name = interaction.commandName;
		const answer = (text: string) =>
			run(interaction, `/${name}`, () => interaction.reply(privately(text)), log);
		const command = loaded.commands.get(name);
		const registeredGuild = command?.scope === 'guild' ? interaction.guildId : null;
		if (!command || interaction.commandGuildId !== registeredGuild) {
			return answer('This command is no longer available.');
		}
		if (!interaction.guildId && (command.scope === 'guild' || command.definition.dm_permission !== true)) {
			return answer('Use this command in a server.');
		}
		return run(interaction, `/${name}`, () => command.execute(interaction), log);
	}

	if (interaction.isMessageComponent() || interaction.isModalSubmit()) {
		const [feature, name, ...args] = interaction.customId.split(':');
		const what = `${feature}:${name}`;
		const handler = loaded.components.get(what);
		return run(
			interaction,
			what,
			() =>
				handler
					? handler.execute(interaction, args)
					: interaction.reply(privately('This button is no longer active.')),
			log
		);
	}

	return 'ignored';
}

export function bindFeatureEvents(
	client: Pick<Client, 'on'>,
	{ features }: LoadedFeatures,
	log: Logger
): void {
	const bind = <E extends keyof ClientEvents>(key: string, event: E, listener: unknown) => {
		client.on(event, async (...args: ClientEvents[E]) => {
			try {
				await (listener as (...args: ClientEvents[E]) => unknown)(...args);
			} catch (error) {
				log.error(`${key} ${event} listener failed`, error);
			}
		});
	};
	for (const { key, events } of features) {
		for (const [event, listener] of Object.entries(events)) {
			bind(key, event as keyof ClientEvents, listener);
		}
	}
}
