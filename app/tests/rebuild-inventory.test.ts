import { describe, expect, it } from 'vitest';
import {
	buildInventory,
	fetchActivity,
	formatInventory
} from '../src/lib/server/servers/rionnag/rebuild/inventory.ts';
import { fetchSnapshot, snowflakeTime } from '../src/lib/server/servers/rionnag/rebuild/snapshot.ts';
import { BOT, BOT_ROLE, fakeRest, GUILD, OWNER, writesOf } from './rebuild-fake.ts';

describe('rebuild inventory', () => {
	it('reads the guild, the bot and its roles without writing anything', async () => {
		const rest = fakeRest();
		const snapshot = await fetchSnapshot(rest, GUILD, { members: true });
		expect(snapshot.guild).toEqual({ id: GUILD, name: rest.state.name, ownerId: OWNER });
		expect(snapshot.botId).toBe(BOT);
		expect(snapshot.botRoles).toEqual([BOT_ROLE]);
		expect(snapshot.members).toHaveLength(5);
		expect(writesOf(rest)).toEqual([]);
	});

	it('counts members per role and lists roles top to bottom', async () => {
		const rest = fakeRest();
		const snapshot = await fetchSnapshot(rest, GUILD, { members: true });
		const inventory = buildInventory(snapshot, new Map());
		expect(inventory.roles.map((r) => r.position)).toEqual([8, 7, 5, 4, 3, 2, 1, 0]);
		const visitor = inventory.roles.find((r) => r.id === '1554272420959879188');
		expect(visitor?.members).toBe(2);
		expect(inventory.roles.at(-1)?.members).toBe(5);
	});

	it('counts messages and threads, and records the newest activity', async () => {
		const rest = fakeRest();
		const snapshot = await fetchSnapshot(rest, GUILD, { members: false });
		const activity = await fetchActivity(rest, snapshot, { cap: 5000 });
		const general = activity.get('400000000000000002')!;
		expect(general.messages).toBe(3);
		expect(general.capped).toBe(false);
		expect(general.threads).toEqual([
			{ id: '700000000000000001', name: 'a thread', messages: 4, lastActivity: expect.any(Number) }
		]);
		expect(general.lastActivity).toBe(
			Math.max(snowflakeTime('600000000000000020'), Date.parse('2026-01-01T00:00:00.000Z'))
		);
		expect(activity.get('400000000000000012')).toMatchObject({ messages: 0, readable: true });
		expect(activity.has('400000000000000001')).toBe(false); // categories have no messages
	});

	it('stops at the cap and says so', async () => {
		const rest = fakeRest();
		rest.state.messages.set(
			'400000000000000012',
			Array.from({ length: 250 }, (_, i) => String(650000000000000000n - BigInt(i)))
		);
		const snapshot = await fetchSnapshot(rest, GUILD, { members: false });
		const activity = await fetchActivity(rest, snapshot, { cap: 200 });
		expect(activity.get('400000000000000012')).toMatchObject({ messages: 200, capped: true });
		const all = await fetchActivity(rest, snapshot, { cap: 5000 });
		expect(all.get('400000000000000012')).toMatchObject({ messages: 250, capped: false });
	});

	it('treats a channel the bot cannot read as having history', async () => {
		const rest = fakeRest();
		rest.state.forbidden.add('400000000000000012');
		const snapshot = await fetchSnapshot(rest, GUILD, { members: false });
		const inventory = buildInventory(snapshot, await fetchActivity(rest, snapshot, { cap: 100 }));
		const room = inventory.categories
			.flatMap((c) => c.channels)
			.find((c) => c.id === '400000000000000012')!;
		expect(room.activity?.readable).toBe(false);
		expect(room.hasHistory).toBe(true);
		expect(formatInventory(inventory)).toContain('no access');
	});

	it('groups channels under their categories, text before voice', async () => {
		const rest = fakeRest();
		const snapshot = await fetchSnapshot(rest, GUILD, { members: true });
		const inventory = buildInventory(snapshot, await fetchActivity(rest, snapshot, { cap: 100 }));
		const main = inventory.categories.find((c) => c.id === '400000000000000001')!;
		expect(main.channels.map((c) => c.id)).toEqual(['400000000000000002', '400000000000000003']);
		const empty = inventory.categories.flatMap((c) => c.channels).find((c) => c.id === '400000000000000012');
		expect(empty?.hasHistory).toBe(false);
		const text = formatInventory(inventory);
		expect(text).toContain('ticket-someone');
		expect(text).not.toMatch(/content/i);
	});
});
