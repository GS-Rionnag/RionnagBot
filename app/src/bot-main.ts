/** Gateway worker entry point. The Windows supervisor starts it when BOT_ENABLED is true. */
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { resolvePaths } from './lib/server/config.ts';
import { describeError } from './lib/server/log.ts';
import { exitWithServices, startServices } from './lib/server/services.ts';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values } = parseArgs({ options: { env: { type: 'string' } } });
const { rootDir, envFile } = resolvePaths(appDir, values.env);

exitWithServices({ signals: true });
try {
	await startServices({
		dev: false,
		role: 'bot',
		env: { ...process.env, ESPORTS_ROOT: rootDir, ESPORTS_ENV_FILE: envFile }
	});
} catch (error) {
	console.error(`Bot startup failed: ${describeError(error)}`);
	process.exitCode = 1;
	// The supervisor's IPC channel can keep this failed child alive until it exits.
	setTimeout(() => process.exit(1), 500).unref();
}
