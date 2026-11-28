/**
 * Step 31: the read-only inventory. Counts messages and threads per channel and members per role.
 * It records IDs, names, counts and times only: never message content.
 */
import { DiscordAPIError, Routes } from 'discord.js';
import { ChannelKind, snowflakeTime, type Rest, type SnapChannel, type Snapshot } from './snapshot.ts';

export interface ThreadActivity {
	id: string;
	name: string;
	messages: number;
	lastActivity: number | null;
}

export interface Activity {
	messages: number;
	/** True when counting stopped at the cap: there are at least `messages`. */
	capped: boolean;
	/** False when the bot may not read the channel; then nothing is known about its history. */
	readable: boolean;
	lastActivity: number | null;
	threads: ThreadActivity[];
}

interface ApiThread {
	id: string;
	name: string;
	parent_id?: string | null;
	message_count?: number;
	last_message_id?: string | null;
	thread_metadata?: { archive_timestamp?: string };
}

const MESSAGE_TYPES: number[] = [
	ChannelKind.text,
	ChannelKind.voice,
	ChannelKind.announcement,
	ChannelKind.stage
];
const THREAD_PARENTS: number[] = [
	ChannelKind.text,
	ChannelKind.announcement,
	ChannelKind.forum,
	ChannelKind.media
];

const refused = (error: unknown) =>
	error instanceof DiscordAPIError && (error.status === 403 || error.status === 404);

async function countMessages(rest: Rest, channelId: string, cap: number) {
	let count = 0;
	let newest: string | null = null;
	let before: string | undefined;
	while (count < cap) {
		const query = new URLSearchParams({ limit: '100' });
		if (before) query.set('before', before);
		const page = (await rest.get(Routes.channelMessages(channelId), { query })) as {
			id: string;
		}[];
		if (page.length === 0) break;
		newest ??= page[0].id;
		count += page.length;
		before = page[page.length - 1].id;
		if (page.length < 100) return { count, newest, capped: false };
	}
	return { count, newest, capped: count >= cap };
}

function threadActivity(thread: ApiThread): ThreadActivity {
	const archived = thread.thread_metadata?.archive_timestamp;
	const times = [
		thread.last_message_id ? snowflakeTime(thread.last_message_id) : null,
		archived ? Date.parse(archived) : null
	].filter((time): time is number => time !== null && !Number.isNaN(time));
	return {
		id: thread.id,
		name: thread.name,
		messages: thread.message_count ?? 0,
		lastActivity: times.length ? Math.max(...times) : null
	};
}

async function archivedThreads(rest: Rest, channelId: string): Promise<ApiThread[]> {
	const found: ApiThread[] = [];
	for (const route of [
		Routes.channelThreads(channelId, 'public'),
		Routes.channelThreads(channelId, 'private')
	]) {
		let before: string | undefined;
		try {
			for (;;) {
				const query = new URLSearchParams({ limit: '100' });
				if (before) query.set('before', before);
				const page = (await rest.get(route, { query })) as {
					threads: ApiThread[];
					has_more?: boolean;
				};
				found.push(...page.threads);
				const last = page.threads.at(-1)?.thread_metadata?.archive_timestamp;
				if (!page.has_more || !last) break;
				before = last;
			}
		} catch (error) {
			// Private archived threads need Manage Threads; their absence is not an error.
			if (!refused(error)) throw error;
		}
	}
	return found;
}

export async function fetchActivity(
	rest: Rest,
	snapshot: Snapshot,
	options: { cap: number; progress?: (channel: SnapChannel) => void }
): Promise<Map<string, Activity>> {
	const result = new Map<string, Activity>();
	const active = (
		(await rest.get(Routes.guildActiveThreads(snapshot.guild.id))) as { threads: ApiThread[] }
	).threads;
	for (const channel of snapshot.channels) {
		if (channel.type === ChannelKind.category) continue;
		options.progress?.(channel);
		const activity: Activity = {
			messages: 0,
			capped: false,
			readable: true,
			lastActivity: null,
			threads: []
		};
		try {
			if (MESSAGE_TYPES.includes(channel.type)) {
				const counted = await countMessages(rest, channel.id, options.cap);
				activity.messages = counted.count;
				activity.capped = counted.capped;
				activity.lastActivity = counted.newest ? snowflakeTime(counted.newest) : null;
			}
			if (THREAD_PARENTS.includes(channel.type)) {
				const threads = [
					...active.filter((thread) => thread.parent_id === channel.id),
					...(await archivedThreads(rest, channel.id))
				];
				const seen = new Set<string>();
				activity.threads = threads
					.filter((thread) => !seen.has(thread.id) && seen.add(thread.id))
					.map(threadActivity);
			}
		} catch (error) {
			if (!refused(error)) throw error;
			activity.readable = false;
		}
		const times = [activity.lastActivity, ...activity.threads.map((t) => t.lastActivity)].filter(
			(time): time is number => time !== null
		);
		activity.lastActivity = times.length ? Math.max(...times) : null;
		result.set(channel.id, activity);
	}
	return result;
}

export interface InventoryChannel {
	id: string;
	name: string;
	type: number;
	position: number;
	activity: Activity | null;
	/** True unless the bot could read it and found no messages and no threads. */
	hasHistory: boolean;
}

export interface Inventory {
	takenAt: string;
	guild: Snapshot['guild'];
	botId: string;
	roles: (Snapshot['roles'][number] & { members: number | null })[];
	categories: { id: string | null; name: string; channels: InventoryChannel[] }[];
}

const byPosition = <T extends { position: number; id: string }>(a: T, b: T) =>
	a.position - b.position || (BigInt(a.id) < BigInt(b.id) ? -1 : 1);

export function buildInventory(
	snapshot: Snapshot,
	activity: Map<string, Activity>,
	now = new Date()
): Inventory {
	const entry = (channel: SnapChannel): InventoryChannel => {
		const found = activity.get(channel.id) ?? null;
		const empty = found?.readable && found.messages === 0 && found.threads.length === 0;
		return {
			id: channel.id,
			name: channel.name,
			type: channel.type,
			position: channel.position,
			activity: found,
			hasHistory: !empty
		};
	};
	const children = (parentId: string | null) =>
		snapshot.channels
			.filter((c) => c.parentId === parentId && c.type !== ChannelKind.category)
			// Voice-like channels are listed after text ones, as Discord shows them.
			.sort((a, b) => Number(isVoice(a)) - Number(isVoice(b)) || byPosition(a, b))
			.map(entry);
	const categories = snapshot.channels
		.filter((c) => c.type === ChannelKind.category)
		.sort(byPosition)
		.map((category) => ({ id: category.id, name: category.name, channels: children(category.id) }));
	const counts = new Map<string, number>();
	for (const member of snapshot.members ?? []) {
		for (const role of member.roles) counts.set(role, (counts.get(role) ?? 0) + 1);
	}
	return {
		takenAt: now.toISOString(),
		guild: snapshot.guild,
		botId: snapshot.botId,
		roles: [...snapshot.roles]
			.sort((a, b) => b.position - a.position)
			.map((role) => ({
				...role,
				members: snapshot.members
					? role.id === snapshot.guild.id
						? snapshot.members.length
						: (counts.get(role.id) ?? 0)
					: null
			})),
		categories: [{ id: null, name: '(no category)', channels: children(null) }, ...categories]
	};
}

export const isVoice = (channel: { type: number }) =>
	channel.type === ChannelKind.voice || channel.type === ChannelKind.stage;

const TYPE_NAMES: Record<number, string> = {
	[ChannelKind.text]: 'text',
	[ChannelKind.voice]: 'voice',
	[ChannelKind.announcement]: 'announcement',
	[ChannelKind.stage]: 'stage',
	[ChannelKind.forum]: 'forum',
	[ChannelKind.media]: 'media'
};

const day = (time: number | null) => (time === null ? 'never' : new Date(time).toISOString().slice(0, 10));

export function formatInventory(inventory: Inventory): string {
	const lines = [
		`Server: ${inventory.guild.name} (${inventory.guild.id}), owner ${inventory.guild.ownerId}`,
		`Bot: ${inventory.botId}. Taken ${inventory.takenAt}.`,
		'',
		'ROLES (top to bottom): position, ID, members, name, flags'
	];
	for (const role of inventory.roles) {
		const flags = [role.managed && 'managed', role.hoist && 'shown separately'].filter(Boolean);
		lines.push(
			`  ${String(role.position).padStart(3)} ${role.id} ${String(role.members ?? '?').padStart(4)}  ` +
				`${role.name}${flags.length ? `  [${flags.join(', ')}]` : ''}`
		);
	}
	lines.push('', 'CHANNELS: ID, type, messages, threads, last activity, name');
	for (const category of inventory.categories) {
		if (category.id === null && category.channels.length === 0) continue;
		lines.push(`  ${category.name}${category.id ? ` (${category.id})` : ''}`);
		for (const channel of category.channels) {
			const a = channel.activity;
			const messages = !a ? '?' : !a.readable ? 'no access' : `${a.messages}${a.capped ? '+' : ''}`;
			const threads = a ? a.threads.reduce((sum, t) => sum + t.messages, 0) : 0;
			lines.push(
				`    ${channel.id} ${(TYPE_NAMES[channel.type] ?? `type ${channel.type}`).padEnd(12)} ` +
					`${messages.padStart(9)} ${String(a?.threads.length ?? 0).padStart(3)} threads` +
					`${threads ? ` (${threads} msgs)` : ''}  ${day(a?.lastActivity ?? null)}  ${channel.name}`
			);
		}
	}
	return `${lines.join('\n')}\n`;
}
