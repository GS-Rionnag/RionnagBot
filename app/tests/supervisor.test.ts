import { resolve } from 'node:path';
import { describe, expect, test, vi } from 'vitest';
import {
	childSpecs,
	stopChild,
	treeKillCommand,
	type Child,
	type ChildSpec
} from '../supervisor/children.ts';
import { startupScript } from '../supervisor/startup.ts';
import { Supervisor } from '../supervisor/supervisor.ts';

type FakeChild = Child & { exitCode: number | null; signalCode: NodeJS.Signals | null };

const spec = (name: string): ChildSpec => ({
	name,
	command: 'x',
	args: [],
	cwd: '.',
	ipc: false
});

function setup(names = ['app', 'sidecar']) {
	let pid = 100;
	let clock = 0;
	let blockedBy: string | null = null;
	let specs = names.map(spec);
	const children: FakeChild[] = [];
	const spawn = vi.fn<(spec: ChildSpec) => Child>(() => {
		const child: FakeChild = { pid: ++pid, exitCode: null, signalCode: null };
		children.push(child);
		return child;
	});
	const stop = vi.fn(async (child: Child) => {
		(child as FakeChild).exitCode = 0;
	});
	const supervisor = new Supervisor({
		specs: () => specs,
		spawn,
		stopChild: stop,
		blocked: () => blockedBy,
		now: () => clock
	});
	return {
		supervisor,
		spawn,
		stop,
		children,
		advance: (ms: number) => (clock += ms),
		block: (reason: string | null) => (blockedBy = reason),
		setSpecs: (next: string[]) => (specs = next.map(spec))
	};
}

describe('Supervisor', () => {
	test('starts every child', async () => {
		const { supervisor, spawn } = setup();
		await supervisor.tick();
		await supervisor.tick();
		expect(spawn.mock.calls.map(([s]) => s.name)).toEqual(['app', 'sidecar']);
		expect(supervisor.status()).toMatchObject({
			state: 'running',
			blockedBy: null,
			children: { app: { state: 'running', pid: 101 }, sidecar: { state: 'running', pid: 102 } }
		});
	});

	test('restarts a crashed child after 15 seconds without touching the others', async () => {
		const { supervisor, spawn, stop, children, advance } = setup();
		await supervisor.tick();
		children[1].exitCode = 3;
		await supervisor.tick();
		expect(supervisor.status()).toMatchObject({
			state: 'retrying',
			children: { sidecar: { state: 'retrying', pid: null, lastExit: 3 } }
		});
		advance(14_999);
		await supervisor.tick();
		expect(spawn).toHaveBeenCalledTimes(2);
		advance(1);
		await supervisor.tick();
		expect(spawn).toHaveBeenCalledTimes(3);
		expect(supervisor.status().children.app.pid).toBe(101);
		expect(supervisor.status().children.sidecar.pid).toBe(103);
		expect(stop).not.toHaveBeenCalled();
	});

	test.each([
		[
			'throws',
			(): Child => {
				throw new Error('spawn failed');
			}
		],
		['has no process', (): Child => ({ exitCode: null, signalCode: null, on: () => {} })]
	])('keeps retrying when starting a child %s', async (_name, broken) => {
		const { supervisor, spawn, advance } = setup(['app']);
		spawn.mockImplementationOnce(broken);
		await supervisor.tick();
		expect(supervisor.status()).toMatchObject({
			state: 'retrying',
			children: { app: { pid: null } }
		});
		await supervisor.tick();
		expect(spawn).toHaveBeenCalledTimes(1);
		advance(15_000);
		await supervisor.tick();
		expect(supervisor.status().state).toBe('running');
	});

	test('restart replaces every child at once and picks up new definitions', async () => {
		const { supervisor, stop, setSpecs } = setup();
		await supervisor.tick();
		setSpecs(['app']);
		await supervisor.restart();
		expect(stop).toHaveBeenCalledTimes(2);
		expect(Object.keys(supervisor.status().children)).toEqual(['app']);
		expect(supervisor.status().children.app.pid).toBe(103);
	});

	test('stop ends every child and starts nothing again', async () => {
		const { supervisor, spawn, stop } = setup();
		await supervisor.tick();
		await supervisor.stop();
		await supervisor.tick();
		await supervisor.restart();
		expect(stop).toHaveBeenCalledTimes(2);
		expect(spawn).toHaveBeenCalledTimes(2);
		expect(supervisor.status()).toMatchObject({
			state: 'stopped',
			children: { app: { state: 'stopped', pid: null } }
		});
	});

	test('runs nothing while blocked and resumes afterwards', async () => {
		const { supervisor, spawn, stop, block } = setup(['app']);
		block('the old service is running');
		await supervisor.tick();
		expect(spawn).not.toHaveBeenCalled();
		expect(supervisor.status()).toMatchObject({
			state: 'blocked',
			blockedBy: 'the old service is running'
		});
		block(null);
		await supervisor.tick();
		expect(spawn).toHaveBeenCalledTimes(1);
		block('the old service is running');
		await supervisor.tick();
		expect(stop).toHaveBeenCalledTimes(1);
		expect(supervisor.status().children.app.pid).toBeNull();
	});

	test('survives a child that cannot be stopped', async () => {
		const { supervisor, stop } = setup();
		await supervisor.tick();
		stop.mockRejectedValueOnce(new Error('access denied'));
		await expect(supervisor.stop()).resolves.toBeUndefined();
		expect(stop).toHaveBeenCalledTimes(2);
	});
});

describe('stopChild', () => {
	function ipcChild(exitsWhenAsked: boolean) {
		const child = {
			pid: 12345,
			exitCode: null as number | null,
			signalCode: null,
			connected: true,
			send: vi.fn(() => {
				if (exitsWhenAsked) child.exitCode = 0;
				return true;
			})
		};
		return child;
	}

	test('asks nicely first', async () => {
		const child = ipcChild(true);
		const kill = vi.fn();
		await stopChild(child, { kill, graceMs: 200, pollMs: 5 });
		expect(child.send).toHaveBeenCalledWith({ type: 'shutdown' }, expect.any(Function));
		expect(kill).not.toHaveBeenCalled();
	});

	test('kills the live child tree when it does not exit', async () => {
		const child = ipcChild(false);
		const kill = vi.fn(async () => {
			child.exitCode = 1;
		});
		await stopChild(child, { kill, graceMs: 20, pollMs: 5 });
		expect(kill).toHaveBeenCalledWith(12345);
	});

	test('never touches a process that already exited', async () => {
		const kill = vi.fn();
		await stopChild({ pid: 12345, exitCode: 0, signalCode: null }, { kill });
		await stopChild({ exitCode: null, signalCode: null }, { kill });
		expect(kill).not.toHaveBeenCalled();
	});

	test('targets a process ID, never a name', () => {
		expect(treeKillCommand(12345)).toEqual(['taskkill.exe', ['/PID', '12345', '/T', '/F']]);
	});
});

describe('service definitions', () => {
	test('runs the app with Node and passes only file paths', () => {
		const appDir = resolve('some app');
		const specs = childSpecs(appDir, resolve(appDir, 'esports.env'));
		expect(specs).toHaveLength(1);
		const [app] = specs;
		expect(app).toEqual({
			name: 'app',
			command: process.execPath,
			args: [resolve(appDir, 'src/main.ts'), '--env', resolve(appDir, 'esports.env')],
			cwd: appDir,
			ipc: true
		});
	});

	test('opts into the independent sidecar with the same database, port and guilds', () => {
		const root = resolve('some bot');
		const appDir = resolve(root, 'app');
		const databasePath = resolve(root, 'runtime/servers/rionnag/esports.sqlite3');
		const [, sidecar] = childSpecs(appDir, resolve(appDir, 'esports.env'), {
			databasePath,
			sidecarPort: 8101,
			guilds: { rionnag: '111111111111111111', thirdEye: '222222222222222222' }
		});
		expect(sidecar).toEqual({
			name: 'sidecar',
			command: resolve(root, process.platform === 'win32'
				? 'sidecar/.venv/Scripts/python.exe' : 'sidecar/.venv/bin/python'),
			args: [
				'-m', 'sidecar', '--database', databasePath, '--port', '8101',
				'--rionnag-guild', '111111111111111111', '--third-eye-guild', '222222222222222222'
			],
			cwd: root,
			ipc: false
		});
	});

	test('writes a hidden startup script with quoted paths', () => {
		const script = startupScript({
			node: 'C:\\Program Files\\nodejs\\node.exe',
			cli: 'C:\\My Bot\\app\\supervisor\\cli.ts',
			envFile: 'C:\\My Bot\\app\\esports.env',
			appDir: 'C:\\My Bot\\app'
		});
		expect(script).toContain('shell.CurrentDirectory = "C:\\My Bot\\app"');
		expect(script).toContain(
			'shell.Run """C:\\Program Files\\nodejs\\node.exe"" ""C:\\My Bot\\app\\supervisor\\cli.ts""' +
				' run --env ""C:\\My Bot\\app\\esports.env""", 0, False'
		);
	});
});
