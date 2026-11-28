/**
 * Builds the one set of services shared by the website and the bot, and shuts them
 * down together.
 */
import { REST } from 'discord.js';
import { startBot as connectBot, type BotHandle } from './bot/bot.ts';
import { buildRegistry, loadServers } from './bot/registry.ts';
import { loadConfig, resolvePaths, type Config } from './config.ts';
import { openDatabase, type Db } from './db/index.ts';
import { acquireLock, GATEWAY_LOCK, legacyServiceActive, siteLockName, type Lock } from './instance.ts';
import { createLogger, type Logger } from './log.ts';
import { createPickSigner, type PickSigner } from './rivals/picks.ts';
import { createRivalsSearch, type RivalsSearch } from './rivals/search.ts';
import { buildModules } from './servers/index.ts';
import { watchDepartures } from './servers/rionnag/departures.ts';
import { restDiscord, type RionnagDiscord } from './servers/rionnag/discord.ts';
import { createGuildOwner, restFetchOwner, type GuildOwner } from './servers/rionnag/owner.ts';
import { startRionnagRuntime, type Runtime } from './servers/rionnag/runtime.ts';
import { createMembershipChecker, restFetchMember, type MembershipChecker } from './web/membership.ts';

export interface Services {
	config: Config;
	db: Db;
	membership: MembershipChecker;
	guildOwner: GuildOwner;
	rivals: RivalsSearch;
	picks: PickSigner;
	log: Logger;
	/** Tells the bot that stored data changed. Does nothing while the bot is off. */
	changed(): void;
	shutdown(): Promise<void>;
}

type StartBot = (
	options: Parameters<typeof connectBot>[0]
) => Promise<Pick<BotHandle, 'stop'>>;

let services: Services | undefined;
let starting: Promise<void> | undefined;

export function getServices(): Services {
	if (!services) throw new Error('Services are not started.');
	return services;
}

export interface StartOptions {
	dev: boolean;
	env?: Record<string, string | undefined>;
	startBot?: StartBot;
	acquireGatewayLock?: () => Promise<Lock | null>;
	/** Is this Discord user in the Rionnag server? Defaults to asking Discord. */
	fetchMember?: (discordId: string) => Promise<boolean>;
	fetchOwner?: () => Promise<string>;
	/** What the bot does on Discord in the Rionnag server. Defaults to the REST API. */
	discord?: RionnagDiscord;
	log?: Logger;
}

export function startServices(options: StartOptions): Promise<void> {
	starting ??= start(options).catch((error: unknown) => {
		starting = undefined;
		throw error;
	});
	return starting;
}

async function start(options: StartOptions) {
	const { dev, env = process.env, startBot = connectBot, log = createLogger('app') } = options;
	// The launcher sets these; `npm run dev` runs from app/ and uses the defaults.
	const fallback = resolvePaths(process.cwd());
	const config = loadConfig({
		envFile: env.ESPORTS_ENV_FILE ?? fallback.envFile,
		rootDir: env.ESPORTS_ROOT ?? fallback.rootDir
	});
	const siteLock = await acquireLock(siteLockName(config.databasePath));
	if (!siteLock) throw new Error('The site database is already in use by the app or a rebuild reset.');
	let opened: Db | undefined;
	let lock: Lock | null = null;
	let bot: Pick<BotHandle, 'stop'> | undefined;
	let stopDepartureChecks: (() => void) | undefined;
	let runtime: Runtime | undefined;
	const changed = () => runtime?.poke();
	try {
		const db = opened = openDatabase(config.databasePath);
		const rest = new REST({ version: '10', timeout: 8_000, retries: 1 }).setToken(
			config.discordToken.reveal()
		);
		const fetchMember = options.fetchMember ?? restFetchMember(rest, config.guilds.rionnag);
		const membership = createMembershipChecker({ fetchMember, log });
		const guildOwner = createGuildOwner(
			options.fetchOwner ?? restFetchOwner(rest, config.guilds.rionnag),
			log
		);

		if (config.botEnabled && !dev) {
			if (legacyServiceActive(config.rootDir)) {
				throw new Error(
					'The old service is running with the same bot. Stop it before starting this one.'
				);
			}
			lock = await (options.acquireGatewayLock?.() ?? acquireLock(GATEWAY_LOCK));
			if (!lock) throw new Error('Another instance of this bot is already running.');
			const botLog = createLogger('bot');
			const discord = options.discord ?? restDiscord(rest, config.guilds.rionnag, config.clientId);
			const modules = buildModules(config, db, botLog, { discord, changed });
			const servers = loadServers(buildRegistry(config), modules);
			bot = await startBot({ config, servers, log: botLog });
			stopDepartureChecks = watchDepartures(db, fetchMember, log);
			runtime = startRionnagRuntime({ db, discord, config, guildOwner, log: botLog });
		} else {
			log.info(dev ? 'Dev server: bot stays offline' : 'BOT_ENABLED is false: bot stays offline');
		}

		services = {
			config,
			db,
			membership,
			guildOwner,
			rivals: createRivalsSearch({ port: config.sidecarPort, log }),
			picks: createPickSigner(),
			log,
			changed,
			async shutdown() {
				services = undefined;
				starting = undefined;
				stopDepartureChecks?.();
				// Let the current pass finish before the database closes.
				await runtime?.stop();
				await bot?.stop();
				db.close();
				await lock?.release();
				await siteLock.release();
			}
		};
	} catch (error) {
		stopDepartureChecks?.();
		await runtime?.stop();
		await bot?.stop();
		opened?.close();
		await lock?.release();
		await siteLock.release();
		throw error;
	}
}

let exiting = false;

/** Stop cleanly when the supervisor asks, disappears, or the web server closes. */
export function exitWithServices(): void {
	const stop = async () => {
		if (exiting) return;
		exiting = true;
		const timer = setTimeout(() => process.exit(1), 8_000);
		try {
			await services?.shutdown();
		} finally {
			clearTimeout(timer);
			process.exit(0);
		}
	};
	process.on('message', (message) => {
		if ((message as { type?: unknown } | null)?.type === 'shutdown') void stop();
	});
	if (process.send) process.on('disconnect', () => void stop());
	process.on('sveltekit:shutdown' as 'beforeExit', () => void stop());
}
