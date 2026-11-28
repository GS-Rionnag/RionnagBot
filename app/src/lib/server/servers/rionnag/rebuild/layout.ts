/**
 * Step 32: the layout file and the proposal built from it. The file names the categories, channels
 * and roles to keep; every existing channel it does not name goes to the hidden Archive, so each
 * channel ends up in exactly one place and none is deleted.
 */
import { PermissionFlagsBits } from 'discord.js';
import { readFileSync } from 'node:fs';
import { plainName } from './names.ts';
import { ChannelKind, type Overwrite, type Snapshot } from './snapshot.ts';

export type Access = 'public' | 'readonly' | 'game' | 'roster' | 'staff' | 'hidden';
export const ACCESS: readonly Access[] = ['public', 'readonly', 'game', 'roster', 'staff', 'hidden'];
export type PermissionName = keyof typeof PermissionFlagsBits;

const CHANNEL_TYPES = {
	text: ChannelKind.text,
	voice: ChannelKind.voice,
	announcement: ChannelKind.announcement,
	forum: ChannelKind.forum
} as const;
export type ChannelTypeName = keyof typeof CHANNEL_TYPES;

export interface RoleSpec {
	key: string;
	id?: string;
	name: string;
	/** "#rrggbb"; omitted keeps the current colour. */
	color?: string;
	hoist?: boolean;
	mentionable?: boolean;
	grant?: PermissionName[];
	revoke?: PermissionName[];
}

export interface ChannelSpec {
	key: string;
	from?: string;
	name: string;
	type: ChannelTypeName;
	topic?: string;
	/** Defaults to the category's access. */
	access?: Access;
}

export interface CategorySpec {
	key: string;
	from?: string;
	name: string;
	access: Access;
	channels: ChannelSpec[];
}

export interface LayoutSpec {
	server?: { name: string };
	everyone?: { grant?: PermissionName[]; revoke?: PermissionName[] };
	/** Top to bottom. Must include the keys manager, team and tryout. */
	roles: RoleSpec[];
	categories: CategorySpec[];
	/** Hidden staff-only category for every channel the layout does not place. */
	archive: { from?: string; name: string; rename?: Record<string, string> };
	/** Role IDs deleted by the final pass (G8), once no overwrite uses them. */
	finalDeleteRoles: string[];
}

export class LayoutError extends Error {
	override name = 'LayoutError';
}

const SNOWFLAKE = /^\d{17,20}$/;
const KEY = /^[a-z][a-z0-9-]*$/;

export function parseLayout(raw: unknown): LayoutSpec {
	const spec = raw as LayoutSpec;
	const problems: string[] = [];
	const check = (ok: unknown, problem: string) => {
		if (!ok) problems.push(problem);
	};
	const perms = (list: unknown, where: string) => {
		if (list === undefined) return;
		check(Array.isArray(list), `${where} must be a list`);
		for (const name of Array.isArray(list) ? list : []) {
			check(name in PermissionFlagsBits, `${where}: unknown permission ${name}`);
		}
	};
	check(Array.isArray(spec?.roles), 'roles must be a list');
	check(Array.isArray(spec?.categories), 'categories must be a list');
	check(typeof spec?.archive?.name === 'string', 'archive.name is required');
	check(Array.isArray(spec?.finalDeleteRoles), 'finalDeleteRoles must be a list');
	if (problems.length) throw new LayoutError(problems.join('\n'));

	const keys = new Set<string>();
	const ids = new Set<string>();
	const unique = (kind: string, key: string) => {
		check(KEY.test(key ?? ''), `${kind} key "${key}" must be lower-case words joined by -`);
		check(!keys.has(`${kind}:${key}`), `${kind} key "${key}" is used twice`);
		keys.add(`${kind}:${key}`);
	};
	const id = (value: string | undefined, where: string) => {
		if (value === undefined) return;
		check(SNOWFLAKE.test(value), `${where}: "${value}" is not a Discord ID`);
		check(!ids.has(value), `${where}: ID ${value} is used twice`);
		ids.add(value);
	};
	perms(spec.everyone?.grant, 'everyone.grant');
	perms(spec.everyone?.revoke, 'everyone.revoke');
	for (const role of spec.roles) {
		unique('role', role.key);
		id(role.id, `role ${role.key}`);
		check(typeof role.name === 'string' && role.name.trim(), `role ${role.key} needs a name`);
		check(role.color === undefined || /^#[0-9a-f]{6}$/i.test(role.color), `role ${role.key}: colour must be #rrggbb`);
		perms(role.grant, `role ${role.key} grant`);
		perms(role.revoke, `role ${role.key} revoke`);
	}
	for (const needed of ['manager', 'team', 'tryout']) {
		check(spec.roles.some((role) => role.key === needed), `roles must include "${needed}"`);
	}
	for (const category of spec.categories) {
		unique('category', category.key);
		id(category.from, `category ${category.key}`);
		check(ACCESS.includes(category.access), `category ${category.key}: unknown access ${category.access}`);
		check(Array.isArray(category.channels), `category ${category.key}: channels must be a list`);
		for (const channel of category.channels ?? []) {
			unique('channel', channel.key);
			id(channel.from, `channel ${channel.key}`);
			check(channel.type in CHANNEL_TYPES, `channel ${channel.key}: unknown type ${channel.type}`);
			check(channel.access === undefined || ACCESS.includes(channel.access), `channel ${channel.key}: unknown access ${channel.access}`);
			check(typeof channel.name === 'string' && channel.name.trim(), `channel ${channel.key} needs a name`);
		}
	}
	id(spec.archive.from, 'archive');
	for (const roleId of spec.finalDeleteRoles) {
		check(SNOWFLAKE.test(roleId), `finalDeleteRoles: "${roleId}" is not a Discord ID`);
		check(!spec.roles.some((role) => role.id === roleId), `finalDeleteRoles: ${roleId} is also a kept role`);
	}
	for (const [channelId, name] of Object.entries(spec.archive.rename ?? {})) {
		check(SNOWFLAKE.test(channelId), `archive.rename: "${channelId}" is not a Discord ID`);
		check(!ids.has(channelId), `archive.rename: ${channelId} is also placed in a category`);
		check(typeof name === 'string' && name.trim(), `archive.rename: ${channelId} needs a name`);
	}
	if (problems.length) throw new LayoutError(problems.join('\n'));
	return spec;
}

export function loadLayout(path: string): LayoutSpec {
	let raw: unknown;
	try {
		raw = JSON.parse(readFileSync(path, 'utf8'));
	} catch (error) {
		throw new LayoutError(`Cannot read the layout file ${path}: ${(error as Error).message}`);
	}
	return parseLayout(raw);
}

/** A real ID, or `new:<kind>:<key>` for something the run will create. */
export type Ref = string;
export const isNew = (ref: Ref) => ref.startsWith('new:');

export interface TargetRole {
	ref: Ref;
	key: string;
	name: string;
	color: number;
	hoist: boolean;
	mentionable: boolean;
	permissions: string;
}

export interface TargetChannel {
	ref: Ref;
	key: string;
	name: string;
	type: number;
	access: Access;
	topic: string | null;
	overwrites: Overwrite[];
}

export interface TargetCategory extends TargetChannel {
	channels: TargetChannel[];
}

export interface Target {
	serverName: string;
	everyonePermissions: string;
	/** Top to bottom. */
	roles: TargetRole[];
	/** In order; the Archive is last. */
	categories: TargetCategory[];
	/** Old categories left empty by the move. */
	deleteCategories: string[];
	/** Channels of kinds the tool does not manage (left exactly as they are). */
	untouched: string[];
}

const P = PermissionFlagsBits;
const or = (...bits: bigint[]) => String(bits.reduce((a, b) => a | b, 0n));
const NO_POSTING = [P.SendMessages, P.SendMessagesInThreads, P.CreatePublicThreads, P.CreatePrivateThreads];
const POSTING = [P.SendMessages, P.SendMessagesInThreads, P.CreatePublicThreads, P.AddReactions];
const BOT_ACCESS = [P.ViewChannel, P.SendMessages, P.ReadMessageHistory, P.EmbedLinks, P.Connect];

export interface AccessRoles {
	everyone: string;
	botId: string;
	manager: Ref;
	team: Ref;
	tryout: Ref;
}

/** The complete set of overwrites for a channel with this access. Old overwrites are replaced. */
export function overwritesFor(access: Access, r: AccessRoles): Overwrite[] {
	const role = (id: string, allow: bigint[], deny: bigint[] = []): Overwrite => ({
		id,
		type: 0,
		allow: or(...allow),
		deny: or(...deny)
	});
	const bot: Overwrite = { id: r.botId, type: 1, allow: or(...BOT_ACCESS), deny: '0' };
	const roster = [r.tryout, r.team, r.manager];
	const list: Overwrite[] = {
		public: [],
		readonly: [role(r.everyone, [], NO_POSTING), role(r.manager, [P.SendMessages, P.SendMessagesInThreads])],
		game: [
			role(r.everyone, [], [...NO_POSTING, P.AddReactions]),
			...roster.map((id) => role(id, POSTING))
		],
		roster: [role(r.everyone, [], [P.ViewChannel]), ...roster.map((id) => role(id, [P.ViewChannel]))],
		staff: [role(r.everyone, [], [P.ViewChannel]), role(r.manager, [P.ViewChannel]), bot],
		hidden: [role(r.everyone, [], [P.ViewChannel]), bot]
	}[access];
	return sortOverwrites(list);
}

export const sortOverwrites = (list: Overwrite[]) =>
	[...list].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : a.type - b.type));

const applyGrants = (bits: string, grant: PermissionName[] = [], revoke: PermissionName[] = []) => {
	let value = BigInt(bits);
	for (const name of grant) value |= P[name];
	for (const name of revoke) value &= ~P[name];
	return String(value);
};

/** Types the tool places; anything else (for example a server guide) is left alone. */
const MANAGED_TYPES: number[] = [
	ChannelKind.text,
	ChannelKind.voice,
	ChannelKind.announcement,
	ChannelKind.stage,
	ChannelKind.forum,
	ChannelKind.media
];

export function proposeLayout(
	spec: LayoutSpec,
	snapshot: Snapshot,
	created: Record<string, string> = {}
): Target {
	const live = new Map(snapshot.channels.map((channel) => [channel.id, channel]));
	const liveRoles = new Map(snapshot.roles.map((role) => [role.id, role]));
	const missing: string[] = [];
	const resolve = (kind: string, key: string, from: string | undefined, exists: (id: string) => boolean): Ref => {
		if (from) {
			if (!exists(from)) missing.push(`${kind} ${key}: ${from} does not exist on the server`);
			return from;
		}
		const made = created[`${kind}:${key}`];
		return made && exists(made) ? made : `new:${kind}:${key}`;
	};
	const channelExists = (id: string) => live.has(id);

	const roles: TargetRole[] = spec.roles.map((role) => {
		const ref = resolve('role', role.key, role.id, (id) => liveRoles.has(id));
		const current = liveRoles.get(ref);
		return {
			ref,
			key: role.key,
			name: role.name,
			color: role.color ? parseInt(role.color.slice(1), 16) : (current?.color ?? 0),
			hoist: role.hoist ?? current?.hoist ?? false,
			mentionable: role.mentionable ?? current?.mentionable ?? false,
			permissions: applyGrants(current?.permissions ?? '0', role.grant, role.revoke)
		};
	});
	const refOf = (key: string) => roles.find((role) => role.key === key)!.ref;
	const accessRoles: AccessRoles = {
		everyone: snapshot.guild.id,
		botId: snapshot.botId,
		manager: refOf('manager'),
		team: refOf('team'),
		tryout: refOf('tryout')
	};

	const placed = new Set<string>();
	const channel = (spec: ChannelSpec, access: Access): TargetChannel => {
		const ref = resolve('channel', spec.key, spec.from, channelExists);
		placed.add(ref);
		const type = CHANNEL_TYPES[spec.type];
		const current = live.get(ref);
		if (current && current.type !== type) {
			missing.push(`channel ${spec.key}: ${ref} is not a ${spec.type} channel`);
		}
		return {
			ref,
			key: spec.key,
			name: spec.name,
			type,
			access,
			topic: spec.topic ?? current?.topic ?? null,
			overwrites: overwritesFor(access, accessRoles)
		};
	};
	const categories: TargetCategory[] = spec.categories.map((category) => {
		const ref = resolve('category', category.key, category.from, channelExists);
		placed.add(ref);
		return {
			ref,
			key: category.key,
			name: category.name,
			type: ChannelKind.category,
			access: category.access,
			topic: null,
			overwrites: overwritesFor(category.access, accessRoles),
			channels: category.channels.map((c) => channel(c, c.access ?? category.access))
		};
	});

	const archiveRef = resolve('category', 'archive', spec.archive.from, channelExists);
	placed.add(archiveRef);
	const leftovers = snapshot.channels
		.filter((c) => MANAGED_TYPES.includes(c.type) && !placed.has(c.id))
		.sort((a, b) => {
			// Keep the old reading order: by old category position, then channel position.
			const parent = (id: string | null) => (id ? (live.get(id)?.position ?? 0) : -1);
			return parent(a.parentId) - parent(b.parentId) || a.position - b.position || (a.id < b.id ? -1 : 1);
		});
	const isVoiceType = (type: number) => type === ChannelKind.voice || type === ChannelKind.stage;
	const archived: TargetChannel[] = leftovers.map((c) => ({
		ref: c.id,
		key: `archived-${c.id}`,
		name: spec.archive.rename?.[c.id] ?? plainName(c.name, isVoiceType(c.type) ? 'voice' : 'text'),
		type: c.type,
		access: 'hidden',
		topic: c.topic,
		overwrites: overwritesFor('hidden', accessRoles)
	}));
	categories.push({
		ref: archiveRef,
		key: 'archive',
		name: spec.archive.name,
		type: ChannelKind.category,
		access: 'hidden',
		topic: null,
		overwrites: overwritesFor('hidden', accessRoles),
		channels: archived
	});

	if (missing.length) throw new LayoutError(missing.join('\n'));
	const everyone = liveRoles.get(snapshot.guild.id);
	const untouched = snapshot.channels.filter(
		(c) => c.type !== ChannelKind.category && !MANAGED_TYPES.includes(c.type)
	);
	return {
		serverName: spec.server?.name ?? snapshot.guild.name,
		everyonePermissions: applyGrants(everyone?.permissions ?? '0', spec.everyone?.grant, spec.everyone?.revoke),
		roles,
		categories,
		// Only categories left truly empty: a channel the tool leaves alone keeps its category.
		deleteCategories: snapshot.channels
			.filter(
				(c) =>
					c.type === ChannelKind.category &&
					!placed.has(c.id) &&
					!untouched.some((u) => u.parentId === c.id)
			)
			.map((c) => c.id),
		untouched: untouched.map((c) => c.id)
	};
}
