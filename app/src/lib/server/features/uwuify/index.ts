/** `/uwuify member` toggles a lock that rewrites that member's messages. Works in any server. */
import {
	ApplicationCommandOptionType,
	GatewayIntentBits,
	MessageFlags,
	PermissionFlagsBits
} from 'discord.js';
import type { Feature } from '../../bot/types.ts';
import type { Db } from '../../db/index.ts';
import type { Logger } from '../../log.ts';
import { createUwuLocks } from './locks.ts';
import { createReposter, downloadFile, type Download } from './repost.ts';

/** What the bot needs in a channel to replace a message there. */
const NEEDED = [
	[PermissionFlagsBits.ManageMessages, 'Manage Messages'],
	[PermissionFlagsBits.ManageWebhooks, 'Manage Webhooks']
] as const;

export function uwuifyFeature(options: { db: Db; log: Logger; download?: Download }): Feature {
	const { db, log, download = downloadFile } = options;
	const locks = createUwuLocks(db);

	return {
		key: 'uwuify',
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
					const { guildId } = interaction;
					const user = interaction.options.getUser('member', true);
					const member = interaction.options.getMember('member');
					if (user.bot) return reply('Choose a person, not a bot.');
					if (!guildId || !member) return reply('Choose a member of this server.');
					const lock = !locks.has(guildId, user.id);
					const missing = NEEDED.filter(([bit]) => !interaction.appPermissions?.has(bit));
					// Unlocking stays possible after the bot lost its permissions.
					if (lock && missing.length) {
						const names = missing.map(([, name]) => name).join(' and ');
						return reply(`I need ${names} in this channel first.`);
					}
					locks.set(guildId, user.id, lock);
					const name = 'displayName' in member ? member.displayName : (member.nick ?? user.username);
					return reply(`UwU lock ${lock ? 'enabled' : 'disabled'} for ${name} across this server.`);
				}
			}
		],
		components: [],
		events: { messageCreate: createReposter({ locks, log, download }) }
	};
}
