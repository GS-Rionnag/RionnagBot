/**
 * What `/setup` needs before it changes anything: both the person and the bot must be able to do
 * it, so setup never does something the person could not do themselves.
 */
import { PermissionFlagsBits, PermissionsBitField } from 'discord.js';
import type { ChannelState, GuildState, MemberState, RoleState } from './discord.ts';

/** A discord.js GuildMember fits this shape too. */
export interface SetupActor {
	id: string;
	guild: { ownerId: string };
	permissions: { has(bit: bigint): boolean };
	roles: { highest: { id: string; position: number } };
}

/** A team channel that already exists, and what the bot needs in it. */
export interface ChannelNeed {
	name: string;
	needs: bigint[];
	bot: { has(bit: bigint): boolean };
}

const NAMES = new Map<bigint, string>([
	[PermissionFlagsBits.ManageRoles, 'Manage Roles'],
	[PermissionFlagsBits.ManageChannels, 'Manage Channels'],
	[PermissionFlagsBits.ManageWebhooks, 'Manage Webhooks'],
	[PermissionFlagsBits.ManageThreads, 'Manage Threads'],
	[PermissionFlagsBits.CreateInstantInvite, 'Create Invite'],
	[PermissionFlagsBits.ViewChannel, 'View Channels'],
	[PermissionFlagsBits.SendMessages, 'Send Messages'],
	[PermissionFlagsBits.SendMessagesInThreads, 'Send Messages in Threads'],
	[PermissionFlagsBits.ReadMessageHistory, 'Read Message History'],
	[PermissionFlagsBits.EmbedLinks, 'Embed Links'],
	[PermissionFlagsBits.AttachFiles, 'Attach Files'],
	[PermissionFlagsBits.AddReactions, 'Add Reactions']
]);

/** The actions setup performs, asked of the person and the bot alike. */
const MANAGING = [
	PermissionFlagsBits.ManageRoles,
	PermissionFlagsBits.ManageChannels,
	PermissionFlagsBits.ManageWebhooks,
	PermissionFlagsBits.ManageThreads,
	PermissionFlagsBits.CreateInstantInvite
];

/** What only the bot needs, to post the team log and relay conversations. */
const POSTING = [
	PermissionFlagsBits.ViewChannel,
	PermissionFlagsBits.SendMessages,
	PermissionFlagsBits.SendMessagesInThreads,
	PermissionFlagsBits.ReadMessageHistory,
	PermissionFlagsBits.EmbedLinks,
	PermissionFlagsBits.AttachFiles,
	PermissionFlagsBits.AddReactions
];

/** Discord's order: higher position first, and for equal positions the older role. */
const above = (a: { id: string; position: number }, b: { id: string; position: number }) =>
	a.position > b.position || (a.position === b.position && BigInt(a.id) < BigInt(b.id));

/** A member's server-wide permissions, as Discord works them out. */
export function guildPermissions(guildId: string, guild: GuildState, member: MemberState): bigint {
	if (member.id === guild.ownerId) return PermissionsBitField.All;
	const bits = guild.roles
		.filter((role) => role.id === guildId || member.roles.includes(role.id))
		.reduce((all, role) => all | role.permissions, 0n);
	return bits & PermissionFlagsBits.Administrator ? PermissionsBitField.All : bits;
}

/** Applies a channel's overwrites: @everyone, then the member's roles, then the member. */
export function channelPermissions(
	guildId: string,
	guild: GuildState,
	member: MemberState,
	channel: ChannelState
): bigint {
	let bits = guildPermissions(guildId, guild, member);
	if (bits === PermissionsBitField.All) return bits;
	const apply = (ids: string[]) => {
		const found = channel.overwrites.filter((o) => ids.includes(o.id));
		bits &= ~found.reduce((all, o) => all | o.deny, 0n);
		bits |= found.reduce((all, o) => all | o.allow, 0n);
	};
	apply([guildId]);
	apply(member.roles);
	apply([member.id]);
	return bits;
}

export function actor(guildId: string, guild: GuildState, member: MemberState): SetupActor {
	const everyone = { id: guildId, name: '@everyone', position: 0, permissions: 0n };
	const highest = guild.roles
		.filter((role) => member.roles.includes(role.id))
		.reduce<RoleState>((top, role) => (above(role, top) ? role : top), everyone);
	return {
		id: member.id,
		guild: { ownerId: guild.ownerId },
		permissions: new PermissionsBitField(guildPermissions(guildId, guild, member)),
		roles: { highest }
	};
}

/**
 * Everything that is missing, in words for the person who ran setup. Empty means go ahead.
 * `teamRoles` are the team's roles that already exist. The server owner and administrators pass
 * the person's checks; the bot is held to the role order even as an administrator.
 */
export function checkSetup(
	user: SetupActor,
	bot: SetupActor,
	channelPerms: ChannelNeed[] = [],
	teamRoles: RoleState[] = []
): string[] {
	const missing: string[] = [];
	const trusted =
		user.id === user.guild.ownerId || user.permissions.has(PermissionFlagsBits.Administrator);

	/** The new roles go just above @everyone, so any role of one's own is above them. */
	const tooLow = (who: SetupActor) => teamRoles.filter((role) => !above(who.roles.highest, role));
	const rolesText = (roles: RoleState[]) => roles.map((role) => `@${role.name}`).join(', ');

	if (!trusted) {
		for (const bit of MANAGING) {
			if (!user.permissions.has(bit)) missing.push(`You need the ${NAMES.get(bit)} permission.`);
		}
		const higher = tooLow(user);
		if (higher.length) {
			missing.push(`Your highest role must be above ${rolesText(higher)}.`);
		} else if (user.roles.highest.position === 0) {
			missing.push('Your highest role must be above the new team roles, so you need a role.');
		}
	}
	for (const bit of [...MANAGING, ...POSTING]) {
		if (!bot.permissions.has(bit)) missing.push(`I need the ${NAMES.get(bit)} permission.`);
	}
	const higher = tooLow(bot);
	if (higher.length) {
		missing.push(`Move my role above ${rolesText(higher)} in Server Settings → Roles.`);
	} else if (bot.roles.highest.position === 0) {
		missing.push('My highest role must be above the new team roles. Give me a role of my own.');
	}
	for (const { name, needs, bot: held } of channelPerms) {
		for (const bit of needs) {
			if (!held.has(bit)) missing.push(`I need ${NAMES.get(bit)} in #${name}.`);
		}
	}
	return missing;
}
