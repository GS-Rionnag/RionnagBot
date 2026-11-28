/**
 * Step 33: the exact list of changes that turns the live server into the target layout. Only
 * differences produce changes, so planning again after a run gives an empty list. There is no
 * change that deletes a channel; only categories left empty can be deleted.
 */
import { PermissionsBitField } from 'discord.js';
import { createHash } from 'node:crypto';
import { isNew, sortOverwrites, type Access, type Ref, type Target, type TargetChannel } from './layout.ts';
import { botTopPosition, ChannelKind, type Overwrite, type SnapChannel, type Snapshot } from './snapshot.ts';

export interface RoleFields {
	name: string;
	color: number;
	hoist: boolean;
	mentionable: boolean;
	permissions: string;
}

export interface ChannelFields {
	name: string;
	parent: Ref | null;
	topic: string | null;
	overwrites: Overwrite[];
}

export type Change =
	| { kind: 'rename-server'; from: string; to: string }
	| ({ kind: 'create-role'; ref: Ref } & RoleFields)
	| { kind: 'edit-role'; id: string; set: Partial<RoleFields> }
	| { kind: 'order-roles'; order: Ref[] }
	| ({ kind: 'create-channel'; ref: Ref; type: number; access: Access } & ChannelFields)
	| { kind: 'edit-channel'; id: string; access?: Access; set: Partial<ChannelFields> }
	| { kind: 'order-channels'; order: { id: Ref; position: number }[] }
	| { kind: 'delete-category'; id: string };

export interface Plan {
	changes: Change[];
	/** Problems that make the plan impossible to run; nothing should be applied. */
	errors: string[];
}

const TOPIC_TYPES: number[] = [ChannelKind.text, ChannelKind.announcement, ChannelKind.forum, ChannelKind.media];
export const isVoiceType = (type: number) => type === ChannelKind.voice || type === ChannelKind.stage;

const sameOverwrites = (a: Overwrite[], b: Overwrite[]) =>
	JSON.stringify(sortOverwrites(a).map(({ id, type, allow, deny }) => [id, type, allow, deny])) ===
	JSON.stringify(sortOverwrites(b).map(({ id, type, allow, deny }) => [id, type, allow, deny]));

const byPosition = (a: SnapChannel, b: SnapChannel) =>
	a.position - b.position || (BigInt(a.id) < BigInt(b.id) ? -1 : 1);

/** Children as Discord shows them: text-like first, then voice-like. */
const sortChildren = <T extends { type: number }>(list: T[]) =>
	[...list.filter((c) => !isVoiceType(c.type)), ...list.filter((c) => isVoiceType(c.type))];

export function planChanges(target: Target, snapshot: Snapshot): Plan {
	const changes: Change[] = [];
	const errors: string[] = [];
	const top = botTopPosition(snapshot);
	const roles = new Map(snapshot.roles.map((role) => [role.id, role]));
	const channels = new Map(snapshot.channels.map((channel) => [channel.id, channel]));

	if (target.serverName !== snapshot.guild.name) {
		changes.push({ kind: 'rename-server', from: snapshot.guild.name, to: target.serverName });
	}
	for (const role of target.roles) {
		const { ref } = role;
		const fields: RoleFields = {
			name: role.name,
			color: role.color,
			hoist: role.hoist,
			mentionable: role.mentionable,
			permissions: role.permissions
		};
		if (isNew(ref)) {
			changes.push({ kind: 'create-role', ref, ...fields });
			continue;
		}
		const live = roles.get(ref)!;
		const set: Partial<RoleFields> = {};
		for (const field of ['name', 'color', 'hoist', 'mentionable', 'permissions'] as const) {
			if (live[field] !== fields[field]) Object.assign(set, { [field]: fields[field] });
		}
		if (live.managed) errors.push(`Role "${live.name}" is managed by an integration and cannot be changed.`);
		else if (live.position >= top) {
			errors.push(
				`Role "${live.name}" is not below the bot's highest role. In Server Settings > Roles, ` +
					'drag the bot role above it.'
			);
		} else if (Object.keys(set).length) changes.push({ kind: 'edit-role', id: ref, set });
	}
	const liveOrder = target.roles
		.filter((role) => !isNew(role.ref))
		.sort((a, b) => roles.get(b.ref)!.position - roles.get(a.ref)!.position)
		.map((role) => role.ref);
	const wanted = target.roles.map((role) => role.ref);
	if (wanted.some(isNew) || liveOrder.join() !== wanted.join()) {
		changes.push({ kind: 'order-roles', order: wanted });
	}

	const diff = (want: TargetChannel, parent: Ref | null) => {
		if (isNew(want.ref)) {
			changes.push({
				kind: 'create-channel',
				ref: want.ref,
				type: want.type,
				access: want.access,
				name: want.name,
				parent,
				topic: TOPIC_TYPES.includes(want.type) ? want.topic : null,
				overwrites: want.overwrites
			});
			return;
		}
		const live = channels.get(want.ref)!;
		const set: Partial<ChannelFields> = {};
		if (live.name !== want.name) set.name = want.name;
		if (want.type !== ChannelKind.category && live.parentId !== parent) set.parent = parent;
		if (TOPIC_TYPES.includes(want.type) && (live.topic ?? null) !== want.topic) set.topic = want.topic;
		if (!sameOverwrites(live.overwrites, want.overwrites)) set.overwrites = want.overwrites;
		if (Object.keys(set).length) changes.push({ kind: 'edit-channel', id: want.ref, access: want.access, set });
	};
	for (const category of target.categories) {
		diff(category, null);
		for (const channel of category.channels) diff(channel, category.ref);
	}

	// Order: categories first, then each category's channels, text-like before voice-like.
	const order: { id: Ref; position: number }[] = [];
	let unchanged = true;
	const liveCategories = snapshot.channels
		.filter((c) => c.type === ChannelKind.category && target.categories.some((t) => t.ref === c.id))
		.sort(byPosition)
		.map((c) => c.id);
	unchanged &&= liveCategories.join() === target.categories.map((c) => c.ref).join();
	target.categories.forEach((category, index) => {
		order.push({ id: category.ref, position: index });
		const wantedChildren = sortChildren(category.channels).map((c) => c.ref);
		const liveChildren = sortChildren(
			snapshot.channels.filter((c) => c.parentId === category.ref && c.type !== ChannelKind.category).sort(byPosition)
		).map((c) => c.id);
		unchanged &&= liveChildren.join() === wantedChildren.join();
		wantedChildren.forEach((id, position) => order.push({ id, position }));
	});
	if (!unchanged) changes.push({ kind: 'order-channels', order });

	// Last of all, so every channel already has its new permissions before @everyone gains any.
	const everyone = roles.get(snapshot.guild.id);
	if (everyone && everyone.permissions !== target.everyonePermissions) {
		changes.push({
			kind: 'edit-role',
			id: snapshot.guild.id,
			set: { permissions: target.everyonePermissions }
		});
	}

	for (const id of target.deleteCategories) changes.push({ kind: 'delete-category', id });
	return { changes, errors };
}

/** Short and stable: the owner types it to confirm the reviewed plan. */
export function planHash(changes: unknown): string {
	return createHash('sha256').update(JSON.stringify(changes)).digest('hex').slice(0, 12);
}

export const ACCESS_TEXT: Record<Access, string> = {
	public: 'everyone can see and chat',
	readonly: 'everyone can read; only managers post',
	game: 'everyone can read; tryouts, team and managers chat',
	roster: 'only tryouts, team and managers',
	staff: 'only managers (and the owner)',
	hidden: 'only the owner (and the bot)'
};

const KIND_TEXT: Record<number, string> = {
	[ChannelKind.category]: 'category',
	[ChannelKind.text]: 'text channel',
	[ChannelKind.voice]: 'voice channel',
	[ChannelKind.announcement]: 'announcement channel',
	[ChannelKind.stage]: 'stage channel',
	[ChannelKind.forum]: 'forum',
	[ChannelKind.media]: 'media channel'
};

const permissionNames = (bits: string) => new PermissionsBitField(BigInt(bits)).toArray();

/** One line per change, for the owner to review. */
export function describeChange(change: Change, snapshot: Snapshot, target: Target): string {
	const roleName = (ref: Ref) =>
		snapshot.roles.find((r) => r.id === ref)?.name ?? target.roles.find((r) => r.ref === ref)?.name ?? ref;
	const allTargets = target.categories.flatMap((c) => [c, ...c.channels]);
	// Where something goes is named by its new name.
	const channelName = (ref: Ref | null) =>
		ref === null
			? '(no category)'
			: (allTargets.find((c) => c.ref === ref)?.name ?? snapshot.channels.find((c) => c.id === ref)?.name ?? ref);
	const quote = (text: string | null) => (text === null ? 'none' : `"${text}"`);
	switch (change.kind) {
		case 'rename-server':
			return `Rename the server ${quote(change.from)} -> ${quote(change.to)}`;
		case 'create-role':
			return `Create role ${quote(change.name)} (colour #${change.color.toString(16).padStart(6, '0')}${change.hoist ? ', shown separately' : ''})`;
		case 'edit-role': {
			const live = snapshot.roles.find((r) => r.id === change.id)!;
			const parts: string[] = [];
			if (change.set.name !== undefined) parts.push(`rename to ${quote(change.set.name)}`);
			if (change.set.color !== undefined) parts.push(`colour #${change.set.color.toString(16).padStart(6, '0')}`);
			if (change.set.hoist !== undefined) parts.push(change.set.hoist ? 'show separately' : 'stop showing separately');
			if (change.set.mentionable !== undefined) parts.push(change.set.mentionable ? 'allow @mentions' : 'no @mentions');
			if (change.set.permissions !== undefined) {
				const before = new Set(permissionNames(live.permissions));
				const after = new Set(permissionNames(change.set.permissions));
				const added = [...after].filter((p) => !before.has(p));
				const removed = [...before].filter((p) => !after.has(p));
				if (added.length) parts.push(`add permissions ${added.join(', ')}`);
				if (removed.length) parts.push(`remove permissions ${removed.join(', ')}`);
			}
			const name = change.id === snapshot.guild.id ? '@everyone' : quote(live.name);
			return `Role ${name}: ${parts.join('; ')}`;
		}
		case 'order-roles':
			return `Order roles (top to bottom): ${change.order.map((ref) => quote(roleName(ref))).join(', ')}`;
		case 'create-channel':
			return (
				`Create ${KIND_TEXT[change.type]} ${quote(change.name)}` +
				(change.parent ? ` in ${quote(channelName(change.parent))}` : '') +
				`, ${ACCESS_TEXT[change.access]}` +
				(change.topic ? `, topic ${quote(change.topic)}` : '')
			);
		case 'edit-channel': {
			const live = snapshot.channels.find((c) => c.id === change.id)!;
			const parts: string[] = [];
			if (change.set.name !== undefined) parts.push(`rename to ${quote(change.set.name)}`);
			if (change.set.parent !== undefined) parts.push(`move to ${quote(channelName(change.set.parent))}`);
			if (change.set.topic !== undefined) parts.push(`topic ${quote(change.set.topic)}`);
			if (change.set.overwrites !== undefined && change.access) {
				const old = live.overwrites.length;
				parts.push(
					`access: ${ACCESS_TEXT[change.access]}` +
						(old ? ` (replaces the ${old} old permission ${old === 1 ? 'entry' : 'entries'})` : '')
				);
			}
			return `${KIND_TEXT[live.type] ?? 'channel'} ${quote(live.name)} (${live.id}): ${parts.join('; ')}`;
		}
		case 'order-channels':
			return `Put categories and channels in the new order (${change.order.length} positions)`;
		case 'delete-category': {
			const live = snapshot.channels.find((c) => c.id === change.id);
			return `Delete the empty category ${quote(live?.name ?? change.id)} (${change.id}); it has no channels left`;
		}
	}
}

/** The resulting layout as a tree, with where each channel came from. */
export function formatTarget(target: Target, snapshot: Snapshot): string {
	const live = new Map(snapshot.channels.map((c) => [c.id, c]));
	const lines = [`Server name: ${target.serverName}`, '', 'ROLES (top to bottom, only the ones the layout manages)'];
	for (const role of target.roles) {
		const old = snapshot.roles.find((r) => r.id === role.ref);
		lines.push(
			`  ${role.name}${role.hoist ? '  [shown separately]' : ''}` +
				(old ? (old.name !== role.name ? `   (was "${old.name}")` : '') : '   (new)')
		);
	}
	lines.push('', 'CHANNELS');
	for (const category of target.categories) {
		const old = live.get(category.ref);
		lines.push(
			`  ${category.name.toUpperCase()}   [${ACCESS_TEXT[category.access]}]` +
				(old ? (old.name !== category.name ? `   (was "${old.name}")` : '') : '   (new)')
		);
		for (const channel of sortChildren(category.channels)) {
			const was = live.get(channel.ref);
			const prefix = isVoiceType(channel.type) ? 'voice: ' : channel.type === ChannelKind.forum ? 'forum: ' : '#';
			const notes = [
				was ? (was.name !== channel.name ? `was "${was.name}"` : '') : 'new',
				channel.access !== category.access ? ACCESS_TEXT[channel.access] : ''
			].filter(Boolean);
			lines.push(`      ${prefix}${channel.name}${notes.length ? `   (${notes.join('; ')})` : ''}`);
		}
	}
	for (const id of target.untouched) {
		const channel = live.get(id);
		lines.push(`  Left exactly as it is: "${channel?.name}" (${id}), a kind of channel this tool does not manage`);
	}
	return `${lines.join('\n')}\n`;
}
