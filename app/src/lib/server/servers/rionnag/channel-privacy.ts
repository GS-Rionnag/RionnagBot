import { ChannelType, PermissionFlagsBits } from 'discord.js';
import layout from '../../../../../config/rionnag-layout.json' with { type: 'json' };

type Overwrite = { id: string; type: number; allow: string; deny: string };
export type PrivacyRole = { id: string; permissions: string };
export type PrivacyChannel = {
	id: string;
	guild_id?: string;
	type: number;
	parent_id?: string | null;
	permission_overwrites?: Overwrite[];
};

const has = (bits: string | undefined, permission: bigint = PermissionFlagsBits.ViewChannel) =>
	(BigInt(bits ?? 0) & permission) !== 0n;
const roleOverwrite = (overwrites: Overwrite[], roleId: string) =>
	overwrites.find(({ id, type }) => id === roleId && type === 0);

/** Check which ordinary roles and explicit member grants can expose a channel. */
export function audienceProblem(
	channel: PrivacyChannel, roles: PrivacyRole[], guildId: string, botId: string,
	managerRole?: string
): string | null {
	const overwrites = channel.permission_overwrites ?? [];
	const everyone = roles.find(({ id }) => id === guildId);
	if (!everyone) return 'the server roles cannot be read';
	const audience = roleOverwrite(overwrites, guildId);
	const baseLeaks = !has(audience?.deny) && roles.some(({ id, permissions }) =>
		id !== managerRole && has(permissions) && !has(roleOverwrite(overwrites, id)?.deny)
	);
	if (has(everyone.permissions, PermissionFlagsBits.Administrator) || has(audience?.allow) || baseLeaks) {
		return 'members outside the intended audience can see it';
	}
	const extraViewer = overwrites.some(({ id, type, allow }) =>
		has(allow) && !(type === 0 ? id === managerRole : type === 1 && id === botId)
	);
	return extraViewer ? 'a channel permission grants access outside the intended audience' : null;
}

const staff = layout.categories.find(({ key }) => key === 'staff')!;
const managerRole = layout.roles.find(({ key }) => key === 'manager')!.id;
const areas = [
	{
		name: staff.name,
		id: staff.from,
		children: staff.channels.flatMap(({ from }) => from ? [from] : []),
		managerRole
	},
	{ name: layout.archive.name, id: layout.archive.from, children: Object.keys(layout.archive.rename) }
];

export type ChannelPrivacyProblem = { channelId: string; message: string };

function managerCanView(channel: PrivacyChannel, roles: PrivacyRole[], guildId: string, roleId: string): boolean {
	const manager = roles.find(({ id }) => id === roleId);
	if (!manager) return false;
	const overwrites = channel.permission_overwrites ?? [];
	const grant = roleOverwrite(overwrites, roleId);
	if (has(manager.permissions, PermissionFlagsBits.Administrator) || has(grant?.allow)) return true;
	if (has(grant?.deny)) return false;
	const all = roleOverwrite(overwrites, guildId);
	const base = roles.find(({ id }) => id === guildId);
	return has(all?.allow) || (!has(all?.deny) && (has(manager.permissions) || has(base?.permissions)));
}

/** Read-only audit of the approved areas, including unsynced children and known moved channels. */
export function privateChannelProblems(
	channels: PrivacyChannel[], roles: PrivacyRole[], guildId: string, botId: string
): ChannelPrivacyProblem[] {
	const scoped = channels.filter(({ guild_id }) => guild_id === undefined || guild_id === guildId);
	const byId = new Map(scoped.map((channel) => [channel.id, channel]));
	const problems: ChannelPrivacyProblem[] = [];
	for (const area of areas) {
		const category = byId.get(area.id);
		if (category?.type !== ChannelType.GuildCategory) {
			problems.push({ channelId: area.id, message: `${area.name} category could not be found` });
		}
		const ids = new Set([
			area.id, ...area.children,
			...scoped.filter(({ parent_id }) => parent_id === area.id).map(({ id }) => id)
		]);
		for (const id of ids) {
			const channel = byId.get(id);
			if (!channel) continue;
			const problem = audienceProblem(channel, roles, guildId, botId, area.managerRole);
			if (problem) problems.push({ channelId: id, message: `${area.name} channel ${id}: ${problem}` });
			if (area.managerRole && !managerCanView(channel, roles, guildId, area.managerRole)) {
				problems.push({ channelId: id, message: `${area.name} channel ${id}: managers cannot view it` });
			}
		}
	}
	return problems;
}
