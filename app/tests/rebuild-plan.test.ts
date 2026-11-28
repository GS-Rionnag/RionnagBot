import { describe, expect, it } from 'vitest';
import { applyChanges } from '../src/lib/server/servers/rionnag/rebuild/apply.ts';
import { proposeLayout, type LayoutSpec } from '../src/lib/server/servers/rionnag/rebuild/layout.ts';
import {
	describeChange,
	formatTarget,
	planChanges,
	planHash
} from '../src/lib/server/servers/rionnag/rebuild/plan.ts';
import { fetchSnapshot } from '../src/lib/server/servers/rionnag/rebuild/snapshot.ts';
import { silentLogger } from './helpers.ts';
import { fakeRest, GUILD, sampleLayout, writesOf, type FakeRest } from './rebuild-fake.ts';

async function plan(rest: FakeRest, spec: LayoutSpec = sampleLayout(), created = new Map<string, string>()) {
	const snapshot = await fetchSnapshot(rest, GUILD, { members: false });
	const target = proposeLayout(
		spec,
		snapshot,
		Object.fromEntries([...created].map(([ref, id]) => [ref.slice('new:'.length), id]))
	);
	return { snapshot, target, ...planChanges(target, snapshot) };
}

async function run(rest: FakeRest, created = new Map<string, string>(), spec = sampleLayout()) {
	const { changes, snapshot, target } = await plan(rest, spec, created);
	await applyChanges(rest, GUILD, changes, {
		log: silentLogger,
		created,
		record: () => {},
		describe: (change) => describeChange(change, snapshot, target)
	});
	return changes;
}

describe('planChanges', () => {
	it('lists every difference, and nothing once applied', async () => {
		const rest = fakeRest();
		const first = await plan(rest);
		expect(first.errors).toEqual([]);
		expect(first.changes.map((c) => c.kind)).toEqual([
			'rename-server',
			'edit-role', // manager
			'edit-role', // team
			'edit-role', // tryout
			'create-channel', // Information
			'create-channel', // #announcements
			'edit-channel', // Main -> Community
			'edit-channel', // general
			'edit-channel', // Scrim
			'edit-channel', // Applications -> Archive
			'edit-channel', // ticket-someone
			'edit-channel', // empty-room
			'order-channels',
			'edit-role', // @everyone gets View Channel, after every channel is set
			'delete-category'
		]);
		const created = new Map<string, string>();
		await run(rest, created);
		const again = await plan(rest, sampleLayout(), created);
		expect(again.changes).toEqual([]);
		expect(rest.state.name).toBe('RIONNAG eSports');
		expect(rest.state.channels.find((c) => c.id === '400000000000000002')?.name).toBe('general');
	});

	it('never deletes a channel, only the empty category', async () => {
		const rest = fakeRest();
		const before = rest.state.channels.filter((c) => c.type !== 4).map((c) => c.id);
		await run(rest);
		const deletes = writesOf(rest).filter((c) => c.method === 'DELETE');
		expect(deletes.map((c) => c.path)).toEqual(['/channels/400000000000000020']);
		const after = rest.state.channels.map((c) => c.id);
		expect(before.every((id) => after.includes(id))).toBe(true);
	});

	it('moves the old ticket to the Archive and removes the applicant’s access', async () => {
		const rest = fakeRest();
		await run(rest);
		const ticket = rest.state.channels.find((c) => c.id === '400000000000000011')!;
		expect(ticket.parent_id).toBe('400000000000000010');
		expect(ticket.permission_overwrites.some((o) => o.id === '100000000000000077')).toBe(false);
	});

	it('resumes a run that stopped half-way without creating anything twice', async () => {
		const rest = fakeRest();
		rest.failOnWrite = 7; // after Information and #announcements are created
		const created = new Map<string, string>();
		await expect(run(rest, created)).rejects.toThrow();
		expect(created.size).toBe(2);
		rest.failOnWrite = undefined;
		const resumed = await plan(rest, sampleLayout(), created);
		expect(resumed.changes.filter((c) => c.kind === 'create-channel')).toEqual([]);
		await run(rest, created);
		expect(rest.state.channels.filter((c) => c.name === 'Information')).toHaveLength(1);
		expect((await plan(rest, sampleLayout(), created)).changes).toEqual([]);
	});

	it('reports a role the bot cannot manage instead of failing during the run', async () => {
		const rest = fakeRest();
		rest.state.roles.find((r) => r.id === '1554281222023421992')!.position = 9;
		const { errors } = await plan(rest);
		expect(errors.join()).toMatch(/Marvel Rivals Manager|𝐌𝐚𝐧𝐚𝐠𝐞𝐫/);
		expect(errors.join()).toMatch(/drag the bot role above it/);
	});

	it('orders roles top to bottom using the positions they already hold', async () => {
		const rest = fakeRest();
		const spec = sampleLayout();
		spec.roles = [spec.roles[2], spec.roles[0], spec.roles[1]];
		const created = new Map<string, string>();
		await run(rest, created, spec);
		const position = (id: string) => rest.state.roles.find((r) => r.id === id)!.position;
		expect(position('1554275227901632512')).toBe(5);
		expect(position('1554281222023421992')).toBe(4);
		expect(position('1554272432309797015')).toBe(3);
		expect(position('1554272420959879188')).toBe(2); // Visitor not touched
		expect((await plan(rest, spec, created)).changes).toEqual([]);
	});

	it('creates a new role and uses it in channel permissions', async () => {
		const rest = fakeRest();
		const spec = sampleLayout();
		spec.roles.push({ key: 'coach', name: 'Coach', color: '#123456', hoist: true });
		const created = new Map<string, string>();
		await run(rest, created, spec);
		const coach = rest.state.roles.find((r) => r.name === 'Coach');
		expect(coach && created.get('new:role:coach')).toBe(coach?.id);
		expect((await plan(rest, spec, created)).changes).toEqual([]);
	});

	it('hashes the exact change list and describes it in plain words', async () => {
		const rest = fakeRest();
		const { changes, snapshot, target } = await plan(rest);
		expect(planHash(changes)).toMatch(/^[0-9a-f]{12}$/);
		expect(planHash(changes)).toBe(planHash(structuredClone(changes)));
		const text = changes.map((c) => describeChange(c, snapshot, target)).join('\n');
		expect(text).toContain('Rename the server');
		expect(text).toContain('add permissions ViewChannel');
		expect(text).toContain('only the owner (and the bot)');
		expect(text).toContain('Delete the empty category "old stuff"');
		const tree = formatTarget(target, snapshot);
		expect(tree).toContain('INFORMATION');
		expect(tree).toContain('#announcements   (new)');
		expect(tree).toContain('ARCHIVE');
	});
});
