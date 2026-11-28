/** Real processes and the real control pipe, with a harmless stand-in child. */
import { closeSync, mkdtempSync, openSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { spawnChild, stopChild, type ChildSpec } from '../supervisor/children.ts';
import { sendControl, serveControl } from '../supervisor/control.ts';
import { Supervisor, type Status } from '../supervisor/supervisor.ts';

const CHILD = `
process.on('message', (m) => {
	if (m?.type === 'shutdown') { console.log('graceful ' + process.pid); process.exit(0); }
});
console.log('started ' + process.pid);
setInterval(() => {}, 1000);
`;

const alive = (pid: number) => {
	try {
		process.kill(pid, 0);
		return true;
	} catch {
		return false;
	}
};

const cleanup: (() => Promise<unknown> | void)[] = [];
afterEach(async () => {
	for (const step of cleanup.splice(0).reverse()) await step();
});

describe('supervised processes', () => {
	test('can be queried, restarted and stopped through the control pipe', async () => {
		const folder = mkdtempSync(join(tmpdir(), 'esports-supervisor-'));
		const output = openSync(join(folder, 'service.log'), 'a');
		const script = join(folder, 'child.mjs');
		writeFileSync(script, CHILD);
		const specs: ChildSpec[] = [
			{ name: 'app', command: process.execPath, args: [script], cwd: folder, ipc: true },
			{ name: 'plain', command: process.execPath, args: [script], cwd: folder, ipc: false }
		];
		const supervisor = new Supervisor({
			specs: () => specs,
			spawn: (spec) => spawnChild(spec, output),
			stopChild,
			blocked: () => null
		});
		const name = `esports-test-supervisor-${process.pid}-${Date.now()}`;
		expect(await sendControl(name, 'status', 2000)).toBeNull();
		const server = await serveControl(name, async (action) => {
			if (action === 'restart') await supervisor.restart();
			if (action === 'stop') await supervisor.stop();
			return supervisor.status();
		});
		expect(server).not.toBeNull();
		cleanup.push(async () => {
			await supervisor.stop();
			server!.close();
			closeSync(output);
			rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
		});
		expect(await serveControl(name, async () => ({}))).toBeNull();

		await supervisor.tick();
		const first = (await sendControl(name, 'status', 2000)) as Status;
		const pids = [first.children.app.pid!, first.children.plain.pid!];
		expect(pids.every(alive)).toBe(true);
		const logged = () => readFileSync(join(folder, 'service.log'), 'utf8');
		await vi.waitFor(() => expect(logged()).toContain(`started ${pids[0]}`), { timeout: 5000 });

		const second = (await sendControl(name, 'restart', 30_000)) as Status;
		expect(second.state).toBe('running');
		expect(second.children.app.pid).not.toBe(pids[0]);
		await vi.waitFor(() => expect(pids.some(alive)).toBe(false), { timeout: 5000 });
		expect(logged()).toContain(`graceful ${pids[0]}`);

		const replacements = [second.children.app.pid!, second.children.plain.pid!];
		const stopped = (await sendControl(name, 'stop', 30_000)) as Status;
		expect(stopped.state).toBe('stopped');
		await vi.waitFor(() => expect(replacements.some(alive)).toBe(false), { timeout: 5000 });
	}, 60_000);

	test('gives a child its extra environment on top of the inherited one', async () => {
		const folder = mkdtempSync(join(tmpdir(), 'esports-supervisor-'));
		const output = openSync(join(folder, 'service.log'), 'a');
		const script = join(folder, 'env.mjs');
		writeFileSync(
			script,
			"console.log(process.env.LINK_SECRET + ' ' + Boolean(process.env.PATH ?? process.env.Path));"
		);
		const child = spawnChild(
			{
				name: 'env',
				command: process.execPath,
				args: [script],
				cwd: folder,
				ipc: false,
				env: { LINK_SECRET: 'fixture-secret' }
			},
			output
		);
		cleanup.push(() => {
			closeSync(output);
			rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
		});
		await vi.waitFor(
			() =>
				expect(readFileSync(join(folder, 'service.log'), 'utf8')).toContain('fixture-secret true'),
			{ timeout: 5000 }
		);
		await vi.waitFor(() => expect(child.exitCode).toBe(0), { timeout: 5000 });
	});

	test('treats a missing program as a failed start', async () => {
		const supervisor = new Supervisor({
			specs: () => [
				{
					name: 'ghost',
					command: join(tmpdir(), 'no-such-program-esports.exe'),
					args: [],
					cwd: tmpdir(),
					ipc: false
				}
			],
			spawn: (spec) => spawnChild(spec, 'ignore'),
			stopChild,
			blocked: () => null
		});
		await supervisor.tick();
		await new Promise((done) => setTimeout(done, 200));
		expect(supervisor.status().state).toBe('retrying');
		await supervisor.stop();
	});
});
