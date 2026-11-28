/** The roster ladder: tryout on accept, then `/promote` to team and to manager. */
import {
	ApplicationCommandOptionType,
	MessageFlags,
	type APIInteractionGuildMember,
	type GuildMember
} from 'discord.js';
import { SCRIM_GAME } from '../../../scrims.ts';
import type { GuildCommand } from '../../bot/types.ts';
import type { Db } from '../../db/index.ts';
import { getGame, type Game } from '../../forms/games.ts';
import { getApplication } from '../../profiles/store.ts';
import type { RionnagDiscord } from './discord.ts';
import type { Warn } from './warn.ts';

/** The role IDs of whoever used a command or button. */
export function memberRoleIds(member: GuildMember | APIInteractionGuildMember | null): string[] {
	if (!member) return [];
	return Array.isArray(member.roles) ? member.roles : [...member.roles.cache.keys()];
}

const queues = new Map<string, Promise<unknown>>();

/** One role change at a time per member, so two changes cannot act on the same stale roles. */
function oneAtATime<T>(discordId: string, change: () => Promise<T>): Promise<T> {
	const result = (queues.get(discordId) ?? Promise.resolve()).then(change);
	const done = result.catch(() => {});
	queues.set(discordId, done);
	void done.then(() => {
		if (queues.get(discordId) === done) queues.delete(discordId);
	});
	return result;
}

const PENDING = `SELECT discord_id AS discordId, game FROM applications
	WHERE id = ? AND status = 'accepted' AND role_pending = 1`;

const settle = (db: Db, discordId: string, game: string) =>
	db
		.prepare('UPDATE applications SET role_pending = 0 WHERE discord_id = ? AND game = ?')
		.run(discordId, game);

/** Gives a newly accepted member the tryout role, once. Throws if Discord refuses. */
export async function grantTryoutRole(
	db: Db,
	discord: RionnagDiscord,
	applicationId: number
): Promise<void> {
	type Pending = { discordId: string; game: string };
	const found = db.prepare(PENDING).get(applicationId) as Pending | undefined;
	if (!found) return;
	await oneAtATime(found.discordId, async () => {
		const row = db.prepare(PENDING).get(applicationId) as Pending | undefined;
		const game = row && getGame(row.game);
		if (!row || !game) return;
		const held = await discord.memberRoles(row.discordId);
		const { tryoutRole, teamRole, managerRole } = game.discord;
		if (held && ![tryoutRole, teamRole, managerRole].some((role) => held.includes(role))) {
			await discord.addRole(row.discordId, tryoutRole, `${game.name} application accepted`);
		}
		settle(db, row.discordId, row.game);
	});
}

export async function grantPendingRoles(db: Db, discord: RionnagDiscord, warn: Warn): Promise<void> {
	const ids = db
		.prepare("SELECT id FROM applications WHERE status = 'accepted' AND role_pending = 1")
		.pluck()
		.all() as number[];
	for (const id of ids) {
		try {
			await grantTryoutRole(db, discord, id);
		} catch (error) {
			warn(`role:${id}`, 'Could not give the tryout role; it will be retried', error);
		}
	}
}

export type Promotion =
	| 'team'
	| 'manager'
	| 'already_manager'
	| 'no_role'
	| 'not_accepted'
	| 'not_member';

export function promote(
	db: Db,
	discord: RionnagDiscord,
	game: Game,
	targetId: string
): Promise<Promotion> {
	return oneAtATime(targetId, async (): Promise<Promotion> => {
		if (getApplication(db, targetId, game.key)?.status !== 'accepted') return 'not_accepted';
		const held = await discord.memberRoles(targetId);
		if (!held) return 'not_member';
		const { tryoutRole, teamRole, managerRole } = game.discord;
		const reason = `${game.name} promotion`;
		if (held.includes(managerRole)) return 'already_manager';
		let result: Promotion;
		if (held.includes(teamRole)) {
			// Managers keep the team role.
			await discord.addRole(targetId, managerRole, reason);
			result = 'manager';
		} else if (held.includes(tryoutRole)) {
			// Add before removing, so a failure never leaves them without a role.
			await discord.addRole(targetId, teamRole, reason);
			await discord.removeRole(targetId, tryoutRole, reason);
			result = 'team';
		} else return 'no_role';
		settle(db, targetId, game.key);
		return result;
	});
}

export function promoteCommand(deps: {
	db: Db;
	discord: RionnagDiscord;
	warn: Warn;
	changed(): void;
}): GuildCommand {
	const { db, discord, warn, changed } = deps;
	return {
		definition: {
			name: 'promote',
			description: 'Game manager: promote a tryout to team, or team to manager',
			options: [
				{
					type: ApplicationCommandOptionType.User,
					name: 'member',
					description: 'Who to promote',
					required: true
				}
			]
		},
		async execute(interaction) {
			const reply = (content: string) =>
				interaction.reply({ content, flags: MessageFlags.Ephemeral });
			const game = getGame(SCRIM_GAME)!;
			const allowed =
				interaction.user.id === interaction.guild?.ownerId ||
				memberRoleIds(interaction.member).includes(game.discord.managerRole);
			if (!allowed) {
				return reply(`Only ${game.name} managers and the server owner can promote members.`);
			}
			const target = interaction.options.getUser('member', true);
			if (target.bot) return reply('Choose a person, not a bot.');
			await interaction.deferReply({ flags: MessageFlags.Ephemeral });
			const who = `<@${target.id}>`;
			let content: string;
			try {
				content = {
					team: `Promoted ${who} to the team.`,
					manager: `${who} is now a manager.`,
					already_manager: `${who} is already a manager.`,
					no_role: `${who} has no tryout or team role to promote.`,
					not_accepted: `${who} needs an accepted application first.`,
					not_member: `${who} is not in this server.`
				}[await promote(db, discord, game, target.id)];
				changed();
			} catch (error) {
				warn(`promote:${target.id}`, 'A promotion failed', error);
				content =
					'I could not change their roles. Check that I have Manage Roles and that my role is ' +
					'above the team roles, then try again.';
			}
			await interaction.editReply({ content, allowedMentions: { parse: [] } });
		}
	};
}
