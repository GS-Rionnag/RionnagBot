/**
 * Production entry: `node src/main.ts [--env file]` after `npm run build`.
 * Reads the private config for the listening address, then starts the built server.
 */
import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { ConfigError, loadConfig, resolvePaths } from './lib/server/config.ts';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { env: { type: 'string' } } });
const { rootDir, envFile } = resolvePaths(appDir, values.env);

function load() {
	try {
		return loadConfig({ envFile, rootDir });
	} catch (error) {
		if (!(error instanceof ConfigError)) throw error;
		console.error(error.message);
		process.exit(1);
	}
}

const config = load();
const entry = resolve(appDir, 'build/index.js');
if (!existsSync(entry)) {
	console.error('The site is not built yet. Run `npm run build` in app/ first.');
	process.exit(1);
}

delete process.env.SOCKET_PATH;
Object.assign(process.env, {
	ESPORTS_ENV_FILE: envFile,
	ESPORTS_ROOT: rootDir,
	HOST: config.host,
	PORT: String(config.port),
	ORIGIN: config.publicOrigin
});
await import(pathToFileURL(entry).href);
