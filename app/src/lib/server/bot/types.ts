import type {
	ChatInputCommandInteraction,
	ClientEvents,
	GatewayIntentBits,
	MessageComponentInteraction,
	ModalSubmitInteraction,
	Partials,
	RESTPostAPIChatInputApplicationCommandsJSONBody
} from 'discord.js';

export type FeatureKey = 'uwuify' | 'teams' | 'scrims' | 'conversations' | 'owner';

export interface BotCommand {
	/** Defaults to global registration. Guild commands are registered in each installed guild. */
	scope?: 'guild';
	definition: RESTPostAPIChatInputApplicationCommandsJSONBody;
	execute(interaction: ChatInputCommandInteraction): unknown;
}

export interface ComponentHandler {
	/** Second part of the custom ID: `<feature>:<name>[:argument]`. */
	name: string;
	execute(interaction: MessageComponentInteraction | ModalSubmitInteraction, args: string[]): unknown;
}

/** Gateway events a feature listens to. Every server's events arrive: the listener filters. */
export type FeatureEvents = { [E in keyof ClientEvents]?: (...args: ClientEvents[E]) => unknown };

/** Everything one feature contributes to the bot, in every server. */
export interface Feature {
	key: FeatureKey;
	intents: GatewayIntentBits[];
	partials?: Partials[];
	commands: BotCommand[];
	components: ComponentHandler[];
	events: FeatureEvents;
}
