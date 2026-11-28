/**
 * An in-memory guild that answers the REST routes the rebuild tool uses, so plans can be applied
 * and re-planned in tests. Nothing here reaches the network.
 */
import { DiscordAPIError } from 'discord.js';
import type { LayoutSpec } from '../src/lib/server/servers/rionnag/rebuild/layout.ts';
import type { Rest } from '../src/lib/server/servers/rionnag/rebuild/snapshot.ts';

export const GUILD = '1554260744327929987';
export const OWNER = '100000000000000001';
export const BOT = '100000000000000002';
export const OTHER_BOT = '100000000000000003';
/** The bot's own managed role, high in the list. */
export const BOT_ROLE = '300000000000000001';

export interface FakeRole {
	id: string;
	name: string;
	color: number;
	hoist: boolean;
	mentionable: boolean;
	permissions: string;
	position: number;
	managed?: boolean;
}

export interface FakeChannel {
	id: string;
	name: string;
	type: number;
	parent_id: string | null;
	position: number;
	topic?: string | null;
	permission_overwrites: { id: string; type: 0 | 1; allow: string; deny: string }[];
}

export interface FakeThread {
	id: string;
	name: string;
	parent_id: string;
	message_count: number;
	last_message_id: string | null;
	archived: boolean;
	archive_timestamp: string;
}

export interface FakeGuildState {
	name: string;
	roles: FakeRole[];
	channels: FakeChannel[];
	members: { id: string; bot?: boolean; roles: string[] }[];
	/** Message IDs per channel, newest first. */
	messages: Map<string, string[]>;
	threads: FakeThread[];
	/** Channels the bot may not read. */
	forbidden: Set<string>;
}

let nextId = 500000000000000000n;
export const newId = () => String(++nextId);

export const role = (id: string, name: string, position: number, extra: Partial<FakeRole> = {}) =>
	({ id, name, color: 0, hoist: false, mentionable: false, permissions: '0', position, ...extra }) satisfies FakeRole;

export const channel = (
	id: string,
	name: string,
	type: number,
	parent: string | null,
	position: number,
	overwrites: FakeChannel['permission_overwrites'] = []
): FakeChannel => ({
	id,
	name,
	type,
	parent_id: parent,
	position,
	topic: null,
	permission_overwrites: overwrites
});

/** A small server shaped like the real one: decorated names, a ticket, a Visitor role. */
export function sampleGuild(): FakeGuildState {
	return {
		name: '𝐑𝐈𝐎𝐍𝐍𝐀𝐆 𝐞𝐒𝐩𝐨𝐫𝐭𝐬',
		roles: [
			role(GUILD, '@everyone', 0, { permissions: String(1n << 11n) }),
			role('1555657055287648326', '👑 Rionnag', 8, { hoist: true }),
			role(BOT_ROLE, 'RionnagBot', 7, { managed: true }),
			role('1554281222023421992', '𝐌𝐚𝐧𝐚𝐠𝐞𝐫', 5),
			role('1554272432309797015', '𝐌𝐚𝐫𝐯𝐞𝐥 𝐑𝐢𝐯𝐚𝐥𝐬', 4),
			role('1554275227901632512', 'Tryout', 3),
			role('1554272420959879188', 'Visitor', 2),
			role('300000000000000009', 'Server Booster', 1, { managed: true })
		],
		channels: [
			channel('400000000000000001', '┃ 𝐌𝐀𝐈𝐍', 4, null, 0),
			channel('400000000000000002', '💬・𝐠𝐞𝐧𝐞𝐫𝐚𝐥', 0, '400000000000000001', 0, [
				{ id: GUILD, type: 0, allow: '0', deny: String(1n << 10n) },
				{ id: '1554272420959879188', type: 0, allow: String(1n << 10n), deny: '0' }
			]),
			channel('400000000000000003', '🔊 Scrim', 2, '400000000000000001', 1),
			channel('400000000000000010', 'Applications', 4, null, 1),
			channel('400000000000000011', 'ticket-someone', 0, '400000000000000010', 0, [
				{ id: GUILD, type: 0, allow: '0', deny: String(1n << 10n) },
				{ id: '100000000000000077', type: 1, allow: String(1n << 10n), deny: '0' }
			]),
			channel('400000000000000012', 'empty-room', 0, '400000000000000010', 1),
			channel('400000000000000020', 'old stuff', 4, null, 2)
		],
		members: [
			{ id: OWNER, roles: ['1555657055287648326', '1554281222023421992'] },
			{ id: BOT, bot: true, roles: [BOT_ROLE] },
			{ id: OTHER_BOT, bot: true, roles: ['1554272420959879188'] },
			{ id: '100000000000000077', roles: ['1554272432309797015', '300000000000000009'] },
			{ id: '100000000000000078', roles: ['1554272420959879188'] }
		],
		messages: new Map([
			['400000000000000002', ['600000000000000003', '600000000000000002', '600000000000000001']],
			['400000000000000011', ['600000000000000010']]
		]),
		threads: [
			{
				id: '700000000000000001',
				name: 'a thread',
				parent_id: '400000000000000002',
				message_count: 4,
				last_message_id: '600000000000000020',
				archived: true,
				archive_timestamp: '2026-01-01T00:00:00.000Z'
			}
		],
		forbidden: new Set()
	};
}

const apiError = (status: number, code: number, method: string, url: string) =>
	new DiscordAPIError({ code, message: 'fake' }, code, status, method, url, { body: undefined });

export interface FakeRest extends Rest {
	state: FakeGuildState;
	calls: { method: string; path: string; body?: unknown }[];
	/** Throw on the n-th write call (1-based), to test a run that stops half-way. */
	failOnWrite?: number;
}

export function fakeRest(state: FakeGuildState = sampleGuild()): FakeRest {
	const calls: FakeRest['calls'] = [];
	let writes = 0;
	const botTop = () =>
		Math.max(
			...state.roles
				.filter((r) => state.members.find((m) => m.id === BOT)!.roles.includes(r.id))
				.map((r) => r.position)
		);
	const findChannel = (id: string, method: string, path: string) =>
		state.channels.find((c) => c.id === id) ?? (() => { throw apiError(404, 10003, method, path); })();
	const findRole = (id: string, method: string, path: string) => {
		const found = state.roles.find((r) => r.id === id);
		if (!found) throw apiError(404, 10011, method, path);
		if (found.position >= botTop()) throw apiError(403, 50013, method, path);
		return found;
	};

	const handle = (method: string, path: string, options?: { query?: URLSearchParams; body?: unknown; reason?: string }): unknown => {
		const q = options?.query;
		const body = options?.body as Record<string, unknown> | Record<string, unknown>[] | undefined;
		let m: RegExpMatchArray | null;
		if (method !== 'GET') {
			writes += 1;
			if (rest.failOnWrite === writes) throw apiError(500, 0, method, path);
		}
		if (method === 'GET') {
			if (path === `/guilds/${GUILD}`) return { id: GUILD, name: state.name, owner_id: OWNER };
			if (path === '/users/@me' || path === '/users/%40me') return { id: BOT };
			if (path === `/guilds/${GUILD}/roles`) return structuredClone(state.roles);
			if (path === `/guilds/${GUILD}/channels`) return structuredClone(state.channels);
			if (path === `/guilds/${GUILD}/threads/active`)
				return { threads: state.threads.filter((t) => !t.archived).map(threadOut) };
			if (path === `/guilds/${GUILD}/members`) {
				const after = BigInt(q?.get('after') ?? '0');
				const limit = Number(q?.get('limit') ?? 1);
				return [...state.members]
					.sort((a, b) => (BigInt(a.id) < BigInt(b.id) ? -1 : 1))
					.filter((member) => BigInt(member.id) > after)
					.slice(0, limit)
					.map((member) => ({ user: { id: member.id, bot: member.bot }, roles: [...member.roles] }));
			}
			if ((m = path.match(/^\/guilds\/\d+\/members\/(\d+)$/))) {
				const member = state.members.find((x) => x.id === m![1]);
				if (!member) throw apiError(404, 10007, method, path);
				return { user: { id: member.id, bot: member.bot }, roles: [...member.roles] };
			}
			if ((m = path.match(/^\/channels\/(\d+)\/messages$/))) {
				if (state.forbidden.has(m[1])) throw apiError(403, 50001, method, path);
				const all = state.messages.get(m[1]) ?? [];
				const before = q?.get('before');
				const start = before ? all.indexOf(before) + 1 : 0;
				return all.slice(start, start + Number(q?.get('limit') ?? 50)).map((id) => ({ id }));
			}
			if ((m = path.match(/^\/channels\/(\d+)\/threads\/archived\/(public|private)$/))) {
				if (state.forbidden.has(m[1])) throw apiError(403, 50001, method, path);
				if (m[2] === 'private') return { threads: [], has_more: false };
				return {
					threads: state.threads.filter((t) => t.archived && t.parent_id === m![1]).map(threadOut),
					has_more: false
				};
			}
		}
		if (method === 'PATCH' && path === `/guilds/${GUILD}`) {
			state.name = String((body as Record<string, unknown>).name);
			return {};
		}
		if (method === 'POST' && path === `/guilds/${GUILD}/roles`) {
			for (const r of state.roles) if (r.position >= 1) r.position += 1;
			const b = body as Record<string, unknown>;
			const created = role(newId(), String(b.name), 1, {
				color: Number(b.color ?? 0),
				hoist: Boolean(b.hoist),
				mentionable: Boolean(b.mentionable),
				permissions: String(b.permissions ?? '0')
			});
			state.roles.push(created);
			return structuredClone(created);
		}
		if (method === 'PATCH' && path === `/guilds/${GUILD}/roles`) {
			for (const { id, position } of body as { id: string; position: number }[]) {
				findRole(id, method, path).position = position;
			}
			return structuredClone(state.roles);
		}
		if ((m = path.match(/^\/guilds\/\d+\/roles\/(\d+)$/))) {
			const target = findRole(m[1], method, path);
			if (method === 'PATCH') {
				Object.assign(target, body);
				return structuredClone(target);
			}
			if (method === 'DELETE') {
				state.roles = state.roles.filter((r) => r.id !== target.id);
				for (const member of state.members) member.roles = member.roles.filter((r) => r !== target.id);
				return undefined;
			}
		}
		if (method === 'POST' && path === `/guilds/${GUILD}/channels`) {
			const b = body as Record<string, unknown>;
			const created: FakeChannel = {
				id: newId(),
				name: String(b.name),
				type: Number(b.type ?? 0),
				parent_id: (b.parent_id as string | undefined) ?? null,
				position: Number(b.position ?? 0),
				topic: (b.topic as string | undefined) ?? null,
				permission_overwrites: (b.permission_overwrites as FakeChannel['permission_overwrites']) ?? []
			};
			state.channels.push(created);
			return structuredClone(created);
		}
		if (method === 'PATCH' && path === `/guilds/${GUILD}/channels`) {
			for (const item of body as { id: string; position: number; parent_id?: string | null }[]) {
				const target = findChannel(item.id, method, path);
				target.position = item.position;
				if (item.parent_id !== undefined) target.parent_id = item.parent_id;
			}
			return undefined;
		}
		if ((m = path.match(/^\/channels\/(\d+)$/))) {
			const target = findChannel(m[1], method, path);
			if (method === 'PATCH') {
				const b = body as Record<string, unknown>;
				if ('name' in b) target.name = String(b.name);
				if ('topic' in b) target.topic = (b.topic as string | null) ?? null;
				if ('parent_id' in b) target.parent_id = (b.parent_id as string | null) ?? null;
				if ('position' in b) target.position = Number(b.position);
				if ('permission_overwrites' in b) {
					target.permission_overwrites = structuredClone(
						b.permission_overwrites as FakeChannel['permission_overwrites']
					);
				}
				return structuredClone(target);
			}
			if (method === 'DELETE') {
				state.channels = state.channels.filter((c) => c.id !== target.id);
				return structuredClone(target);
			}
		}
		if (method === 'PATCH' && (m = path.match(/^\/guilds\/\d+\/members\/(\d+)$/))) {
			const member = state.members.find((x) => x.id === m![1]);
			if (!member) throw apiError(404, 10007, method, path);
			const next = (body as { roles: string[] }).roles;
			const managed = member.roles.filter((r) => state.roles.find((x) => x.id === r)?.managed);
			if (managed.some((r) => !next.includes(r))) throw apiError(403, 50013, method, path);
			member.roles = [...next];
			return {};
		}
		throw new Error(`fake REST: no route for ${method} ${path}`);
	};

	const call = (method: string) => async (path: string, options?: { query?: URLSearchParams; body?: unknown }) => {
		calls.push({ method, path, body: options?.body });
		return handle(method, path, options);
	};
	const rest: FakeRest = {
		state,
		calls,
		get: call('GET'),
		post: call('POST'),
		patch: call('PATCH'),
		put: call('PUT'),
		delete: call('DELETE')
	} as unknown as FakeRest;
	return rest;
}

function threadOut(thread: FakeThread) {
	return {
		id: thread.id,
		name: thread.name,
		parent_id: thread.parent_id,
		message_count: thread.message_count,
		last_message_id: thread.last_message_id,
		thread_metadata: { archive_timestamp: thread.archive_timestamp }
	};
}

/** Write calls only, for "nothing changed" assertions. */
export const writesOf = (rest: FakeRest) => rest.calls.filter((c) => c.method !== 'GET');

/** A layout for sampleGuild(): reuses Main, creates an Info category, archives the rest. */
export function sampleLayout(): LayoutSpec {
	return {
		server: { name: 'RIONNAG eSports' },
		everyone: { grant: ['ViewChannel'] },
		roles: [
			{ key: 'manager', id: '1554281222023421992', name: 'Marvel Rivals Manager', hoist: true },
			{ key: 'team', id: '1554272432309797015', name: 'Marvel Rivals Team', hoist: true },
			{ key: 'tryout', id: '1554275227901632512', name: 'Marvel Rivals Tryout' }
		],
		categories: [
			{
				key: 'info',
				name: 'Information',
				access: 'readonly',
				channels: [{ key: 'announcements', name: 'announcements', type: 'text', topic: 'News' }]
			},
			{
				key: 'community',
				from: '400000000000000001',
				name: 'Community',
				access: 'public',
				channels: [
					{ key: 'general', from: '400000000000000002', name: 'general', type: 'text' },
					{ key: 'scrim-voice', from: '400000000000000003', name: 'Scrim', type: 'voice' }
				]
			}
		],
		archive: { from: '400000000000000010', name: 'Archive' },
		finalDeleteRoles: ['1554272420959879188']
	};
}
