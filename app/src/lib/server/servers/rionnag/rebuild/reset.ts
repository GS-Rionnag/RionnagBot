/**
 * Step 34, the final pass (G8 only): everyone except the server owner and bot accounts loses every
 * role Discord lets the bot remove, and the obsolete roles are deleted. Optionally, with the owner's
 * approval, site applications of everyone but the owner are reset too, so nobody but the owner is
 * on the team afterwards.
 */
import { Routes } from 'discord.js';
import type { Db } from '../../../db/index.ts';
import type { Logger } from '../../../log.ts';
import { cancelBooking } from '../scrims/booking.ts';
import { REASON } from './apply.ts';
import { botTopPosition, type Rest, type Snapshot } from './snapshot.ts';

const PROTECTED_ROLE = '1555657055287648326';

export interface MemberReset {
	id: string;
	/** Roles taken away. */
	remove: string[];
	/** Roles left on them: the protected role and roles managed by Discord or an integration. */
	keep: string[];
}

export interface RoleResetPlan {
	members: MemberReset[];
	deleteRoles: string[];
	skipped: { owner: number; bots: number; nothingToRemove: number };
	errors: string[];
}

export function planRoleReset(snapshot: Snapshot, finalDeleteRoles: string[]): RoleResetPlan {
	if (!snapshot.members) throw new Error('The role reset needs the member list');
	const roles = new Map(snapshot.roles.map((role) => [role.id, role]));
	const top = botTopPosition(snapshot);
	const errors: string[] = [];
	const skipped = { owner: 0, bots: 0, nothingToRemove: 0 };
	const members: MemberReset[] = [];
	for (const member of snapshot.members) {
		if (member.id === snapshot.guild.ownerId) {
			skipped.owner++;
			continue;
		}
		if (member.id === snapshot.botId || member.bot) {
			skipped.bots++;
			continue;
		}
		const preserved = (id: string) => id === PROTECTED_ROLE || roles.get(id)?.managed;
		const keep = member.roles.filter(preserved);
		const remove = member.roles.filter((id) => id !== snapshot.guild.id && !preserved(id));
		if (!remove.length) {
			skipped.nothingToRemove++;
			continue;
		}
		const tooHigh = remove.filter((id) => (roles.get(id)?.position ?? 0) >= top);
		for (const id of tooHigh) {
			errors.push(
				`Role "${roles.get(id)?.name}" (${id}) is not below the bot's highest role, so it cannot be ` +
					'removed. Move the bot role above it first.'
			);
		}
		members.push({ id: member.id, remove, keep });
	}
	const deleteRoles: string[] = [];
	for (const id of finalDeleteRoles) {
		const role = roles.get(id);
		if (!role) continue; // already gone
		const users = snapshot.channels.filter((c) => c.overwrites.some((o) => o.type === 0 && o.id === id));
		if (users.length) {
			errors.push(
				`Role "${role.name}" (${id}) is still used by the permissions of ${users.length} channels ` +
					`(${users.map((c) => c.name).join(', ')}); run the layout first.`
			);
		} else if (id === PROTECTED_ROLE || role.managed || role.position >= top) {
			errors.push(`Role "${role.name}" (${id}) cannot be deleted by the bot.`);
		} else if (snapshot.members.some((member) =>
			(member.id === snapshot.guild.ownerId || member.id === snapshot.botId || member.bot) &&
			member.roles.includes(id)
		)) {
			errors.push(`Role "${role.name}" (${id}) belongs to the owner or a bot and cannot be deleted in this reset.`);
		} else deleteRoles.push(id);
	}
	return { members, deleteRoles, skipped, errors: [...new Set(errors)] };
}

export function formatRoleReset(plan: RoleResetPlan, snapshot: Snapshot): string {
	const name = (id: string) => snapshot.roles.find((r) => r.id === id)?.name ?? id;
	const counts = new Map<string, number>();
	for (const member of plan.members) {
		for (const id of member.remove) counts.set(id, (counts.get(id) ?? 0) + 1);
	}
	const lines = [
		`Members whose roles are removed: ${plan.members.length}`,
		`Left alone: the server owner (${plan.skipped.owner}), bot accounts (${plan.skipped.bots}), ` +
			`members with no removable role (${plan.skipped.nothingToRemove}).`,
		'Roles taken away (how many members lose each):',
		...[...counts].map(([id, count]) => `  ${name(id)} (${id}): ${count}`),
		'The protected Rionnag role and managed roles (for example Server Booster) stay.',
		plan.deleteRoles.length
			? `Roles deleted afterwards: ${plan.deleteRoles.map((id) => `"${name(id)}" (${id})`).join(', ')}`
			: 'No roles are deleted.'
	];
	return `${lines.join('\n')}\n`;
}

export async function applyRoleReset(
	rest: Rest,
	guildId: string,
	plan: RoleResetPlan,
	options: { log: Logger; record(member: MemberReset): void }
): Promise<void> {
	const { log } = options;
	for (const [index, member] of plan.members.entries()) {
		// Saved first, so the removed roles are known even if the call fails half-way.
		options.record(member);
		log.info(`(${index + 1}/${plan.members.length}) Removing ${member.remove.length} roles from a member`);
		for (const id of member.remove) {
			await rest.delete(Routes.guildMemberRole(guildId, member.id, id), { reason: REASON });
		}
	}
	for (const id of plan.deleteRoles) {
		log.info(`Deleting role ${id}`);
		await rest.delete(Routes.guildRole(guildId, id), { reason: REASON });
	}
}

export interface SiteReset {
	applications: number;
	votes: number;
	/** Upcoming confirmed scrims cancelled because their players are no longer on the team. */
	cancelledScrims: number;
}

const OTHERS_APPLICATIONS = 'SELECT COUNT(*) FROM applications WHERE discord_id <> ?';
const OTHERS_VOTES = 'SELECT COUNT(*) FROM host_votes WHERE discord_id <> ?';
const OTHERS_SESSIONS = `SELECT DISTINCT s.id FROM scrim_sessions s
	JOIN session_players p ON p.session_id = s.id
	WHERE s.status = 'confirmed' AND s.ends_at > ? AND p.status = 'playing' AND p.discord_id <> ?`;

/** What the site reset would change. Reads only. */
export function planSiteReset(db: Db, ownerId: string, now = Math.floor(Date.now() / 1000)): SiteReset {
	return {
		applications: db.prepare(OTHERS_APPLICATIONS).pluck().get(ownerId) as number,
		votes: db.prepare(OTHERS_VOTES).pluck().get(ownerId) as number,
		cancelledScrims: db.prepare(OTHERS_SESSIONS).all(now, ownerId).length
	};
}

/**
 * Everyone but the owner goes back to "not sent": their applications (and so their review posts,
 * through the discord_trash trigger) and scrim joins are deleted, and upcoming confirmed scrims
 * with other players are cancelled. Logins, profiles and weekly times stay, so sending again is
 * one step.
 */
export function applySiteReset(db: Db, ownerId: string, now = Math.floor(Date.now() / 1000)): SiteReset {
	return db
		.transaction((): SiteReset => {
			const sessions = db.prepare(OTHERS_SESSIONS).pluck().all(now, ownerId) as number[];
			for (const id of sessions) cancelBooking(db, id, now);
			return {
				applications: db.prepare('DELETE FROM applications WHERE discord_id <> ?').run(ownerId).changes,
				votes: db.prepare('DELETE FROM host_votes WHERE discord_id <> ?').run(ownerId).changes,
				cancelledScrims: sessions.length
			};
		})
		.immediate();
}
