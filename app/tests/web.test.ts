import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { Secret } from '../src/lib/server/config.ts';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { completeLogin, currentUser } from '../src/lib/server/web/login.ts';
import { getMember, upsertMember } from '../src/lib/server/web/members.ts';
import { authorizeUrl, exchangeCode, fetchIdentity } from '../src/lib/server/web/oauth.ts';
import { isInviteCode } from '../src/lib/server/web/security.ts';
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

describe('completeLogin', () => {
	const good = { code: 'the-code', state: 's', expectedState: 's', error: null };
	const deps = (over: Partial<Parameters<typeof completeLogin>[1]> = {}) => ({
		config,
		db,
		fetchFn: discord(),
		nowS: NOW,
		log: silentLogger,
		...over
	});

	test('signs any Discord account in: teams are joined with their invite links', async () => {
		const result = await completeLogin(good, deps());
		expect(result.ok).toBe(true);
		if (!result.ok) return;
		expect(readSession(db, result.sessionToken, NOW)?.discordId).toBe(ID);
		expect(getMember(db, ID)?.displayName).toBe('The Player');
		expect(count('team_members')).toBe(0);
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
		['a rejected code', { fetchFn: discord({ tokenStatus: 400 }) }],
		['an identity failure', { fetchFn: discord({ meStatus: 500 }) }]
	])('stores nothing for %s', async (_name, over) => {
		expect(await completeLogin(good, deps(over))).toEqual({ ok: false, reason: 'unavailable' });
		expect([count('members'), count('web_sessions')]).toEqual([0, 0]);
	});
});

describe('currentUser', () => {
	const check = (token: string | undefined) => currentUser(token, { db, nowS: NOW });

	test('recognises visitors and stale cookies', () => {
		expect(check(undefined)).toEqual({ kind: 'anonymous', stale: false });
		expect(check('gone')).toEqual({ kind: 'anonymous', stale: true });
	});

	test('returns a signed-in member', () => {
		upsertMember(db, identity, NOW);
		const token = createSession(db, ID, NOW);
		expect(check(token)).toMatchObject({
			kind: 'member',
			renewed: false,
			member: { discordId: ID }
		});
	});
});

describe('invite codes', () => {
	test('are only ever short URL-safe text', () => {
		expect(isInviteCode('abcDEF_-12345678')).toBe(true);
		for (const bad of [null, '', 'short', 'a'.repeat(65), 'has space inside', '<script>x</script>']) {
			expect(isInviteCode(bad), String(bad)).toBe(false);
		}
	});
});
