import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase } from '../src/lib/server/db/index.ts';
import { acquireLock, siteLockName } from '../src/lib/server/instance.ts';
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
		expect(await resetRolesCommand(deps, {})).toBe(1);
		expect(output()).toContain('very last step');
		// The owner can still preview it, including the roles it will delete.
		expect(output()).toContain('Members whose roles are removed: 3');
		expect(output()).toContain('Roles deleted afterwards: "Visitor"');
		expect(output()).not.toContain('--confirm');
		const preview = hashIn(output());
		expect(await resetRolesCommand(deps, { confirm: preview ?? 'abc' })).toBe(1);
		expect(writesOf(rest)).toEqual([]);
		await planCommand(deps);
		await applyCommand(deps, hashIn(output()));
		const before = writesOf(rest).length;
		printed = [];
		expect(await resetRolesCommand(deps, {})).toBe(0);
		expect(writesOf(rest).length).toBe(before);
		const hash = hashIn(output())!;
		const details = JSON.parse(readFileSync(join(deps.outDir, 'role-reset-details.json'), 'utf8'));
		expect(details).toMatchObject({ hash, guild: GUILD, owner: OWNER });
		expect(details.roles.members).toContainEqual({ id: '100000000000000078', remove: ['1554272420959879188'], keep: [] });
		expect(await resetRolesCommand(deps, { confirm: hash })).toBe(0);
		expect(rest.state.members.find((m) => m.id === '100000000000000078')!.roles).toEqual([]);
		expect(rest.state.roles.some((r) => r.id === '1554272420959879188')).toBe(false); // Visitor deleted
		expect(rest.state.members.find((m) => m.id === OWNER)!.roles).toEqual(['1555657055287648326']);
		const record = readdirSync(deps.outDir).find((f) => f.startsWith('role-reset-2'))!;
		expect(JSON.parse(readFileSync(join(deps.outDir, record), 'utf8'))).toHaveLength(3);
	});

	it('refuses a same-count replacement and binds the site wipe to the role reset', async () => {
		const db = openDatabase(deps.databasePath);
		const other = addPlayer(db, 5);
		db.close();
		await planCommand(deps);
		await applyCommand(deps, hashIn(output()));
		printed = [];
		await resetRolesCommand(deps, {});
		expect(output()).toContain('for everyone, including the owner');
		const before = writesOf(rest).length;
		const oldHash = hashIn(output())!;
		const changed = openDatabase(deps.databasePath);
		changed.prepare('DELETE FROM members WHERE discord_id = ?').run(other);
		const replacement = addPlayer(changed, 6);
		changed.close();
		expect(await resetRolesCommand(deps, { confirm: oldHash })).toBe(1);
		expect(writesOf(rest)).toHaveLength(before);

		printed = [];
		await resetRolesCommand(deps, {});
		expect(hashIn(output())).not.toBe(oldHash);
		expect(await resetRolesCommand(deps, { confirm: hashIn(output()) })).toBe(0);
		const check = openDatabase(deps.databasePath);
		expect(getApplication(check, replacement, 'marvel-rivals')).toBeNull();
		check.close();
	});

	it('refuses a confirmed reset while the app holds the site lease', async () => {
		await planCommand(deps);
		await applyCommand(deps, hashIn(output()));
		printed = [];
		await resetRolesCommand(deps, {});
		const before = writesOf(rest).length;
		const held = await acquireLock(siteLockName(deps.databasePath));
		expect(held).not.toBeNull();
		try {
			expect(await resetRolesCommand(deps, { confirm: hashIn(output()) })).toBe(1);
			expect(output()).toContain('stop the app');
			expect(writesOf(rest)).toHaveLength(before);
		} finally {
			await held?.release();
		}
	});

	it('does not create the site database during a dry run', async () => {
		await planCommand(deps);
		await applyCommand(deps, hashIn(output()));
		await resetRolesCommand(deps, {});
		expect(output()).toContain('no site database exists');
		expect(existsSync(deps.databasePath)).toBe(false);
	});
});
