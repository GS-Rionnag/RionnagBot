/** The Third Eye only: `/uwuify member` toggles a lock that rewrites that member's messages. */
import {
	ApplicationCommandOptionType,
	GatewayIntentBits,
	MessageFlags,
	PermissionFlagsBits
} from 'discord.js';
import type { ServerModule } from '../../bot/types.ts';
import type { Logger } from '../../log.ts';
import { openLocks, type Locks } from './locks.ts';
import { createReposter, downloadFile, type Download } from './repost.ts';

export function thirdEyeModule(options: {
	/** This server's private folder. */
	dataDir: string;
	log: Logger;
	download?: Download;
}): ServerModule & { close(): void } {
	const { dataDir, log, download = downloadFile } = options;
	let store: Locks | null | undefined;
	/** Opened when first needed. A failure turns off only this server's feature. */
	const locks = () => {
		if (store === undefined) {
			try {
				store = openLocks(dataDir);
			} catch (error) {
				store = null;
				log.error('The saved uwu locks cannot be opened; /uwuify is off until a restart', error);
			}
		}
		return store;
	};

	return {
		key: 'third_eye',
		// Message Content is privileged: it must be enabled in the Developer Portal.
		intents: [GatewayIntentBits.GuildMessages, GatewayIntentBits.MessageContent],
		commands: [
			{
				definition: {
					name: 'uwuify',
					description: 'Toggle automatic uwuification for a member',
					default_member_permissions: String(PermissionFlagsBits.ManageMessages),
					options: [
						{
							type: ApplicationCommandOptionType.User,
							name: 'member',
							description: 'Whose uwu lock to toggle',
							required: true
						}
					]
				},
				execute(interaction) {
					const reply = (content: string) =>
						interaction.reply({
							content,
							flags: MessageFlags.Ephemeral,
							allowedMentions: { parse: [] }
						});
					if (!interaction.memberPermissions?.has(PermissionFlagsBits.ManageMessages)) {
						return reply('You need Manage Messages to use this.');
					}
					const user = interaction.options.getUser('member', true);
					const member = interaction.options.getMember('member');
					if (user.bot) return reply('Choose a person, not a bot.');
					if (!member) return reply('Choose a member of this server.');
					const saved = locks();
					if (!saved) return reply('UwU locks are unavailable right now. Check the bot log.');
					const lock = !saved.has(user.id);
					if (
						lock &&
						!interaction.appPermissions?.has([
							PermissionFlagsBits.ManageMessages,
							PermissionFlagsBits.ManageWebhooks
						])
					) {
						return reply('I need Manage Messages and Manage Webhooks in this channel first.');
					}
					saved.set(user.id, lock);
					const name = 'displayName' in member ? member.displayName : (member.nick ?? user.username);
					return reply(`UwU lock ${lock ? 'enabled' : 'disabled'} for ${name} across this server.`);
				}
			}
		],
		components: [],
		events: { messageCreate: createReposter({ locks, log, download }) },
		close() {
			store?.close();
			store = undefined;
		}
	};
}
