/**
 * Private configuration from an ignored env file. Values stay inside the returned
 * object: nothing is copied into process.env, and errors name keys, never values.
 * Also runs under plain Node (launcher, supervisor), so keep imports Node-only.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { inspect, parseEnv } from 'node:util';

export const RIONNAG_GUILD_ID = '1554260744327929987';
const THIRD_EYE_GUILD_ID = '1549838808680374293';

export class ConfigError extends Error {
	override name = 'ConfigError';
}

export class Secret {
	readonly #value: string;

	constructor(value: string) {
		this.#value = value;
	}

	reveal(): string {
		return this.#value;
	}

	toString(): string {
		return '[redacted]';
	}

	toJSON(): string {
		return '[redacted]';
	}

	[inspect.custom](): string {
		return '[redacted]';
	}
}

export type CommandSync = 'upsert' | 'replace' | 'off';
/** Who may be sent direct messages. An empty list means nobody. */
export type DmRecipients = 'all' | string[];

export interface Config {
	rootDir: string;
	dataDir: string;
	databasePath: string;
	botEnabled: boolean;
	sidecarEnabled: boolean;
	discordToken: Secret;
	clientId: string;
	clientSecret: Secret;
	publicOrigin: string;
	host: '127.0.0.1';
	port: number;
	sidecarPort: number;
	commandSync: CommandSync;
	guilds: { rionnag: string; thirdEye: string };
	/** Staff review channel by game key. A game without one gets no review posts. */
	reviewChannels: Record<string, string>;
	dmRecipients: DmRecipients;
}

function readEnv(path: string, problem: string): Record<string, string | undefined> {
	try {
		// parseEnv reads `KEY=<spaces>` as taking the next line as its value; strip trailing blanks.
		return parseEnv(readFileSync(path, 'utf8').replace(/[ \t]+(?=\r?$)/gm, ''));
	} catch {
		throw new ConfigError(problem);
	}
}

export interface BotAccess {
	discordToken: Secret;
	rionnagGuild: string;
	dataDir: string;
}

/**
 * Just the bot token, the RIONNAG server ID and the data folder, for one-shot REST tools.
 * Reads the app's env file when it exists (DISCORD_TOKEN or BOT_TOKEN_FILE), otherwise only the
 * DISCORD_TOKEN key of the repository's .env, which is what the example env file points at.
 */
export function loadBotAccess({ envFile, rootDir }: { envFile: string; rootDir: string }): BotAccess {
	const own = existsSync(envFile) ? readEnv(envFile, `Cannot read the env file ${envFile}.`) : null;
	const get = (key: string) => (own?.[key] ?? '').trim();
	const tokenFrom = (file: string) =>
		(readEnv(file, `Cannot read the bot token file ${file}.`).DISCORD_TOKEN ?? '').trim();
	let token: string;
	if (!own) token = tokenFrom(resolve(rootDir, '.env'));
	else if (get('DISCORD_TOKEN')) token = get('DISCORD_TOKEN');
	else if (get('BOT_TOKEN_FILE')) token = tokenFrom(resolve(dirname(envFile), get('BOT_TOKEN_FILE')));
	else throw new ConfigError(`DISCORD_TOKEN (or BOT_TOKEN_FILE) is required (${envFile})`);
	if (!token) throw new ConfigError('No DISCORD_TOKEN found for the bot');
	const guild = get('RIONNAG_GUILD_ID') || RIONNAG_GUILD_ID;
	if (guild !== RIONNAG_GUILD_ID) throw new ConfigError('Rebuild requires the canonical RIONNAG_GUILD_ID');
	return {
		discordToken: new Secret(token),
		rionnagGuild: guild,
		dataDir: resolve(rootDir, get('DATA_DIR') || 'data')
	};
}

export function resolvePaths(appDir: string, envArg?: string): { rootDir: string; envFile: string } {
	return { rootDir: dirname(appDir), envFile: resolve(appDir, envArg ?? 'esports.env') };
}

export function loadConfig({ envFile, rootDir }: { envFile: string; rootDir: string }): Config {
	const values = readEnv(
		envFile,
		`Cannot read the env file ${envFile}. Copy app/esports.env.example and fill it in.`
	);
	const get = (key: string) => (values[key] ?? '').trim();
	const fail = (message: string): never => {
		throw new ConfigError(`${message} (${envFile})`);
	};
	const required = (key: string) => get(key) || fail(`${key} is required`);

	const snowflake = (key: string, fallback?: string) => {
		const value = get(key) || fallback || required(key);
		return /^\d{17,20}$/.test(value) ? value : fail(`${key} must be a numeric Discord ID`);
	};

	const port = (key: string, fallback: number) => {
		const text = get(key);
		if (!text) return fallback;
		const value = Number(text);
		return /^\d+$/.test(text) && value >= 1 && value <= 65535
			? value
			: fail(`${key} must be a port number from 1 to 65535`);
	};

	const oneOf = <T extends string>(key: string, allowed: readonly T[], fallback: T): T => {
		const value = get(key).toLowerCase() || fallback;
		return allowed.includes(value as T)
			? (value as T)
			: fail(`${key} must be one of: ${allowed.join(', ')}`);
	};

	const botToken = () => {
		if (get('DISCORD_TOKEN')) return get('DISCORD_TOKEN');
		const file = get('BOT_TOKEN_FILE');
		if (!file) return fail('DISCORD_TOKEN (or BOT_TOKEN_FILE) is required');
		const other = readEnv(
			resolve(dirname(envFile), file),
			`BOT_TOKEN_FILE points to a file that cannot be read (${envFile})`
		);
		// Only the bot token is taken; that file may hold unrelated secrets.
		return (other.DISCORD_TOKEN ?? '').trim() || fail('BOT_TOKEN_FILE has no DISCORD_TOKEN');
	};

	const publicOrigin = () => {
		const text = required('PUBLIC_ORIGIN');
		const problem =
			'PUBLIC_ORIGIN must be a bare https origin (http is allowed only for localhost)';
		let url: URL;
		try {
			url = new URL(text);
		} catch {
			return fail(problem);
		}
		const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
		const secure = url.protocol === 'https:' || (url.protocol === 'http:' && local);
		const bare = url.pathname === '/' && !url.search && !url.hash && !url.username;
		return secure && bare ? url.origin : fail(problem);
	};

	const reviewChannels = () => {
		const suffix = '_REVIEW_CHANNEL_ID';
		return Object.fromEntries(
			Object.keys(values)
				.filter((key) => key.endsWith(suffix) && get(key))
				.map((key) => [
					key.slice(0, -suffix.length).toLowerCase().replaceAll('_', '-'),
					snowflake(key)
				])
		);
	};

	const dmRecipients = (): DmRecipients => {
		const text = get('DM_RECIPIENTS').toLowerCase();
		if (!text || text === 'off') return [];
		if (text === 'all') return 'all';
		const ids = text.split(',').map((id) => id.trim());
		return ids.every((id) => /^\d{17,20}$/.test(id))
			? ids
			: fail('DM_RECIPIENTS must be off, all or Discord user IDs separated by commas');
	};

	const discordToken = new Secret(botToken());
	const clientId = snowflake('DISCORD_CLIENT_ID');
	const clientSecret = new Secret(required('DISCORD_CLIENT_SECRET'));
	const webPort = port('PORT', 8100);
	const sidecarPort = port('SIDECAR_PORT', 8101);
	if (sidecarPort === webPort) fail('SIDECAR_PORT must differ from PORT');
	const guilds = {
		rionnag: snowflake('RIONNAG_GUILD_ID', RIONNAG_GUILD_ID),
		thirdEye: snowflake('THIRD_EYE_GUILD_ID', THIRD_EYE_GUILD_ID)
	};
	if (guilds.rionnag === THIRD_EYE_GUILD_ID) fail('RIONNAG_GUILD_ID cannot target The Third Eye');
	if (guilds.thirdEye === RIONNAG_GUILD_ID) fail('THIRD_EYE_GUILD_ID cannot target RIONNAG');
	if (guilds.rionnag === guilds.thirdEye) {
		fail('THIRD_EYE_GUILD_ID must differ from RIONNAG_GUILD_ID');
	}
	const dataDir = resolve(rootDir, get('DATA_DIR') || 'data');

	return {
		rootDir,
		dataDir,
		databasePath: resolve(dataDir, 'servers/rionnag/esports.sqlite3'),
		botEnabled: oneOf('BOT_ENABLED', ['true', 'false'], 'false') === 'true',
		sidecarEnabled: oneOf('SIDECAR_ENABLED', ['true', 'false'], 'false') === 'true',
		discordToken,
		clientId,
		clientSecret,
		publicOrigin: publicOrigin(),
		host: '127.0.0.1',
		port: webPort,
		sidecarPort,
		commandSync: oneOf('COMMAND_SYNC', ['upsert', 'replace', 'off'], 'upsert'),
		guilds,
		reviewChannels: reviewChannels(),
		dmRecipients: dmRecipients()
	};
}
