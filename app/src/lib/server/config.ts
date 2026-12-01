/**
 * Private configuration from an ignored env file. Values stay inside the returned
 * object: nothing is copied into process.env, and errors name keys, never values.
 * Also runs under plain Node (launcher, supervisor), so keep imports Node-only.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { inspect, parseEnv } from 'node:util';

export const RIONNAG_GUILD_ID = '1554260744327929987';
/** Holds the shared scrim advert and the assistant's DM contacts. It is never a team. */
export const SCRIM_POST_GUILD_ID = '1238065957885448303';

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

/** The combined scrim advert the assistant account keeps in the post server. */
export interface AdvertConfig {
	/** The sidecar's ADVERT_CHANNEL_ID. Without it no advert is posted. */
	channelId: string | null;
	/** Messages from others under the advert before it is posted again. */
	bumpAfterMessages: number;
	minGapSeconds: number;
	slowmodeSeconds: number;
	itemsPerTeam: number;
	/** How long a freed advert number stays unused. */
	numberHoldSeconds: number;
	maxChars: number;
}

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
	/** Where the website is served: the port the tunnel points at. */
	port: number;
	/** The API behind the website, reached only by the website's own server. */
	apiPort: number;
	sidecarPort: number;
	commandSync: CommandSync;
	/** The owner's Discord account. Owner features stay off without it. */
	ownerDiscordId: string | null;
	dmRecipients: DmRecipients;
	/** Whether members who could play are told when an opponent advert appears. */
	opponentDms: boolean;
	advert: AdvertConfig;
	/** Limits on the assistant account's messages to opponents. */
	outreach: {
		/** Across all teams. */
		perHour: number;
		/** The least time between two messages to one person. */
		personSeconds: number;
		/** Messages Managers may add while an asked opponent has not answered. */
		unansweredMessages: number;
		/** Testing only: when not empty, outreach messages only these Discord users. */
		onlyTo: string[];
	};
	/** How long a conversation, or a message to an opponent, may go without activity. */
	conversationExpirySeconds: number;
	/** How DMs to the assistant account are matched to advert lines. */
	dms: DmConfig;
}

/** Reasoning efforts the Codex CLI takes. `ultra` starts sub-agents, so it is not offered. */
export const CODEX_EFFORTS = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'] as const;
export const CODEX_BACKENDS = ['app-server', 'sdk'] as const;

/** How the Codex CLI, signed in with the owner's ChatGPT subscription, is run. */
export interface CodexSettings {
	/** One long-lived `codex app-server`, or `@openai/codex-sdk` with a run for each call. */
	backend: (typeof CODEX_BACKENDS)[number];
	executable: string;
	model: string;
	effort: (typeof CODEX_EFFORTS)[number];
	timeoutSeconds: number;
}

export interface DmConfig {
	/** Whether AI may answer DMs the intake cannot place. Off, they go to the owner. */
	aiEnabled: boolean;
	codex: CodexSettings;
	/** How the assistant is shown when its DMs are mirrored into a forum post. */
	assistantName: string;
	assistantAvatarUrl: string | null;
	/** Where times in DMs are read when the DM names no zone. */
	timeZone: string;
	debounce: DebounceSettings;
	limits: DmLimitSettings;
}

/** How long DMs from someone without a conversation wait, to be handled together. */
export interface DebounceSettings {
	/** Quiet needed before the intake has a session with the person. */
	firstSeconds: number;
	/** Quiet needed once it has one. */
	seconds: number;
	/** The longest a DM waits, however much more follows it. */
	maxSeconds: number;
}

export interface DmLimitSettings {
	aiPerPersonHour: number;
	aiPerPersonDay: number;
	aiPerDay: number;
	/** "Which one?" replies to one person in an hour. */
	unclearPerHour: number;
	/** More messages than this within `muteWindowSeconds` mutes the person. */
	muteMessages: number;
	muteWindowSeconds: number;
	muteSeconds: number;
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

	const count = (key: string, fallback: number, least = 1, most = Number.MAX_SAFE_INTEGER) => {
		const text = get(key);
		if (!text) return fallback;
		const value = Number(text);
		if (/^\d+$/.test(text) && value >= least && value <= most) return value;
		const upTo = most === Number.MAX_SAFE_INTEGER ? 'or more' : `to ${most}`;
		return fail(`${key} must be a whole number, ${least} ${upTo}`);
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

	const dmRecipients = (): DmRecipients => {
		const text = get('DM_RECIPIENTS').toLowerCase();
		if (!text || text === 'off') return [];
		if (text === 'all') return 'all';
		const ids = text.split(',').map((id) => id.trim());
		return ids.every((id) => /^\d{17,20}$/.test(id))
			? ids
			: fail('DM_RECIPIENTS must be off, all or Discord user IDs separated by commas');
	};

	const timeZone = (key: string, fallback: string) => {
		const value = get(key) || fallback;
		try {
			new Intl.DateTimeFormat('en-US', { timeZone: value });
			return value;
		} catch {
			return fail(`${key} must be an IANA time zone such as America/New_York`);
		}
	};

	const avatarUrl = (key: string) => {
		const text = get(key);
		if (!text) return null;
		return /^https:\/\/(cdn\.discordapp\.com|media\.discordapp\.net)\/\S+$/.test(text)
			? text
			: fail(`${key} must be a Discord CDN https URL`);
	};

	const discordToken = new Secret(botToken());
	const clientId = snowflake('DISCORD_CLIENT_ID');
	const clientSecret = new Secret(required('DISCORD_CLIENT_SECRET'));
	const webPort = port('PORT', 8100);
	const sidecarPort = port('SIDECAR_PORT', 8101);
	if (sidecarPort === webPort) fail('SIDECAR_PORT must differ from PORT');
	const apiPort = port('API_PORT', 8103);
	if (apiPort === webPort || apiPort === sidecarPort) {
		fail('API_PORT must differ from PORT and SIDECAR_PORT');
	}
	const ownerDiscordId = get('OWNER_DISCORD_ID') ? snowflake('OWNER_DISCORD_ID') : null;
	const dataDir = resolve(rootDir, get('DATA_DIR') || 'data');

	return {
		rootDir,
		dataDir,
		databasePath: resolve(dataDir, 'esports.sqlite3'),
		botEnabled: oneOf('BOT_ENABLED', ['true', 'false'], 'false') === 'true',
		sidecarEnabled: oneOf('SIDECAR_ENABLED', ['true', 'false'], 'false') === 'true',
		discordToken,
		clientId,
		clientSecret,
		publicOrigin: publicOrigin(),
		host: '127.0.0.1',
		port: webPort,
		apiPort,
		sidecarPort,
		commandSync: oneOf('COMMAND_SYNC', ['upsert', 'replace', 'off'], 'upsert'),
		ownerDiscordId,
		dmRecipients: dmRecipients(),
		opponentDms: oneOf('OPPONENT_DMS', ['true', 'false'], 'true') === 'true',
		advert: {
			channelId: get('ADVERT_CHANNEL_ID') ? snowflake('ADVERT_CHANNEL_ID') : null,
			bumpAfterMessages: count('ADVERT_BUMP_MESSAGES', 5),
			minGapSeconds: count('ADVERT_MIN_GAP_SECONDS', 900),
			slowmodeSeconds: count('ADVERT_SLOWMODE_SECONDS', 0, 0),
			itemsPerTeam: count('ADVERT_ITEMS_PER_TEAM', 3),
			numberHoldSeconds: count('ADVERT_NUMBER_HOLD_SECONDS', 86_400, 0),
			maxChars: count('ADVERT_MAX_CHARS', 2000, 200, 2000)
		},
		outreach: {
			perHour: count('OUTREACH_PER_HOUR', 6, 0),
			personSeconds: count('OUTREACH_PERSON_SECONDS', 86_400),
			unansweredMessages: count('OUTREACH_UNANSWERED_MESSAGES', 2, 0),
			onlyTo: get('OUTREACH_ONLY_TO')
				.split(',')
				.map((id) => id.trim())
				.filter(Boolean)
				.map((id) =>
					/^\d{17,20}$/.test(id) ? id : fail('OUTREACH_ONLY_TO must list numeric Discord IDs')
				)
		},
		conversationExpirySeconds: count('CONVERSATION_EXPIRY_SECONDS', 86_400),
		dms: {
			aiEnabled: oneOf('DM_AI_ENABLED', ['true', 'false'], 'true') === 'true',
			codex: {
				backend: oneOf('CODEX_BACKEND', CODEX_BACKENDS, 'app-server'),
				executable: get('CODEX_EXECUTABLE') || 'codex',
				model: get('CODEX_MODEL') || 'gpt-6-luna',
				effort: oneOf('CODEX_DM_EFFORT', CODEX_EFFORTS, 'medium'),
				timeoutSeconds: count('CODEX_TIMEOUT_SECONDS', 60, 1, 600)
			},
			assistantName: get('ASSISTANT_NAME') || 'Scrim assistant',
			assistantAvatarUrl: avatarUrl('ASSISTANT_AVATAR_URL'),
			timeZone: timeZone('DM_TIME_ZONE', 'America/New_York'),
			debounce: {
				firstSeconds: count('DM_DEBOUNCE_FIRST_SECONDS', 5, 0, 600),
				seconds: count('DM_DEBOUNCE_SECONDS', 2, 0, 600),
				maxSeconds: count('DM_DEBOUNCE_MAX_SECONDS', 20, 0, 600)
			},
			limits: {
				aiPerPersonHour: count('DM_AI_PER_PERSON_HOUR', 5, 0),
				aiPerPersonDay: count('DM_AI_PER_PERSON_DAY', 20, 0),
				aiPerDay: count('DM_AI_PER_DAY', 300, 0),
				unclearPerHour: count('DM_UNCLEAR_PER_HOUR', 1, 0),
				muteMessages: count('DM_MUTE_MESSAGES', 10),
				muteWindowSeconds: count('DM_MUTE_WINDOW_SECONDS', 60),
				muteSeconds: count('DM_MUTE_SECONDS', 3600)
			}
		}
	};
}
