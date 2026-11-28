/** RIONNAG eSports only. */
import { MessageFlags } from 'discord.js';
import type { ServerModule } from '../../bot/types.ts';
import type { Config } from '../../config.ts';

export function rionnagModule(config: Pick<Config, 'publicOrigin'>): ServerModule {
	return {
		key: 'rionnag',
		intents: [],
		commands: [
			{
				definition: { name: 'site', description: 'Get the RIONNAG eSports website link' },
				execute: (interaction) =>
					interaction.reply({
						content: `RIONNAG eSports website: <${config.publicOrigin}>`,
						flags: MessageFlags.Ephemeral
					})
			}
		],
		components: [],
		events: {}
	};
}
