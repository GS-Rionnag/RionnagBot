/**
 * RIONNAG eSports only. Joining the server needs nothing from the bot: there is no gate, and
 * what a newcomer can see comes from the server's own permissions.
 */
import { GatewayIntentBits, MessageFlags } from 'discord.js';
import type { ServerModule } from '../../bot/types.ts';
import type { Config } from '../../config.ts';
import type { Db } from '../../db/index.ts';
import type { Logger } from '../../log.ts';
import { removeMember } from './departures.ts';
import type { RionnagDiscord } from './discord.ts';
import { reviewButton } from './review/button.ts';
import { promoteCommand } from './roles.ts';
import { createWarnOnce } from './warn.ts';

export interface RionnagDeps {
	discord: RionnagDiscord;
	/** Wakes the runtime so Discord catches up at once. */
	changed(): void;
}

export function rionnagModule(
	config: Pick<Config, 'publicOrigin'>,
	db: Db,
	log: Logger,
	{ discord, changed }: RionnagDeps
): ServerModule {
	const warn = createWarnOnce(log);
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
			},
			promoteCommand({ db, discord, warn, changed })
		],
		components: [reviewButton({ db, discord, warn, changed })],
		events: {
			guildMemberRemove: (member) => {
				if (!removeMember(db, member.id)) return;
				log.info('Deleted the site data of a departed member');
				changed();
			}
		}
	};
}
