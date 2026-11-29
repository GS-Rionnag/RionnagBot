/**
 * Builds the one set of services shared by the website and the bot, and shuts them
 * down together.
 */
import { REST } from 'discord.js';
import { startBot as connectBot, type BotHandle } from './bot/bot.ts';
import { loadFeatures } from './bot/features.ts';
import { loadConfig, resolvePaths, type Config } from './config.ts';
import { openDatabase, type Db } from './db/index.ts';
import { buildFeatures } from './features/index.ts';
import { configuredResponder } from './features/conversations/ai.ts';
import { restRelayDiscord, type RelayDiscord } from './features/conversations/discord.ts';
import { createConversations, type Conversations } from './features/conversations/index.ts';
import { createScrims, type Scrims } from './features/scrims/index.ts';
import { restDiscord, type DmDiscord } from './features/scrims/notify/discord.ts';
import { restTeamDiscord, type TeamDiscord } from './features/teams/discord.ts';
import { createTeams, type Teams } from './features/teams/index.ts';
import { acquireLock, GATEWAY_LOCK, legacyServiceActive, siteLockName, type Lock } from './instance.ts';
import { createLink, DEFAULT_NODE_LINK_PORT, type Link } from './link/index.ts';
import { createLogger, type Logger } from './log.ts';
import { createPickSigner, type PickSigner } from './rivals/picks.ts';
import { createRivalsSearch, type RivalsSearch } from './rivals/search.ts';

export interface Services {
	config: Config;
	db: Db;
	teams: Teams;
	scrims: Scrims;
	/** DMs to the assistant account, the forum relay and the owner fallback. */
	conversations: Conversations;
	/** Wake calls to and from the sidecar. */
	link: Link;
	rivals: RivalsSearch;
	picks: PickSigner;
	log: Logger;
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
	/** What teams do in Discord. Defaults to the REST API with the bot token. */
	teamDiscord?: TeamDiscord;
	/** Where scrim DMs go. Defaults to the REST API with the bot token. */
	dmDiscord?: DmDiscord;
	/** What conversation relays do in Discord. Defaults to the REST API with the bot token. */
	relayDiscord?: RelayDiscord;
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
	if (!siteLock) throw new Error('The database is already in use by another process.');
	let opened: Db | undefined;
	let lock: Lock | null = null;
	let bot: Pick<BotHandle, 'stop'> | undefined;
	const stopRounds: (() => Promise<void>)[] = [];
	let link: Link | undefined;
	try {
		const db = opened = openDatabase(config.databasePath);
		const rest = new REST({ version: '10', timeout: 8_000, retries: 1 }).setToken(
			config.discordToken.reveal()
		);
		const teamDiscord = options.teamDiscord ?? restTeamDiscord(rest, config.clientId);
		const teamLog = options.log ?? createLogger('teams');
		const teams = createTeams({ db, discord: teamDiscord, log: teamLog });
		// The supervisor puts these in the environment of both processes.
		const wakes = link = createLink({
			db,
			secret: env.LINK_SECRET?.trim() || undefined,
			sidecarPort: Number(env.SIDECAR_PORT) || config.sidecarPort,
			log: options.log ?? createLogger('link')
		});
		const scrims = createScrims({
			db,
			store: teams.store,
			log: options.log ?? createLogger('scrims'),
			publicOrigin: config.publicOrigin,
			opponentDms: config.opponentDms,
			advert: config.advert,
			outreach: { ...config.outreach, replySeconds: config.conversationExpirySeconds },
			wakeSidecar: wakes.wakeSidecar
		});
		wakes.onWake('outbox', () => scrims.changed());
		wakes.onWake('advert', () => scrims.changed());
		// Registered here so that changes made on the site reach them with the bot off too.
		teams.hooks.onMemberRemoved.add((guildId, userId) => scrims.memberRemoved(guildId, userId));
		teams.hooks.onTeamInactive.add((guildId) => scrims.teamInactive(guildId));
		teams.hooks.onTeamRangeChanged.add((guildId) => scrims.rangeChanged(guildId));
		const conversationLog = options.log ?? createLogger('conversations');
		const conversations = createConversations({
			db,
			scrims,
			teamLog: teams.store.log,
			discord: options.relayDiscord ?? restRelayDiscord(rest),
			dms: config.dms,
			responder: configuredResponder(config.dms, conversationLog),
			ownerId: config.ownerDiscordId,
			expirySeconds: config.conversationExpirySeconds,
			unansweredMessages: config.outreach.unansweredMessages,
			assistant: { name: config.dms.assistantName, avatarUrl: config.dms.assistantAvatarUrl },
			wakeSidecar: wakes.wakeSidecar,
			log: conversationLog
		});
		scrims.hooks.onOutreach.add((seed) => conversations.onOutreach(seed));
		scrims.hooks.onOutreachEnded.add((end) => conversations.onOutreachEnded(end));
		teams.hooks.onTeamInactive.add((guildId) => conversations.teamInactive(guildId));

		if (config.botEnabled && !dev) {
			if (legacyServiceActive(config.rootDir)) {
				throw new Error(
					'The old service is running with the same bot. Stop it before starting this one.'
				);
			}
			lock = await (options.acquireGatewayLock?.() ?? acquireLock(GATEWAY_LOCK));
			if (!lock) throw new Error('Another instance of this bot is already running.');
			const botLog = createLogger('bot');
			const features = loadFeatures(
				buildFeatures({
					db,
					log: botLog,
					teams,
					publicOrigin: config.publicOrigin,
					ownerDiscordId: config.ownerDiscordId,
					conversations: conversations.feature
				})
			);
			bot = await startBot({ config, features, log: botLog });
			stopRounds.push(teams.start());
			stopRounds.push(
				scrims.start({
					discord: options.dmDiscord ?? restDiscord(rest, config.clientId),
					recipients: config.dmRecipients
				})
			);
			stopRounds.push(conversations.start(wakes));
			await wakes.start(Number(env.NODE_LINK_PORT?.trim() || DEFAULT_NODE_LINK_PORT));
		} else {
			log.info(dev ? 'Dev server: bot stays offline' : 'BOT_ENABLED is false: bot stays offline');
		}

		services = {
			config,
			db,
			teams,
			scrims,
			conversations,
			link: wakes,
			rivals: createRivalsSearch({ port: config.sidecarPort, log }),
			picks: createPickSigner(),
			log,
			async shutdown() {
				services = undefined;
				starting = undefined;
				await wakes.stop();
				await Promise.all(stopRounds.map((stop) => stop()));
				await bot?.stop();
				db.close();
				await lock?.release();
				await siteLock.release();
			}
		};
	} catch (error) {
		await link?.stop();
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
