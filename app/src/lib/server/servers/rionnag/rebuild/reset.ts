/**
 * The final pass (G8 only): remove reviewed roles from human members. The owner keeps the
 * protected Rionnag role, and Discord-managed roles and bot accounts are left alone.
 */
import { Routes } from 'discord.js';
import type { Logger } from '../../../log.ts';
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
	skipped: { bots: number; nothingToRemove: number };
	errors: string[];
}

export function planRoleReset(snapshot: Snapshot, finalDeleteRoles: string[]): RoleResetPlan {
	if (!snapshot.members) throw new Error('The role reset needs the member list');
	const roles = new Map(snapshot.roles.map((role) => [role.id, role]));
	const top = botTopPosition(snapshot);
	const errors: string[] = [];
	const skipped = { bots: 0, nothingToRemove: 0 };
	const members: MemberReset[] = [];
	for (const member of snapshot.members) {
		if (member.id === snapshot.botId || member.bot) {
			skipped.bots++;
			continue;
		}
		const preserved = (id: string) =>
			roles.get(id)?.managed || (id === PROTECTED_ROLE && member.id === snapshot.guild.ownerId);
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
		members.push({ id: member.id, remove: remove.sort(), keep: keep.sort() });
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
			(member.id === snapshot.botId || member.bot) &&
			member.roles.includes(id)
		)) {
			errors.push(`Role "${role.name}" (${id}) belongs to a bot and cannot be deleted in this reset.`);
		} else deleteRoles.push(id);
	}
	members.sort((a, b) => a.id.localeCompare(b.id));
	return { members, deleteRoles, skipped, errors: [...new Set(errors)].sort() };
}

export function formatRoleReset(plan: RoleResetPlan, snapshot: Snapshot): string {
	const name = (id: string) => snapshot.roles.find((r) => r.id === id)?.name ?? id;
	const counts = new Map<string, number>();
	for (const member of plan.members) {
		for (const id of member.remove) counts.set(id, (counts.get(id) ?? 0) + 1);
	}
	const lines = [
		`Members whose roles are removed: ${plan.members.length}`,
		`Left alone: bot accounts (${plan.skipped.bots}), ` +
			`members with no removable role (${plan.skipped.nothingToRemove}).`,
		'Roles taken away (how many members lose each):',
		...[...counts].map(([id, count]) => `  ${name(id)} (${id}): ${count}`),
		'The owner keeps the protected Rionnag role. Everyone keeps managed roles (for example Server Booster).',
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
