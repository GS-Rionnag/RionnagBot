import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { describe, expect, onTestFinished, test, vi } from 'vitest';
import {
	childSpecs,
	linkEnv,
	nodeLinkPort,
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

	test('gives the link secret only to children that use it', async () => {
		const spawned: ChildSpec[] = [];
		const supervisor = new Supervisor({
			specs: () => [{ ...spec('api'), env: { OWN: '1' } }, { ...spec('web'), shareEnv: false }],
			spawn: (entry) => { spawned.push(entry); return { pid: 200 + spawned.length, exitCode: null, signalCode: null }; },
			stopChild: async () => {},
			blocked: () => null,
			sharedEnv: () => ({ LINK_SECRET: 'secret' }),
			now: () => 0
		});
		await supervisor.tick();
		await supervisor.tick();
		const env = (name: string) => spawned.find((entry) => entry.name === name)?.env;
		expect(env('api')).toEqual({ OWN: '1', LINK_SECRET: 'secret' });
		expect(env('web')).toBeUndefined();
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

	test('restart does not spawn a second gateway when the previous child cannot stop', async () => {
		const { supervisor, spawn, stop } = setup(['bot', 'api']);
		await supervisor.tick();
		stop.mockRejectedValueOnce(new Error('access denied'));
		await supervisor.restart();
		expect(spawn.mock.calls.map(([spec]) => spec.name)).toEqual(['bot', 'api', 'api']);
		expect(supervisor.status().children.bot.pid).toBe(101);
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

describe('link secret', () => {
	const ports = { nodeLinkPort: 8102, sidecarPort: 8101 };

	function linked() {
		let pid = 100;
		let clock = 0;
		const children: FakeChild[] = [];
		const spawn = vi.fn<(spec: ChildSpec) => Child>(() => {
			const child: FakeChild = { pid: ++pid, exitCode: null, signalCode: null };
			children.push(child);
			return child;
		});
		const supervisor = new Supervisor({
			specs: () => ['app', 'sidecar'].map(spec),
			spawn,
			stopChild: async (child) => {
				(child as FakeChild).exitCode = 0;
			},
			blocked: () => null,
			sharedEnv: () => linkEnv(ports),
			now: () => clock
		});
		const envs = () => spawn.mock.calls.map(([s]) => s.env!);
		return { supervisor, children, envs, advance: (ms: number) => (clock += ms) };
	}

	test('is 32 random bytes in hex, with both ports', () => {
		const env = linkEnv(ports);
		expect(env).toEqual({
			LINK_SECRET: expect.stringMatching(/^[0-9a-f]{64}$/),
			NODE_LINK_PORT: '8102',
			SIDECAR_PORT: '8101'
		});
		expect(linkEnv(ports).LINK_SECRET).not.toBe(env.LINK_SECRET);
	});

	test('is the same for both children and new at the next start', async () => {
		const { supervisor, envs } = linked();
		await supervisor.tick();
		const [app, sidecar] = envs();
		expect(sidecar.LINK_SECRET).toBe(app.LINK_SECRET);
		expect(sidecar).toMatchObject({ NODE_LINK_PORT: '8102', SIDECAR_PORT: '8101' });

		await supervisor.restart();
		const [, , nextApp, nextSidecar] = envs();
		expect(nextSidecar.LINK_SECRET).toBe(nextApp.LINK_SECRET);
		expect(nextApp.LINK_SECRET).not.toBe(app.LINK_SECRET);
	});

	test.each([0, 1])('is kept when only child %i is restarted', async (crashed) => {
		const { supervisor, children, envs, advance } = linked();
		await supervisor.tick();
		children[crashed].exitCode = 1;
		await supervisor.tick();
		advance(15_000);
		await supervisor.tick();
		expect(envs()).toHaveLength(3);
		expect(envs()[2].LINK_SECRET).toBe(envs()[0].LINK_SECRET);
	});

	test('is shared when both children crash apart and come back', async () => {
		const { supervisor, children, envs, advance } = linked();
		await supervisor.tick();
		children[0].exitCode = 1;
		await supervisor.tick();
		advance(5_000);
		children[1].exitCode = 1;
		await supervisor.tick();
		advance(10_000);
		await supervisor.tick();
		advance(5_000);
		await supervisor.tick();
		const [, , app, sidecar] = envs();
		expect(sidecar.LINK_SECRET).toBe(app.LINK_SECRET);
	});

	function envFile(text: string): string {
		const folder = mkdtempSync(join(tmpdir(), 'esports-link-'));
		onTestFinished(() => rmSync(folder, { recursive: true, force: true }));
		const path = join(folder, 'esports.env');
		writeFileSync(path, text);
		return path;
	}

	const taken = { port: 8100, apiPort: 8103, sidecarPort: 8101 };

	test('reads the app link port from the env file, 8102 by default', () => {
		expect(nodeLinkPort(envFile('PORT=8100\nNODE_LINK_PORT=   \n'), taken)).toBe(8102);
		expect(nodeLinkPort(envFile('NODE_LINK_PORT=8202\r\n'), taken)).toBe(8202);
	});

	test.each(['0', '65536', '8100', '8101', 'wide'])('refuses the link port %s', (value) => {
		expect(() => nodeLinkPort(envFile(`NODE_LINK_PORT=${value}\n`), taken)).toThrow(
			/NODE_LINK_PORT/
		);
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
	const settings = {
		botEnabled: false,
		sidecarEnabled: false,
		databasePath: resolve('database.sqlite3'),
		sidecarPort: 8101,
		port: 8100,
		apiPort: 8103
	};

	test('serves the website on the public port, with the API behind it', () => {
		const appDir = resolve('some root', 'app');
		const specs = childSpecs(appDir, resolve(appDir, 'esports.env'), settings);
		expect(specs.map((entry) => entry.name)).toEqual(['api', 'web']);
		expect(specs[1]).toEqual({
			name: 'web',
			command: process.execPath,
			args: [resolve('some root', 'frontend', 'start.ts')],
			cwd: resolve('some root', 'frontend'),
			ipc: true,
			shareEnv: false,
			env: { FRONTEND_PORT: '8100', FRONTEND_API_ORIGIN: 'http://127.0.0.1:8103' }
		});
	});

	test('keeps the wake port apart from the other services', () => {
		const dir = mkdtempSync(join(tmpdir(), 'rionnag-ports-'));
		onTestFinished(() => rmSync(dir, { recursive: true, force: true }));
		const file = join(dir, 'app.env');
		const taken = { port: 8100, apiPort: 8103, sidecarPort: 8101 };
		writeFileSync(file, '');
		expect(nodeLinkPort(file, taken)).toBe(8102);
		for (const value of ['8100', '8103', '8101', 'wake']) {
			writeFileSync(file, `NODE_LINK_PORT=${value}\n`);
			expect(() => nodeLinkPort(file, taken), value).toThrow(/NODE_LINK_PORT/);
		}
	});

	test('runs the app with Node and passes only file paths', () => {
		const appDir = resolve('some app');
		const specs = childSpecs(appDir, resolve(appDir, 'esports.env'));
		expect(specs).toHaveLength(1);
		const [app] = specs;
		expect(app).toEqual({
			name: 'api',
			command: process.execPath,
			args: [resolve(appDir, 'src/main.ts'), '--env', resolve(appDir, 'esports.env')],
			cwd: appDir,
			ipc: true
		});
	});

	test('runs the gateway in its own Node process when enabled', () => {
		const appDir = resolve('some app');
		const envFile = resolve(appDir, 'esports.env');
		const [api, , bot] = childSpecs(appDir, envFile, { ...settings, botEnabled: true });
		expect(api.name).toBe('api');
		expect(bot).toEqual({
			name: 'bot',
			command: process.execPath,
			args: [resolve(appDir, 'src/bot-main.ts'), '--env', envFile],
			cwd: appDir,
			ipc: true
		});
	});

	test('opts into the independent sidecar with the same database and port', () => {
		const root = resolve('some bot');
		const appDir = resolve(root, 'app');
		const databasePath = resolve(root, 'runtime/esports.sqlite3');
		const [, , sidecar] = childSpecs(appDir, resolve(appDir, 'esports.env'), {
			...settings,
			sidecarEnabled: true,
			databasePath
		});
		expect(sidecar).toEqual({
			name: 'sidecar',
			command: resolve(root, process.platform === 'win32'
				? 'sidecar/.venv/Scripts/python.exe' : 'sidecar/.venv/bin/python'),
			args: ['-m', 'sidecar', '--database', databasePath, '--port', '8101'],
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
