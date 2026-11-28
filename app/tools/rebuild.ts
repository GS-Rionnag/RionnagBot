/**
 * RIONNAG server rebuild tool. REST only, through the app's bot identity: it never opens a
 * gateway connection, so it is not a second bot connection.
 *
 *   node tools/rebuild.ts inventory [--cap 5000]
 *   node tools/rebuild.ts plan
 *   node tools/rebuild.ts apply --confirm <hash>
 *   node tools/rebuild.ts reset-roles [--site] [--confirm <hash>]
 *
 * Options: --env <file> (default esports.env). Private output: data/servers/rionnag/rebuild/.
 */
import { REST } from 'discord.js';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ConfigError, loadBotAccess, resolvePaths } from '../src/lib/server/config.ts';
import { createLogger, describeError } from '../src/lib/server/log.ts';
import { inventoryCommand, type RebuildDeps } from '../src/lib/server/servers/rionnag/rebuild/commands.ts';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const { values, positionals } = parseArgs({
	options: {
		env: { type: 'string' },
		cap: { type: 'string', default: '5000' },
		confirm: { type: 'string' },
		site: { type: 'boolean', default: false }
	},
	allowPositionals: true
});

async function main(): Promise<number> {
	const { rootDir, envFile } = resolvePaths(appDir, values.env);
	const access = loadBotAccess({ envFile, rootDir });
	const rest = new REST({ version: '10', timeout: 20_000, retries: 3 }).setToken(
		access.discordToken.reveal()
	);
	const deps: RebuildDeps = {
		rest,
		guildId: access.rionnagGuild,
		outDir: join(access.dataDir, 'servers', 'rionnag', 'rebuild'),
		log: createLogger('rebuild', (line) => process.stderr.write(`${line}\n`)),
		print: (text) => process.stdout.write(`${text}\n`)
	};
	const [command] = positionals;
	switch (command) {
		case 'inventory': {
			const cap = Number(values.cap);
			if (!Number.isInteger(cap) || cap < 100) throw new ConfigError('--cap must be a whole number of at least 100');
			await inventoryCommand(deps, { cap });
			return 0;
		}
		default:
			console.error('Usage: node tools/rebuild.ts inventory|plan|apply|reset-roles [options]');
			return 2;
	}
}

main().then(
	(code) => {
		process.exitCode = code;
	},
	(error: unknown) => {
		console.error(error instanceof ConfigError ? error.message : `Failed: ${describeError(error)}`);
		process.exitCode = 1;
	}
);
