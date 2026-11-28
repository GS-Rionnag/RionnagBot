import { DiscordAPIError, Routes } from 'discord.js';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Secret } from '../src/lib/server/config.ts';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { completeLogin, currentUser } from '../src/lib/server/web/login.ts';
import { getMember, upsertMember } from '../src/lib/server/web/members.ts';
import { createMembershipChecker, restFetchMember } from '../src/lib/server/web/membership.ts';
import { authorizeUrl, exchangeCode, fetchIdentity } from '../src/lib/server/web/oauth.ts';
import {
	createSession,
	deleteSession,
	readSession,
	SESSION_SECONDS
} from '../src/lib/server/web/sessions.ts';
import { silentLogger } from './helpers.ts';

const config = {
	clientId: '111111111111111111',
	clientSecret: new Secret('fake-client-secret'),
	publicOrigin: 'https://esports.example'
};
const ID = '100000000000000001';
const identity = { id: ID, username: 'player', displayName: 'The Player', avatar: 'abc' };
const NOW = 1_800_000_000;
const DAY = 86400;

let folder: string;
let db: Db;
beforeEach(() => {
	folder = mkdtempSync(join(tmpdir(), 'esports-web-'));
	db = openDatabase(join(folder, 'db.sqlite3'));
});
afterEach(() => {
	db.close();
	rmSync(folder, { recursive: true, force: true });
});

const count = (table: string) => db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get();

function discord({ tokenStatus = 200, meStatus = 200 } = {}) {
	return vi.fn<typeof fetch>(async (input) =>
		String(input).endsWith('/oauth2/token')
			? Response.json({ access_token: 'access-token' }, { status: tokenStatus })
			: Response.json(
					{ id: ID, username: 'player', global_name: 'The Player', avatar: 'abc' },
					{ status: meStatus }
				)
	);
}

describe('Discord OAuth', () => {
	test('asks only for the identify scope', () => {
		const url = new URL(authorizeUrl(config, 'state-123'));
		expect(url.origin + url.pathname).toBe('https://discord.com/oauth2/authorize');
		expect(Object.fromEntries(url.searchParams)).toMatchObject({
			client_id: config.clientId,
			response_type: 'code',
			scope: 'identify',
			state: 'state-123',
			redirect_uri: 'https://esports.example/auth/callback'
		});
		expect(url.toString()).not.toContain('fake-client-secret');
	});

	test('exchanges the code with a form post', async () => {
		const fetchFn = discord();
		expect(await exchangeCode(config, 'the-code', fetchFn)).toBe('access-token');
		const [url, init] = fetchFn.mock.calls[0];
		expect(String(url)).toBe('https://discord.com/api/v10/oauth2/token');
		expect(init?.method).toBe('POST');
		expect(Object.fromEntries(init?.body as URLSearchParams)).toEqual({
			client_id: config.clientId,
			client_secret: 'fake-client-secret',
			grant_type: 'authorization_code',
			code: 'the-code',
			redirect_uri: 'https://esports.example/auth/callback'
		});
	});

	test('keeps secrets out of failures', async () => {
		const error = await exchangeCode(config, 'the-code', discord({ tokenStatus: 400 })).catch(
			(caught: Error) => caught
		);
		expect(error).toBeInstanceOf(Error);
		expect((error as Error).message).toContain('400');
		expect((error as Error).message).not.toMatch(/fake-client-secret|the-code/);
	});

	test('reads the identity and falls back to the username', async () => {
		expect(await fetchIdentity('access-token', discord())).toEqual(identity);
		const plain = vi.fn<typeof fetch>(async () => Response.json({ id: ID, username: 'player' }));
		expect(await fetchIdentity('t', plain)).toEqual({
			id: ID,
			username: 'player',
			displayName: 'player',
			avatar: null
		});
		await expect(fetchIdentity('t', discord({ meStatus: 401 }))).rejects.toThrow('401');
		const odd = vi.fn<typeof fetch>(async () => Response.json({ username: 'x' }));
		await expect(fetchIdentity('t', odd)).rejects.toThrow();
	});
});

describe('sessions', () => {
	beforeEach(() => upsertMember(db, identity, NOW));

	test('stores only a hash of the token', () => {
		const token = createSession(db, ID, NOW);
		expect(token.length).toBeGreaterThanOrEqual(40);
		const stored = db.prepare('SELECT token_hash FROM web_sessions').pluck().get();
		expect(stored).not.toBe(token);
		expect(readSession(db, token, NOW)).toEqual({ discordId: ID, renewed: false });
		expect(readSession(db, 'wrong-token', NOW)).toBeNull();
	});

	test('expires and removes old sessions', () => {
		const token = createSession(db, ID, NOW);
		expect(readSession(db, token, NOW + SESSION_SECONDS)).toBeNull();
		expect(count('web_sessions')).toBe(0);
	});

	test('renews a session in its second half', () => {
		const token = createSession(db, ID, NOW);
		expect(readSession(db, token, NOW + 14 * DAY)?.renewed).toBe(false);
		expect(readSession(db, token, NOW + 16 * DAY)?.renewed).toBe(true);
		expect(readSession(db, token, NOW + SESSION_SECONDS + 10 * DAY)).not.toBeNull();
	});

	test('can be ended, and a new login prunes expired ones', () => {
		const token = createSession(db, ID, NOW);
		deleteSession(db, token);
		expect(readSession(db, token, NOW)).toBeNull();
		createSession(db, ID, NOW);
		createSession(db, ID, NOW + SESSION_SECONDS + 1);
		expect(count('web_sessions')).toBe(1);
	});

	test('updates a returning member instead of duplicating them', () => {
		upsertMember(db, { ...identity, displayName: 'Renamed' }, NOW + 5);
		expect(count('members')).toBe(1);
		expect(getMember(db, ID)).toEqual({
			discordId: ID,
			username: 'player',
			displayName: 'Renamed',
			avatarHash: 'abc'
		});
	});
});

describe('membership', () => {
	test('caches answers briefly', async () => {
		let clock = 0;
		const fetchMember = vi.fn().mockResolvedValue(true);
		const check = createMembershipChecker({ fetchMember, ttlMs: 1000, now: () => clock });
		expect(await check(ID)).toBe('member');
		expect(await check(ID)).toBe('member');
		expect(fetchMember).toHaveBeenCalledTimes(1);
		clock = 1001;
		fetchMember.mockResolvedValue(false);
		expect(await check(ID)).toBe('not_member');
	});

	test('keeps the last answer when Discord fails, unless a fresh one is required', async () => {
		let clock = 0;
		const fetchMember = vi.fn().mockResolvedValueOnce(true).mockRejectedValue(new Error('down'));
		const check = createMembershipChecker({ fetchMember, ttlMs: 1000, now: () => clock });
		expect(await check('200000000000000002')).toBe('member');
		clock = 5000;
		expect(await check('200000000000000002')).toBe('member');
		expect(await check('200000000000000002', true)).toBe('unknown');
		expect(await check(ID)).toBe('unknown');
	});

	test('treats only an unknown member as not a member', async () => {
		const apiError = (code: number, status: number) =>
			new DiscordAPIError({ code, message: 'x' }, code, status, 'GET', '', {
				body: undefined,
				files: undefined
			});
		const rest = { get: vi.fn().mockResolvedValueOnce({}) };
		const fetchMember = restFetchMember(rest, '1554260744327929987');
		expect(await fetchMember(ID)).toBe(true);
		expect(rest.get).toHaveBeenCalledWith(Routes.guildMember('1554260744327929987', ID));
		rest.get.mockRejectedValueOnce(apiError(10007, 404));
		expect(await fetchMember(ID)).toBe(false);
		for (const failure of [apiError(10004, 404), apiError(50001, 403), new Error('offline')]) {
			rest.get.mockRejectedValueOnce(failure);
			await expect(fetchMember(ID)).rejects.toBe(failure);
		}
	});
});

describe('completeLogin', () => {
	const good = { code: 'the-code', state: 's', expectedState: 's', error: null };
	const deps = (over: Partial<Parameters<typeof completeLogin>[1]> = {}) => ({
		config,
		db,
		membership: vi.fn().mockResolvedValue('member'),
		fetchFn: discord(),
		nowS: NOW,
		log: silentLogger,
		...over
	});

	test('signs a server member in', async () => {
		const options = deps();
		const result = await completeLogin(good, options);
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(readSession(db, result.sessionToken, NOW)?.discordId).toBe(ID);
		expect(getMember(db, ID)?.displayName).toBe('The Player');
		expect(options.membership).toHaveBeenCalledWith(ID, true);
		expect(JSON.stringify(db.prepare('SELECT * FROM members').all())).not.toContain(
			'access-token'
		);
	});

	test.each([
		['cancelled consent', { ...good, code: null, error: 'access_denied' }, 'denied'],
		['missing code', { ...good, code: null }, 'state'],
		['missing state', { ...good, state: null }, 'state'],
		['missing state cookie', { ...good, expectedState: undefined }, 'state'],
		['mismatched state', { ...good, state: 'other' }, 'state'],
		['empty state', { ...good, state: '', expectedState: '' }, 'state']
	])('stores nothing for %s', async (_name, input, reason) => {
		const options = deps();
		expect(await completeLogin(input, options)).toEqual({ ok: false, reason });
		expect(options.fetchFn).not.toHaveBeenCalled();
		expect([count('members'), count('web_sessions')]).toEqual([0, 0]);
	});

	test.each([
		['a rejected code', { fetchFn: discord({ tokenStatus: 400 }) }, 'unavailable'],
		['an identity failure', { fetchFn: discord({ meStatus: 500 }) }, 'unavailable'],
		['a non-member', { membership: vi.fn().mockResolvedValue('not_member') }, 'not_member'],
		['an unverifiable member', { membership: vi.fn().mockResolvedValue('unknown') }, 'unavailable']
	])('stores nothing for %s', async (_name, over, reason) => {
		expect(await completeLogin(good, deps(over))).toEqual({ ok: false, reason });
		expect([count('members'), count('web_sessions')]).toEqual([0, 0]);
	});
});

describe('currentUser', () => {
	const check = (token: string | undefined, answer = 'member') =>
		currentUser(token, {
			db,
			membership: vi.fn().mockResolvedValue(answer),
			nowS: NOW
		});

	test('recognises visitors and stale cookies', async () => {
		expect(await check(undefined)).toEqual({ kind: 'anonymous', stale: false });
		expect(await check('gone')).toEqual({ kind: 'anonymous', stale: true });
	});

	test('returns a signed-in member', async () => {
		upsertMember(db, identity, NOW);
		const token = createSession(db, ID, NOW);
		expect(await check(token)).toMatchObject({
			kind: 'member',
			renewed: false,
			member: { discordId: ID }
		});
	});

	test('ends the session of someone who left, keeping their data for the bot to remove', async () => {
		upsertMember(db, identity, NOW);
		const token = createSession(db, ID, NOW);
		expect(await check(token, 'not_member')).toEqual({ kind: 'left' });
		expect(count('web_sessions')).toBe(0);
		expect(count('members')).toBe(1);
	});

	test('keeps everything when membership cannot be checked', async () => {
		upsertMember(db, identity, NOW);
		const token = createSession(db, ID, NOW);
		expect(await check(token, 'unknown')).toEqual({ kind: 'unverified' });
		expect(count('web_sessions')).toBe(1);
	});
});
