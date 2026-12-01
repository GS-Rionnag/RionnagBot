/**
 * API entry: `node src/main.ts [--env file] [--dev]`. Serves the website's data on loopback;
 * the React app in ../frontend is what people see. The Discord bot is `bot-main.ts`.
 */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createApi } from './api/app.ts';
import { createApiServer } from './api/server.ts';
import { resolvePaths } from './lib/server/config.ts';
import { createLogger, describeError } from './lib/server/log.ts';
import { exitWithServices, getServices, startServices } from './lib/server/services.ts';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({
	options: { env: { type: 'string' }, dev: { type: 'boolean', default: false } }
});
const { rootDir, envFile } = resolvePaths(appDir, values.env);

function failed(what: string, error: unknown): void {
	// Node would print every property of the error; keep to its description.
	console.error(`${what}: ${describeError(error)}`);
	process.exitCode = 1;
	// The supervisor's IPC channel can keep this failed child alive until it exits.
	setTimeout(() => process.exit(1), 500).unref();
}

// Listen for a stop request first, so one during a slow startup is not lost.
exitWithServices({ signals: true });
try {
	await startServices({
		dev: values.dev,
		role: 'api',
		env: { ...process.env, ESPORTS_ROOT: rootDir, ESPORTS_ENV_FILE: envFile }
	});
	const { config } = getServices();
	const server = createApiServer(createApi(), config.publicOrigin);
	server.once('error', (error) => failed('API could not listen', error));
	server.listen(config.apiPort, config.host, () => {
		createLogger('api').info(`API listening on http://${config.host}:${config.apiPort}`);
	});
} catch (error) {
	failed('Startup failed', error);
}
