import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/lib/server/db/index.ts';
import { getApplication } from '../src/lib/server/profiles/store.ts';
import {
	applyCommand,
	inventoryCommand,
	planCommand,
	resetRolesCommand,
	type RebuildDeps
} from '../src/lib/server/servers/rionnag/rebuild/commands.ts';
import { silentLogger } from './helpers.ts';
import { fakeRest, GUILD, OTHER_BOT, OWNER, sampleLayout, writesOf, type FakeRest } from './rebuild-fake.ts';
import { addPlayer } from './scrim-fixtures.ts';

let folder: string;
let rest: FakeRest;
let printed: string[];
let deps: RebuildDeps;

beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'esports-rebuild-'));
	const layoutPath = join(folder, 'layout.json');
	writeFileSync(layoutPath, JSON.stringify(sampleLayout()));
	rest = fakeRest();
	rest.state.members.find((m) => m.id === OTHER_BOT)!.roles = [];
	printed = [];
	deps = {
		rest,
		guildId: GUILD,
		outDir: join(folder, 'out'),
		layoutPath,
		databasePath: join(folder, 'esports.sqlite3'),
		log: silentLogger,
		print: (text) => printed.push(text)
	};
});
afterEach(() => rmSync(folder, { recursive: true, force: true }));

const hashIn = (text: string) => text.match(/--confirm ([0-9a-f]{12})/)?.[1];
const output = () => printed.join('\n');

describe('rebuild commands', () => {
	it('inventory and plan change nothing and save private files', async () => {
		expect(await inventoryCommand(deps, { cap: 1000 })).toBe(0);
		expect(await planCommand(deps)).toBe(0);
		expect(writesOf(rest)).toEqual([]);
		expect(readdirSync(deps.outDir).sort()).toEqual(['inventory.json', 'inventory.txt', 'plan.txt']);
		expect(hashIn(readFileSync(join(deps.outDir, 'plan.txt'), 'utf8'))).toMatch(/^[0-9a-f]{12}$/);
	});

	it('apply refuses without the reviewed hash, or when the server changed since', async () => {
		await planCommand(deps);
		const hash = hashIn(output())!;
		expect(await applyCommand(deps, undefined)).toBe(1);
		rest.state.channels.find((c) => c.id === '400000000000000002')!.name = 'general';
		expect(await applyCommand(deps, hash)).toBe(1);
		expect(output()).toContain('changed since it was reviewed');
		expect(writesOf(rest)).toEqual([]);
	});

	it('apply runs exactly the reviewed plan, saves the old layout, and is then up to date', async () => {
		await planCommand(deps);
		expect(await applyCommand(deps, hashIn(output()))).toBe(0);
		const files = readdirSync(deps.outDir);
		expect(files.some((f) => f.startsWith('before-'))).toBe(true);
		const mapping = JSON.parse(readFileSync(join(deps.outDir, files.find((f) => f.startsWith('mapping-'))!), 'utf8'));
		expect(mapping.complete).toBe(true);
		expect(mapping.deletedCategories).toEqual(['400000000000000020']);
		expect(JSON.stringify(mapping)).not.toMatch(/name/);
		expect(Object.keys(JSON.parse(readFileSync(join(deps.outDir, 'created.json'), 'utf8')))).toEqual([
			'new:category:info',
			'new:channel:announcements'
		]);
		printed = [];
		await planCommand(deps);
		expect(output()).toContain('Nothing to change');
	});

	it('the role reset refuses until the layout is applied, and needs its own confirmation', async () => {
		expect(await resetRolesCommand(deps, { site: false })).toBe(1);
		expect(output()).toContain('very last step');
		// The owner can still preview it, including the roles it will delete.
		expect(output()).toContain('Members whose roles are removed: 2');
		expect(output()).toContain('Roles deleted afterwards: "Visitor"');
		expect(output()).not.toContain('--confirm');
		const preview = hashIn(output());
		expect(await resetRolesCommand(deps, { site: false, confirm: preview ?? 'abc' })).toBe(1);
		expect(writesOf(rest)).toEqual([]);
		await planCommand(deps);
		await applyCommand(deps, hashIn(output()));
		const before = writesOf(rest).length;
		printed = [];
		expect(await resetRolesCommand(deps, { site: false })).toBe(0);
		expect(writesOf(rest).length).toBe(before);
		const hash = hashIn(output())!;
		const details = JSON.parse(readFileSync(join(deps.outDir, 'role-reset-details.json'), 'utf8'));
		expect(details).toMatchObject({ hash, guild: GUILD, owner: OWNER });
		expect(details.roles.members).toContainEqual({ id: '100000000000000078', remove: ['1554272420959879188'], keep: [] });
		expect(await resetRolesCommand(deps, { site: false, confirm: hash })).toBe(0);
		expect(rest.state.members.find((m) => m.id === '100000000000000078')!.roles).toEqual([]);
		expect(rest.state.roles.some((r) => r.id === '1554272420959879188')).toBe(false); // Visitor deleted
		expect(rest.state.members.find((m) => m.id === OWNER)!.roles.length).toBe(2);
		const record = readdirSync(deps.outDir).find((f) => f.startsWith('role-reset-2'))!;
		expect(JSON.parse(readFileSync(join(deps.outDir, record), 'utf8'))).toHaveLength(2);
	});

	it('site applications are counted but only reset with --site', async () => {
		const db = openDatabase(deps.databasePath);
		const other = addPlayer(db, 5);
		db.close();
		await planCommand(deps);
		await applyCommand(deps, hashIn(output()));
		printed = [];
		await resetRolesCommand(deps, { site: false });
		expect(output()).toContain('Website: 1 applications');
		expect(output()).toContain('left alone unless --site');
		const withoutSite = hashIn(output())!;
		printed = [];
		await resetRolesCommand(deps, { site: true });
		const withSite = hashIn(output())!;
		expect(withSite).not.toBe(withoutSite);
		expect(await resetRolesCommand(deps, { site: true, confirm: withoutSite })).toBe(1);
		expect(await resetRolesCommand(deps, { site: true, confirm: withSite })).toBe(0);
		const check = openDatabase(deps.databasePath);
		expect(getApplication(check, other, 'marvel-rivals')).toBeNull();
		check.close();
	});

	it('does not create the site database during a dry run', async () => {
		await planCommand(deps);
		await applyCommand(deps, hashIn(output()));
		await resetRolesCommand(deps, { site: true });
		expect(output()).toContain('no site database yet');
		expect(existsSync(deps.databasePath)).toBe(false);
	});
});
