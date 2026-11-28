/** The route handlers as SvelteKit calls them: redirects, cookies and the request guard. */
import { isRedirect } from '@sveltejs/kit';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { handle, handleError } from '../src/hooks.server.ts';
import { getServices, startServices } from '../src/lib/server/services.ts';
import { upsertMember } from '../src/lib/server/web/members.ts';
import { createSession, readSession } from '../src/lib/server/web/sessions.ts';
import { GET as callback } from '../src/routes/auth/callback/+server.ts';
import { GET as login } from '../src/routes/auth/login/+server.ts';
import { POST as logout } from '../src/routes/auth/logout/+server.ts';
import { silentLogger } from './helpers.ts';

const ORIGIN = 'http://localhost:8100';
let root: string;

beforeAll(async () => {
	root = mkdtempSync(join(tmpdir(), 'esports-routes-'));
	mkdirSync(join(root, 'app'));
	const envFile = join(root, 'app', 'esports.env');
	writeFileSync(
		envFile,
		`DISCORD_TOKEN=fake-token\nDISCORD_CLIENT_ID=111111111111111111\n` +
			`DISCORD_CLIENT_SECRET=fake-secret\nPUBLIC_ORIGIN=${ORIGIN}\n`
	);
	await startServices({
		dev: false,
		env: { ESPORTS_ENV_FILE: envFile, ESPORTS_ROOT: root },
		log: silentLogger
	});
});
afterAll(async () => {
	await getServices().shutdown();
	rmSync(root, { recursive: true, force: true });
});

function cookieJar(initial: Record<string, string> = {}) {
	const values = new Map(Object.entries(initial));
	return {
		values,
		get: vi.fn((name: string) => values.get(name)),
		set: vi.fn<(name: string, value: string, options: object) => void>((name, value) => {
			values.set(name, value);
		}),
		delete: vi.fn<(name: string, options: object) => void>((name) => {
			values.delete(name);
		})
	};
}

async function redirected(run: () => unknown) {
	try {
		await run();
	} catch (thrown) {
		if (isRedirect(thrown)) return { status: thrown.status, location: thrown.location };
		throw thrown;
	}
	throw new Error('expected a redirect');
}

const call = (handler: unknown, event: object) =>
	(handler as (event: object) => unknown)(event);

describe('login routes', () => {
	test('send the visitor to Discord with a matching state cookie', async () => {
		const cookies = cookieJar();
		const start = new URL(`${ORIGIN}/auth/login`);
		const result = await redirected(() => call(login, { cookies, url: start }));
		expect(result.status).toBe(302);
		const url = new URL(result.location);
		expect(url.origin).toBe('https://discord.com');
		expect(url.searchParams.get('state')).toBe(cookies.values.get('esports_oauth_state'));
		expect(cookies.set.mock.calls[0][2]).toMatchObject({
			path: '/auth',
			httpOnly: true,
			maxAge: 600
		});
	});

	test('carry an invite through the round trip to Discord', async () => {
		const cookies = cookieJar();
		const code = 'abcdefghij123456';
		const sent = await redirected(() =>
			call(login, { cookies, url: new URL(`${ORIGIN}/auth/login?invite=${code}`) })
		);
		expect(new URL(sent.location).origin).toBe('https://discord.com');
		expect(sent.location).not.toContain(code);
		expect(cookies.values.get('esports_invite')).toBe(code);

		vi.stubGlobal('fetch', async (input: string) =>
			String(input).endsWith('/oauth2/token')
				? Response.json({ access_token: 'token' })
				: Response.json({ id: '100000000000000007', username: 'new' })
		);
		try {
			const state = cookies.values.get('esports_oauth_state')!;
			const url = new URL(`${ORIGIN}/auth/callback?code=x&state=${state}`);
			expect((await redirected(() => call(callback, { cookies, url }))).location).toBe(
				`/?invite=${code}`
			);
		} finally {
			vi.unstubAllGlobals();
		}
		expect([...cookies.values.keys()]).toEqual(['esports_session']);
	});

	test('forget an old invite, and ignore one that is not a code', async () => {
		for (const query of ['', '?invite=%2F%2Fevil.example']) {
			const cookies = cookieJar({ esports_invite: 'abcdefghij123456' });
			await redirected(() =>
				call(login, { cookies, url: new URL(`${ORIGIN}/auth/login${query}`) })
			);
			expect(cookies.values.has('esports_invite')).toBe(false);
		}
	});

	test('keep the invite when sign-in fails, so it can be tried again', async () => {
		const cookies = cookieJar({
			esports_oauth_state: 'expected',
			esports_invite: 'abcdefghij123456'
		});
		const url = new URL(`${ORIGIN}/auth/callback?error=access_denied&state=expected`);
		expect((await redirected(() => call(callback, { cookies, url }))).location).toBe(
			'/?error=denied&invite=abcdefghij123456'
		);
		expect(cookies.values.size).toBe(0);
	});

	test('return a bad callback to the start page and spend the state cookie', async () => {
		const cookies = cookieJar({ esports_oauth_state: 'expected' });
		const url = new URL(`${ORIGIN}/auth/callback?code=x&state=forged`);
		expect(await redirected(() => call(callback, { cookies, url }))).toEqual({
			status: 303,
			location: '/?error=state'
		});
		expect(cookies.values.size).toBe(0);
	});

	test('log out on request', async () => {
		const { db } = getServices();
		upsertMember(
			db,
			{ id: '100000000000000001', username: 'p', displayName: 'P', avatar: null },
			1
		);
		const nowS = Math.floor(Date.now() / 1000);
		const token = createSession(db, '100000000000000001', nowS);
		const cookies = cookieJar({ esports_session: token });
		expect((await redirected(() => call(logout, { cookies }))).location).toBe('/');
		expect(readSession(db, token, nowS)).toBeNull();
		expect(cookies.values.size).toBe(0);
	});
});

describe('error reporting', () => {
	test('logs a failed request without dumping what the error carries', async () => {
		const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
		const console_ = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			const error = Object.assign(new Error('lookup failed'), {
				requestBody: { json: 'private-member-answer' }
			});
			await call(handleError, { kind: 'unknown', error, event: {} });
			await call(handleError, {
				kind: 'framework',
				error: { status: 404, message: 'Not Found' },
				event: {}
			});
			const output = [...write.mock.calls, ...console_.mock.calls].join('\n');
			expect(output).toContain('Request failed | Error');
			expect(output).not.toContain('private-member-answer');
			expect(output).not.toContain('Not Found');
		} finally {
			write.mockRestore();
			console_.mockRestore();
		}
	});
});

describe('request guard', () => {
	const event = (method: string, origin: string | null, cookies = cookieJar()) => ({
		request: new Request(`${ORIGIN}/`, { method, headers: origin ? { origin } : {} }),
		cookies,
		locals: {} as App.Locals
	});
	const resolve = vi.fn(async () => new Response('page'));

	test('blocks changes from other origins before the route runs', async () => {
		resolve.mockClear();
		const response = (await call(handle, {
			event: event('POST', 'https://evil.example'),
			resolve
		})) as Response;
		expect(response.status).toBe(403);
		expect(resolve).not.toHaveBeenCalled();
	});

	test('clears a dead login cookie and adds protective headers', async () => {
		const cookies = cookieJar({ esports_session: 'gone' });
		const value = event('GET', null, cookies);
		const response = (await call(handle, { event: value, resolve })) as Response;
		expect(value.locals).toEqual({ user: null });
		expect(cookies.values.size).toBe(0);
		expect(response.headers.get('x-content-type-options')).toBe('nosniff');
		expect(response.headers.get('cache-control')).toBe('private, no-store');
	});
});
