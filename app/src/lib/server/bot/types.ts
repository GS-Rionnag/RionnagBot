import type {
	ChatInputCommandInteraction,
	ClientEvents,
	GatewayIntentBits,
	MessageComponentInteraction,
	ModalSubmitInteraction,
	RESTPostAPIChatInputApplicationCommandsJSONBody
} from 'discord.js';

export type ServerKey = 'rionnag' | 'third_eye';

export interface GuildCommand {
	definition: RESTPostAPIChatInputApplicationCommandsJSONBody;
	execute(interaction: ChatInputCommandInteraction): unknown;
}

export interface ComponentHandler {
	/** Second part of the custom ID: `<server>:<name>[:argument]`. */
	name: string;
	execute(interaction: MessageComponentInteraction | ModalSubmitInteraction, args: string[]): unknown;
}

/** Gateway events a server module may listen to. Add the guild lookup in router.ts too. */
export type GuildEvent = 'guildMemberAdd' | 'guildMemberRemove' | 'messageCreate';
export type GuildEvents = { [E in GuildEvent]?: (...args: ClientEvents[E]) => unknown };

/** Everything one server contributes. It is only ever called for its own guild. */
export interface ServerModule {
	key: ServerKey;
	intents: GatewayIntentBits[];
	commands: GuildCommand[];
	components: ComponentHandler[];
	events: GuildEvents;
}
