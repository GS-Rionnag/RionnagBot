/**
 * RIONNAG server rebuild tool. REST only, through the app's bot identity: it never opens a
 * gateway connection, so it is not a second bot connection.
 *
 *   npm run rebuild -- inventory [--cap 5000]       read-only list of channels and roles
 *   npm run rebuild -- plan                         the full list of changes; changes nothing
 *   npm run rebuild -- apply --confirm <hash>       runs exactly the reviewed plan
 *   npm run rebuild -- reset-roles [--site] [--confirm <hash>]   final pass, G8 only
 *
 * Options: --env <file> (default esports.env), --layout <file> (default
 * config/rionnag-layout.json). Private output: data/servers/rionnag/rebuild/.
 */
import { REST } from 'discord.js';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { ConfigError, loadBotAccess, resolvePaths } from '../src/lib/server/config.ts';
import { createLogger, describeError } from '../src/lib/server/log.ts';
import {
	applyCommand,
	inventoryCommand,
	planCommand,
	resetRolesCommand,
	type Outcome,
	type RebuildDeps
} from '../src/lib/server/servers/rionnag/rebuild/commands.ts';
import { LayoutError } from '../src/lib/server/servers/rionnag/rebuild/layout.ts';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const USAGE = 'Usage: npm run rebuild -- inventory | plan | apply --confirm <hash> | reset-roles [--site] [--confirm <hash>]';

async function main(): Promise<Outcome | 2> {
	const { values, positionals } = parseArgs({
		options: {
			env: { type: 'string' },
			layout: { type: 'string' },
			cap: { type: 'string', default: '5000' },
			confirm: { type: 'string' },
			site: { type: 'boolean', default: false }
		},
		allowPositionals: true
	});
	const { rootDir, envFile } = resolvePaths(appDir, values.env);
	const access = loadBotAccess({ envFile, rootDir });
	const deps: RebuildDeps = {
		rest: new REST({ version: '10', timeout: 20_000, retries: 3 }).setToken(access.discordToken.reveal()),
		guildId: access.rionnagGuild,
		outDir: join(access.dataDir, 'servers', 'rionnag', 'rebuild'),
		layoutPath: resolve(appDir, values.layout ?? 'config/rionnag-layout.json'),
		databasePath: join(access.dataDir, 'servers', 'rionnag', 'esports.sqlite3'),
		log: createLogger('rebuild', (line) => process.stderr.write(`${line}\n`)),
		print: (text) => process.stdout.write(`${text}\n`)
	};
	switch (positionals[0]) {
		case 'inventory': {
			const cap = Number(values.cap);
			if (!Number.isInteger(cap) || cap < 100) throw new ConfigError('--cap must be a whole number of at least 100');
			return inventoryCommand(deps, { cap });
		}
		case 'plan':
			return planCommand(deps);
		case 'apply':
			return applyCommand(deps, values.confirm);
		case 'reset-roles':
			return resetRolesCommand(deps, { confirm: values.confirm, site: values.site });
		default:
			console.error(USAGE);
			return 2;
	}
}

main().then(
	(code) => {
		process.exitCode = code;
	},
	(error: unknown) => {
		const known = error instanceof ConfigError || error instanceof LayoutError;
		console.error(known ? error.message : `Failed: ${describeError(error)}`);
		process.exitCode = 1;
	}
);
