/** RIONNAG eSports only. */
import { GatewayIntentBits, MessageFlags } from 'discord.js';
import type { ServerModule } from '../../bot/types.ts';
import type { Config } from '../../config.ts';
import type { Db } from '../../db/index.ts';
import type { Logger } from '../../log.ts';
import { removeMember } from './departures.ts';

export function rionnagModule(
	config: Pick<Config, 'publicOrigin'>,
	db: Db,
	log: Logger
): ServerModule {
	return {
		key: 'rionnag',
		// Member events are privileged: enable "Server Members Intent" in the Developer Portal.
		intents: [GatewayIntentBits.GuildMembers],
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
		events: {
			guildMemberRemove: (member) => {
				if (removeMember(db, member.id)) log.info('Deleted the site data of a departed member');
			}
		}
	};
}
