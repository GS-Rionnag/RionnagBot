/**
 * Per-user supervisor for the new system.
 *   node supervisor/cli.ts status|start|stop|restart|run|install [--env file]
 * It manages only the processes it starts, and runs nothing while the old Python
 * service is alive.
 */
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, writeSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ConfigError, loadConfig, resolvePaths } from '../src/lib/server/config.ts';
import { legacyServiceActive } from '../src/lib/server/instance.ts';
import { childSpecs, frontendSettings, linkEnv, nodeLinkPort, spawnChild, stopChild } from './children.ts';
import { ACTIONS, sendControl, serveControl, type Action } from './control.ts';
import { startupFolder, startupScript, STARTUP_NAME, writeStartupEntry } from './startup.ts';
import { Supervisor } from './supervisor.ts';

const cli = fileURLToPath(import.meta.url);
const appDir = resolve(dirname(cli), '..');
const { values, positionals } = parseArgs({
	options: { env: { type: 'string' } },
	allowPositionals: true
});
const { rootDir, envFile } = resolvePaths(appDir, values.env);
// One supervisor per checkout.
const pipe = `rionnag-esports-supervisor-${createHash('sha256')
	.update(appDir.toLowerCase())
	.digest('hex')
	.slice(0, 16)}`;

const print = (value: unknown) => console.log(JSON.stringify(value, null, 2));
const offline = { state: 'offline' };
const ask = (action: Action) => sendControl(pipe, action, action === 'status' ? 5_000 : 60_000);

function checkReady(): void {
	const config = loadConfig({ envFile, rootDir });
	const front = frontendSettings(envFile, config, nodeLinkPort(envFile, config));
	if (!existsSync(join(appDir, 'build', 'index.js'))) {
		throw new ConfigError('The site is not built yet. Run `npm run build` in app/ first.');
	}
	if (front && !existsSync(join(dirname(appDir), 'frontend', 'dist', 'index.html'))) {
		throw new ConfigError('The React frontend is not built yet. Run `npm run build` in frontend/ first.');
	}
}

async function run(): Promise<void> {
	const config = loadConfig({ envFile, rootDir });
	const ports = { nodeLinkPort: nodeLinkPort(envFile, config), sidecarPort: config.sidecarPort };
	const front = frontendSettings(envFile, config, ports.nodeLinkPort);
	const logs = join(appDir, '.runtime', 'logs');
	mkdirSync(logs, { recursive: true });
	const output = openSync(join(logs, 'service.log'), 'a');
	const log = (message: string) =>
		writeSync(output, `${new Date().toISOString()} INFO supervisor: ${message}\n`);
	const supervisor = new Supervisor({
		specs: () => childSpecs(appDir, envFile, config, front),
		spawn: (spec) => spawnChild(spec, output),
		sharedEnv: () => linkEnv(ports),
		stopChild,
		blocked: () =>
			config.botEnabled && legacyServiceActive(rootDir)
				? 'the old service is running with the same bot'
				: null,
		log
	});
	let timer: NodeJS.Timeout | undefined = undefined;
	const exit = () => {
		clearInterval(timer);
		server?.close();
		closeSync(output);
		process.exit(0);
	};
	const server = await serveControl(
		pipe,
		async (action) => {
			if (action === 'restart') await supervisor.restart();
			if (action === 'stop') {
				clearInterval(timer);
				await supervisor.stop();
				log('Stopped');
			}
			return supervisor.status();
		},
		(action) => {
			if (action === 'stop') exit();
		}
	);
	if (!server) {
		log('Another supervisor is already running');
		console.error('The supervisor is already running.');
		closeSync(output);
		return;
	}
	log('Supervisor running');
	const tick = () => void supervisor.tick().catch((error: Error) => log(error.message));
	timer = setInterval(tick, 1_000);
	tick();
	for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP'] as const) {
		process.on(signal, () => void supervisor.stop().finally(exit));
	}
}

async function start(): Promise<unknown> {
	const current = await ask('status');
	if (current) return current;
	checkReady();
	spawn(process.execPath, [cli, 'run', '--env', envFile], {
		cwd: appDir,
		detached: true,
		stdio: 'ignore',
		windowsHide: true
	}).unref();
	const deadline = Date.now() + 20_000;
	while (Date.now() < deadline) {
		await new Promise((done) => setTimeout(done, 250));
		const status = await ask('status');
		if (status) return status;
	}
	throw new Error('The supervisor did not start; see app/.runtime/logs/service.log.');
}

async function install(): Promise<void> {
	if (process.platform !== 'win32' || !process.env.APPDATA) {
		throw new Error('Installing the sign-in entry requires Windows.');
	}
	checkReady();
	const folder = startupFolder(process.env.APPDATA);
	const path = writeStartupEntry(
		folder,
		startupScript({ node: process.execPath, cli, envFile, appDir })
	);
	console.log(`Wrote ${path} (${STARTUP_NAME})`);
	if (existsSync(join(folder, 'RionnagBot.vbs'))) {
		console.log('The old RionnagBot.vbs sign-in entry is still present; remove it at switch-over.');
	}
	print(await start());
}

const action = positionals[0];
try {
	if (action === 'run') await run();
	else if (action === 'start') print(await start());
	else if (action === 'install') await install();
	else if (action === 'restart') print((await ask('restart')) ?? (await start()));
	else if (ACTIONS.includes(action as Action)) print((await ask(action as Action)) ?? offline);
	else {
		console.error('Usage: node supervisor/cli.ts status|start|stop|restart|run|install [--env file]');
		process.exitCode = 2;
	}
} catch (error) {
	console.error((error as Error).message);
	process.exitCode = 1;
}
