/**
 * A read-only picture of one guild taken over the REST API. REST only: the rebuild tool never
 * opens a gateway connection, so it cannot become a second bot connection.
 */
import { Routes, type REST } from 'discord.js';

export type Rest = Pick<REST, 'get' | 'post' | 'patch' | 'put' | 'delete'>;

/** Discord channel types the rebuild knows about. */
export const ChannelKind = {
	text: 0,
	voice: 2,
	category: 4,
	announcement: 5,
	stage: 13,
	forum: 15,
	media: 16
} as const;

/** type 0 = role, 1 = member. Permission bits are decimal strings, as Discord sends them. */
export interface Overwrite {
	id: string;
	type: 0 | 1;
	allow: string;
	deny: string;
}

export interface SnapRole {
	id: string;
	name: string;
	color: number;
	hoist: boolean;
	mentionable: boolean;
	permissions: string;
	position: number;
	managed: boolean;
}

export interface SnapChannel {
	id: string;
	name: string;
	type: number;
	parentId: string | null;
	position: number;
	topic: string | null;
	overwrites: Overwrite[];
}

export interface SnapMember {
	id: string;
	bot: boolean;
	roles: string[];
}

export interface Snapshot {
	guild: { id: string; name: string; ownerId: string };
	botId: string;
	/** Roles the bot itself holds. */
	botRoles: string[];
	roles: SnapRole[];
	channels: SnapChannel[];
	/** Only when asked for: listing members needs the Server Members intent. */
	members?: SnapMember[];
}

interface ApiRole extends Omit<SnapRole, 'managed'> {
	managed?: boolean;
}

interface ApiChannel {
	id: string;
	name: string;
	type: number;
	parent_id?: string | null;
	position?: number;
	topic?: string | null;
	permission_overwrites?: Overwrite[];
}

interface ApiMember {
	user: { id: string; bot?: boolean };
	roles: string[];
}

export function toSnapChannel(channel: ApiChannel): SnapChannel {
	return {
		id: channel.id,
		name: channel.name,
		type: channel.type,
		parentId: channel.parent_id ?? null,
		position: channel.position ?? 0,
		topic: channel.topic ?? null,
		overwrites: (channel.permission_overwrites ?? []).map(({ id, type, allow, deny }) => ({
			id,
			type,
			allow: String(allow),
			deny: String(deny)
		}))
	};
}

export function toSnapRole(role: ApiRole): SnapRole {
	return {
		id: role.id,
		name: role.name,
		color: role.color,
		hoist: role.hoist,
		mentionable: role.mentionable,
		permissions: String(role.permissions),
		position: role.position,
		managed: role.managed ?? false
	};
}

async function fetchMembers(rest: Rest, guildId: string): Promise<SnapMember[]> {
	const members: SnapMember[] = [];
	let after = '0';
	for (;;) {
		const page = (await rest.get(Routes.guildMembers(guildId), {
			query: new URLSearchParams({ limit: '1000', after })
		})) as ApiMember[];
		for (const member of page) {
			members.push({ id: member.user.id, bot: member.user.bot ?? false, roles: member.roles });
		}
		if (page.length < 1000) return members;
		after = page[page.length - 1].user.id;
	}
}

export async function fetchSnapshot(
	rest: Rest,
	guildId: string,
	options: { members: boolean }
): Promise<Snapshot> {
	const guild = (await rest.get(Routes.guild(guildId))) as {
		id: string;
		name: string;
		owner_id: string;
	};
	const me = (await rest.get(Routes.user('@me'))) as { id: string };
	const self = (await rest.get(Routes.guildMember(guildId, me.id))) as ApiMember;
	const roles = (await rest.get(Routes.guildRoles(guildId))) as ApiRole[];
	const channels = (await rest.get(Routes.guildChannels(guildId))) as ApiChannel[];
	return {
		guild: { id: guild.id, name: guild.name, ownerId: guild.owner_id },
		botId: me.id,
		botRoles: self.roles,
		roles: roles.map(toSnapRole),
		channels: channels.map(toSnapChannel),
		...(options.members ? { members: await fetchMembers(rest, guildId) } : {})
	};
}

/** Milliseconds since 1970 encoded in a Discord ID. */
export function snowflakeTime(id: string): number {
	return Number((BigInt(id) >> 22n) + 1420070400000n);
}

/** Highest role position the bot holds; it can only manage roles below this. */
export function botTopPosition(snapshot: Snapshot): number {
	return Math.max(
		0,
		...snapshot.roles
			.filter((role) => snapshot.botRoles.includes(role.id))
			.map((role) => role.position)
	);
}
