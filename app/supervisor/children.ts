/** What the supervisor runs, and how it starts and ends exactly those processes. */
import { execFile, spawn, type ChildProcess } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseEnv, promisify } from 'node:util';
import { ConfigError, type Config } from '../src/lib/server/config.ts';

export interface ChildSpec {
	name: string;
	command: string;
	args: string[];
	cwd: string;
	/** Node children get an IPC channel so they can be asked to shut down cleanly. */
	ipc: boolean;
	/** Added to the environment the child inherits. */
	env?: Record<string, string>;
}

/** The parts of a ChildProcess the supervisor relies on. */
export interface Child {
	pid?: number;
	exitCode: number | null;
	signalCode: NodeJS.Signals | null;
	connected?: boolean;
	send?(message: object, callback: (error: Error | null) => void): boolean;
	on?(event: 'error', listener: (error: Error) => void): unknown;
}

export function childSpecs(
	appDir: string,
	envFile: string,
	config?: Pick<Config, 'botEnabled' | 'sidecarEnabled' | 'databasePath' | 'sidecarPort'>,
	frontend?: { port: number; apiPort: number }
): ChildSpec[] {
	const specs: ChildSpec[] = [
		{
			name: 'api',
			command: process.execPath,
			args: [join(appDir, 'src', 'main.ts'), '--env', envFile],
			cwd: appDir,
			ipc: true
		}
	];
	if (frontend) {
		const root = dirname(appDir);
		specs.push({
			name: 'frontend', command: process.execPath,
			args: [join(root, 'frontend', 'start.ts')], cwd: join(root, 'frontend'), ipc: true,
			env: { FRONTEND_PORT: String(frontend.port), FRONTEND_API_ORIGIN: `http://127.0.0.1:${frontend.apiPort}` }
		});
	}
	if (config?.botEnabled) {
		specs.push({
			name: 'bot',
			command: process.execPath,
			args: [join(appDir, 'src', 'bot-main.ts'), '--env', envFile],
			cwd: appDir,
			ipc: true
		});
	}
	if (config?.sidecarEnabled) {
		const root = dirname(appDir);
		const python = process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python';
		specs.push({
			name: 'sidecar',
			command: join(root, 'sidecar', '.venv', python),
			args: [
				'-m', 'sidecar',
				'--database', config.databasePath,
				'--port', String(config.sidecarPort)
			],
			cwd: root,
			ipc: false
		});
	}
	return specs;
}

/** Opt in to the React frontend without changing the current API listener or tunnel. */
export function frontendSettings(envFile: string, taken: Pick<Config, 'port' | 'sidecarPort'>, linkPort: number) {
	const values = parseEnv(readFileSync(envFile, 'utf8').replace(/[ \t]+(?=\r?$)/gm, ''));
	const enabled = (values.FRONTEND_ENABLED ?? 'false').trim().toLowerCase();
	if (!['true', 'false'].includes(enabled)) throw new ConfigError(`FRONTEND_ENABLED must be true or false (${envFile})`);
	if (enabled === 'false') return undefined;
	const text = (values.FRONTEND_PORT ?? '8103').trim();
	const value = Number(text);
	if (!/^\d+$/.test(text) || value < 1 || value > 65535 || [taken.port, taken.sidecarPort, linkPort].includes(value)) {
		throw new ConfigError(`FRONTEND_PORT must be an unused port from 1 to 65535 (${envFile})`);
	}
	return { port: value, apiPort: taken.port };
}

/**
 * The bot's internal wake port, shared with the API and sidecar.
 */
export function nodeLinkPort(envFile: string, taken: Pick<Config, 'port' | 'sidecarPort'>): number {
	// The same trailing-blank rule as the app's own settings reader.
	const values = parseEnv(readFileSync(envFile, 'utf8').replace(/[ \t]+(?=\r?$)/gm, ''));
	const text = (values.NODE_LINK_PORT ?? '').trim();
	const value = Number(text || 8102);
	if ((text && !/^\d+$/.test(text)) || value < 1 || value > 65535) {
		throw new ConfigError(`NODE_LINK_PORT must be a port number from 1 to 65535 (${envFile})`);
	}
	if (value === taken.port || value === taken.sidecarPort) {
		throw new ConfigError(`NODE_LINK_PORT must differ from PORT and SIDECAR_PORT (${envFile})`);
	}
	return value;
}

/** What the children need to reach each other, with a new secret on every call. */
export function linkEnv(ports: {
	nodeLinkPort: number;
	sidecarPort: number;
}): Record<string, string> {
	return {
		LINK_SECRET: randomBytes(32).toString('hex'),
		NODE_LINK_PORT: String(ports.nodeLinkPort),
		SIDECAR_PORT: String(ports.sidecarPort)
	};
}

export function spawnChild(spec: ChildSpec, output: number | 'ignore'): ChildProcess {
	const child = spawn(spec.command, spec.args, {
		cwd: spec.cwd,
		env: { ...process.env, ...spec.env },
		stdio: spec.ipc ? ['ignore', output, output, 'ipc'] : ['ignore', output, output],
		windowsHide: true,
		// Elsewhere a process group is what lets the whole tree be ended.
		detached: process.platform !== 'win32'
	});
	// A start failure leaves no pid; without a listener the event would crash the supervisor.
	child.on('error', () => {});
	return child;
}

export const running = (child: Child): boolean =>
	child.pid !== undefined && child.exitCode === null && child.signalCode === null;

export function treeKillCommand(pid: number): [string, string[]] {
	return ['taskkill.exe', ['/PID', String(pid), '/T', '/F']];
}

/** Ends one process tree by the ID of a child we own. Never selects processes by name. */
export async function killTree(pid: number): Promise<void> {
	if (process.platform !== 'win32') {
		process.kill(-pid, 'SIGKILL');
		return;
	}
	await promisify(execFile)(...treeKillCommand(pid), { windowsHide: true });
}

export async function stopChild(
	child: Child,
	{ kill = killTree, graceMs = 10_000, pollMs = 100 } = {}
): Promise<void> {
	const exited = async (timeoutMs: number) => {
		const deadline = Date.now() + timeoutMs;
		while (running(child) && Date.now() < deadline) {
			await new Promise((done) => setTimeout(done, pollMs));
		}
		return !running(child);
	};
	if (!running(child)) return;
	if (child.connected && child.send) {
		child.send({ type: 'shutdown' }, () => {});
		if (await exited(graceMs)) return;
	}
	try {
		await kill(child.pid!);
	} catch (error) {
		// It may have ended between the check and the kill.
		if (!(await exited(1_000))) throw error;
	}
	if (!(await exited(15_000))) throw new Error(`Process ${child.pid} did not exit.`);
}
