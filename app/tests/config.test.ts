import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { inspect } from 'node:util';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { ConfigError, loadBotAccess, loadConfig, resolvePaths, Secret } from '../src/lib/server/config.ts';

const TOKEN = 'fake-bot-token-value-1234567890';
const CLIENT_SECRET = 'fake-client-secret-value-0987654321';
const base: Record<string, string> = {
	DISCORD_TOKEN: TOKEN,
	DISCORD_CLIENT_ID: '111111111111111111',
	DISCORD_CLIENT_SECRET: CLIENT_SECRET,
	PUBLIC_ORIGIN: 'http://localhost:8100'
};

let root: string;
let envFile: string;

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'esports-config-'));
	mkdirSync(join(root, 'app'));
	envFile = join(root, 'app', 'esports.env');
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function load(values: Record<string, string> = base) {
	writeFileSync(
		envFile,
		Object.entries(values)
			.map(([key, value]) => `${key}=${value}`)
			.join('\n')
	);
	return loadConfig({ envFile, rootDir: root });
}

function failure(run: () => unknown): ConfigError {
	try {
		run();
	} catch (error) {
		expect(error).toBeInstanceOf(ConfigError);
		return error as ConfigError;
	}
	throw new Error('expected a ConfigError');
}

describe('loadConfig', () => {
	test('applies safe defaults', () => {
		const config = load();
		expect(config.botEnabled).toBe(false);
		expect(config.sidecarEnabled).toBe(false);
		expect(config.host).toBe('127.0.0.1');
		expect(config.port).toBe(8100);
		expect(config.sidecarPort).toBe(8101);
		// The website takes PORT; the API behind it has its own.
		expect(config.apiPort).toBe(8103);
		expect(load({ ...base, API_PORT: '8200' }).apiPort).toBe(8200);
		expect(failure(() => load({ ...base, PORT: '8103' })).message).toContain('API_PORT');
		expect(config.commandSync).toBe('upsert');
		expect(config.ownerDiscordId).toBeNull();
		expect(config.dataDir).toBe(resolve(root, 'data'));
		expect(config.databasePath).toBe(resolve(root, 'data/esports.sqlite3'));
		expect(config.discordToken.reveal()).toBe(TOKEN);
		expect(config.clientSecret.reveal()).toBe(CLIENT_SECRET);
		expect(config.publicOrigin).toBe('http://localhost:8100');
	});

	test('reads explicit settings, including a test-bot setup', () => {
		const config = load({
			...base,
			BOT_ENABLED: 'true',
			PUBLIC_ORIGIN: 'https://esports.rionnag.net/',
			PORT: '9000',
			COMMAND_SYNC: 'replace',
			SIDECAR_ENABLED: 'true',
			OWNER_DISCORD_ID: '222222222222222222',
			DATA_DIR: 'test-data'
		});
		expect(config.botEnabled).toBe(true);
		expect(config.sidecarEnabled).toBe(true);
		expect(config.publicOrigin).toBe('https://esports.rionnag.net');
		expect(config.port).toBe(9000);
		expect(config.commandSync).toBe('replace');
		expect(config.ownerDiscordId).toBe('222222222222222222');
		expect(config.dataDir).toBe(resolve(root, 'test-data'));
	});

	test('reads only the bot token from BOT_TOKEN_FILE', () => {
		writeFileSync(
			join(root, '.env'),
			'DISCORD_TOKEN="token-from-old-file-abcdefghij"\nDISCORD_CLIENT_SECRET=must-not-be-used\n' +
				'DISCORD_USER_TOKEN=unrelated-account-token\n'
		);
		const rest: Record<string, string> = { ...base };
		delete rest.DISCORD_TOKEN;
		delete rest.DISCORD_CLIENT_SECRET;
		const error = failure(() => load({ ...rest, BOT_TOKEN_FILE: '../.env' }));
		expect(error.message).toContain('DISCORD_CLIENT_SECRET');
		const config = load({
			...rest,
			DISCORD_CLIENT_SECRET: CLIENT_SECRET,
			BOT_TOKEN_FILE: '../.env'
		});
		expect(config.discordToken.reveal()).toBe('token-from-old-file-abcdefghij');
		expect(config.clientSecret.reveal()).toBe(CLIENT_SECRET);
		expect(inspect(config, { depth: 5, showHidden: true })).not.toContain('unrelated-account-token');
		expect(process.env.DISCORD_USER_TOKEN).not.toBe('unrelated-account-token');
	});

	test('does not copy settings into the process environment', () => {
		load();
		expect(process.env.DISCORD_CLIENT_SECRET).not.toBe(CLIENT_SECRET);
	});

	test('reports a missing env file', () => {
		const error = failure(() => loadConfig({ envFile: join(root, 'nope.env'), rootDir: root }));
		expect(error.message).toContain('nope.env');
	});

	test.each(['DISCORD_TOKEN', 'DISCORD_CLIENT_ID', 'DISCORD_CLIENT_SECRET', 'PUBLIC_ORIGIN'])(
		'names the missing key %s without printing values',
		(key) => {
			const error = failure(() => load({ ...base, [key]: '   ' }));
			expect(error.message).toContain(key);
			expect(error.message).not.toContain(TOKEN);
			expect(error.message).not.toContain(CLIENT_SECRET);
		}
	);

	test.each([
		['PORT', 'eighty'],
		['PORT', '70000'],
		['SIDECAR_PORT', '8100'],
		['API_PORT', '8100'],
		['API_PORT', '8101'],
		['BOT_ENABLED', 'yes-please'],
		['COMMAND_SYNC', 'wipe'],
		['SIDECAR_ENABLED', 'maybe'],
		['DISCORD_CLIENT_ID', 'not-a-snowflake'],
		['OWNER_DISCORD_ID', 'the-owner'],
		['PUBLIC_ORIGIN', 'https://esports.rionnag.net/app'],
		['PUBLIC_ORIGIN', 'http://esports.rionnag.net'],
		['PUBLIC_ORIGIN', 'not a url'],
		['BOT_TOKEN_FILE', 'missing-token-file.env']
	])('rejects a malformed %s (%s) by key name only', (key, value) => {
		const values: Record<string, string> = { ...base, [key]: value };
		if (key === 'BOT_TOKEN_FILE') delete values.DISCORD_TOKEN;
		const error = failure(() => load(values));
		expect(error.message).toContain(key);
		if (key !== 'BOT_TOKEN_FILE') expect(error.message).not.toContain(value);
		expect(error.message).not.toContain(TOKEN);
	});
});

describe('scrim settings', () => {
	test('offer "opponent found" DMs unless they are switched off', () => {
		expect(load().opponentDms).toBe(true);
		expect(load({ ...base, OPPONENT_DMS: 'false' }).opponentDms).toBe(false);
		const error = failure(() => load({ ...base, OPPONENT_DMS: 'sometimes' }));
		expect(error.message).toContain('OPPONENT_DMS');
	});
});

describe('DM settings', () => {
	test('default to the agreed limits, with AI on through the Codex app-server', () => {
		const { dms } = load();
		expect(dms).toMatchObject({
			aiEnabled: true,
			codex: {
				backend: 'app-server',
				executable: 'codex',
				model: 'gpt-6-luna',
				effort: 'medium',
				timeoutSeconds: 60
			},
			timeZone: 'America/New_York',
			limits: {
				aiPerPersonHour: 5,
				aiPerPersonDay: 20,
				aiPerDay: 300,
				unclearPerHour: 1,
				muteMessages: 10,
				muteWindowSeconds: 60,
				muteSeconds: 3600
			}
		});
	});

	test('wait for 5 seconds of quiet before a conversation, 2 within one, 20 at most', () => {
		expect(load().dms.debounce).toEqual({ firstSeconds: 5, seconds: 2, maxSeconds: 20 });
		const changed = load({
			...base,
			DM_DEBOUNCE_FIRST_SECONDS: '8',
			DM_DEBOUNCE_SECONDS: '0',
			DM_DEBOUNCE_MAX_SECONDS: '60'
		});
		expect(changed.dms.debounce).toEqual({ firstSeconds: 8, seconds: 0, maxSeconds: 60 });
	});

	test('read the Codex settings', () => {
		const { dms } = load({
			...base,
			DM_AI_ENABLED: 'false',
			CODEX_BACKEND: 'SDK',
			CODEX_EXECUTABLE: 'C:/tools/codex.exe',
			CODEX_MODEL: 'test-model',
			CODEX_DM_EFFORT: 'Medium',
			CODEX_TIMEOUT_SECONDS: '90'
		});
		expect(dms.aiEnabled).toBe(false);
		expect(dms.codex).toEqual({
			backend: 'sdk',
			executable: 'C:/tools/codex.exe',
			model: 'test-model',
			effort: 'medium',
			timeoutSeconds: 90
		});
	});

	test.each([
		['CODEX_BACKEND', 'api'],
		['CODEX_DM_EFFORT', 'ultra'],
		['CODEX_TIMEOUT_SECONDS', '987654'],
		['CODEX_TIMEOUT_SECONDS', '000'],
		['DM_DEBOUNCE_FIRST_SECONDS', '-1'],
		['DM_DEBOUNCE_SECONDS', '2.5'],
		['DM_DEBOUNCE_MAX_SECONDS', '86400']
	])('reject a malformed %s (%s) by key name only', (key, value) => {
		const error = failure(() => load({ ...base, [key]: value }));
		expect(error.message).toContain(key);
		expect(error.message).not.toContain(`: ${value}`);
	});

	test('reject a time zone that does not exist', () => {
		const error = failure(() => load({ ...base, DM_TIME_ZONE: 'Mars/Olympus' }));
		expect(error.message).toContain('DM_TIME_ZONE');
		expect(error.message).not.toContain('Mars/Olympus');
	});
});

describe('outreach settings', () => {
	test('default to the agreed limits', () => {
		expect(load().outreach).toEqual({
			perHour: 6,
			personSeconds: 86_400,
			unansweredMessages: 2,
			onlyTo: []
		});
		expect(load().conversationExpirySeconds).toBe(86_400);
	});

	test('read changed limits', () => {
		const config = load({
			...base,
			OUTREACH_PER_HOUR: '2',
			OUTREACH_PERSON_SECONDS: '172800',
			OUTREACH_UNANSWERED_MESSAGES: '0',
			CONVERSATION_EXPIRY_SECONDS: '7200'
		});
		expect(config.outreach).toEqual({
			perHour: 2,
			personSeconds: 172_800,
			unansweredMessages: 0,
			onlyTo: []
		});
		expect(config.conversationExpirySeconds).toBe(7200);
	});

	test.each([
		['OUTREACH_PER_HOUR', 'unlimited'],
		['OUTREACH_PERSON_SECONDS', '-987654'],
		['CONVERSATION_EXPIRY_SECONDS', '000000000']
	])('reject a malformed %s (%s) by key name only', (key, value) => {
		const error = failure(() => load({ ...base, [key]: value }));
		expect(error.message).toContain(key);
		expect(error.message).not.toContain(value);
	});
});

describe('advert settings', () => {
	test('default to the agreed limits, with no channel', () => {
		expect(load().advert).toEqual({
			channelId: null,
			bumpAfterMessages: 5,
			minGapSeconds: 900,
			slowmodeSeconds: 0,
			itemsPerTeam: 3,
			numberHoldSeconds: 86_400,
			maxChars: 2000
		});
	});

	test('read the channel and the changed limits', () => {
		const advert = load({
			...base,
			ADVERT_CHANNEL_ID: '300000000000000001',
			ADVERT_BUMP_MESSAGES: '8',
			ADVERT_MIN_GAP_SECONDS: '1200',
			ADVERT_SLOWMODE_SECONDS: '21600',
			ADVERT_ITEMS_PER_TEAM: '1',
			ADVERT_NUMBER_HOLD_SECONDS: '60',
			ADVERT_MAX_CHARS: '500'
		}).advert;
		expect(advert).toEqual({
			channelId: '300000000000000001',
			bumpAfterMessages: 8,
			minGapSeconds: 1200,
			slowmodeSeconds: 21_600,
			itemsPerTeam: 1,
			numberHoldSeconds: 60,
			maxChars: 500
		});
	});

	test.each([
		['ADVERT_CHANNEL_ID', 'the-channel'],
		// Values unlikely to turn up in the temporary file's path, which the message names.
		['ADVERT_BUMP_MESSAGES', '000000000'],
		['ADVERT_MIN_GAP_SECONDS', 'soon-enough'],
		['ADVERT_SLOWMODE_SECONDS', '-987654'],
		['ADVERT_ITEMS_PER_TEAM', '1.987654'],
		['ADVERT_MAX_CHARS', '987654']
	])('reject a malformed %s (%s) by key name only', (key, value) => {
		const error = failure(() => load({ ...base, [key]: value }));
		expect(error.message).toContain(key);
		expect(error.message).not.toContain(value);
	});
});

describe('Discord delivery settings', () => {
	test('send no DM until the owner allows it', () => {
		expect(load().dmRecipients).toEqual([]);
		expect(load({ ...base, DM_RECIPIENTS: 'OFF' }).dmRecipients).toEqual([]);
	});

	test('read the allowed DM recipients', () => {
		const config = load({
			...base,
			DM_RECIPIENTS: ' 100000000000000001, 100000000000000002 '
		});
		expect(config.dmRecipients).toEqual(['100000000000000001', '100000000000000002']);
		expect(load({ ...base, DM_RECIPIENTS: 'all' }).dmRecipients).toBe('all');
	});

	test.each([
		['DM_RECIPIENTS', 'everyone'],
		['DM_RECIPIENTS', '100000000000000001,nobody']
	])('reject a malformed %s (%s) by key name only', (key, value) => {
		const error = failure(() => load({ ...base, [key]: value }));
		expect(error.message).toContain(key);
		expect(error.message).not.toContain(value);
	});
});

describe('Secret', () => {
	test('never exposes its value when printed or serialized', () => {
		const secret = new Secret('top-secret-value');
		for (const text of [
			String(secret),
			`${secret}`,
			JSON.stringify({ secret }),
			inspect(secret, { showHidden: true }),
			inspect({ nested: { secret } }, { depth: 5 })
		]) {
			expect(text).not.toContain('top-secret-value');
			expect(text).toContain('[redacted]');
		}
		expect(secret.reveal()).toBe('top-secret-value');
	});
});

describe('resolvePaths', () => {
	test('defaults to app/esports.env under the app directory', () => {
		const appDir = join(root, 'app');
		expect(resolvePaths(appDir)).toEqual({ rootDir: root, envFile: join(appDir, 'esports.env') });
		expect(resolvePaths(appDir, 'esports.test.env').envFile).toBe(
			resolve(appDir, 'esports.test.env')
		);
	});
});

describe('loadBotAccess (one-shot REST tools)', () => {
	test('refuses a rebuild aimed at another guild', () => {
		writeFileSync(envFile, `DISCORD_TOKEN=${TOKEN}\nRIONNAG_GUILD_ID=333333333333333333`);
		expect(failure(() => loadBotAccess({ envFile, rootDir: root })).message).toContain('canonical RIONNAG_GUILD_ID');
	});
	test('needs only the bot token from the app env file', () => {
		writeFileSync(envFile, `DISCORD_TOKEN=${TOKEN}\nDATA_DIR=private`);
		const access = loadBotAccess({ envFile, rootDir: root });
		expect(access.discordToken.reveal()).toBe(TOKEN);
		expect(access.rionnagGuild).toBe('1554260744327929987');
		expect(access.dataDir).toBe(resolve(root, 'private'));
		expect(inspect(access)).not.toContain(TOKEN);
	});

	test('follows BOT_TOKEN_FILE and reads only its token', () => {
		writeFileSync(join(root, '.env'), `DISCORD_TOKEN=${TOKEN}\nOTHER_SECRET=x`);
		writeFileSync(envFile, 'BOT_TOKEN_FILE=../.env');
		expect(loadBotAccess({ envFile, rootDir: root }).discordToken.reveal()).toBe(TOKEN);
	});

	test('without an app env file, uses the token in the repository .env', () => {
		writeFileSync(join(root, '.env'), `DISCORD_TOKEN=${TOKEN}`);
		expect(loadBotAccess({ envFile, rootDir: root }).discordToken.reveal()).toBe(TOKEN);
	});

	test('fails without a token, naming no value', () => {
		writeFileSync(envFile, 'DATA_DIR=x');
		expect(failure(() => loadBotAccess({ envFile, rootDir: root })).message).toContain(
			'DISCORD_TOKEN'
		);
	});
});
