/** The HTTP API as a browser reaches it: routing, the session cookie and the request guard. */
import { request as httpRequest } from 'node:http';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createApi } from '../src/api/app.ts';
import { createApiServer } from '../src/api/server.ts';
import { createSession, readSession } from '../src/lib/server/web/sessions.ts';
import { GUILD, ME, ORIGIN, OTHER_GUILD, startSite, type Site } from './site-harness.ts';

let site: Site;
let api: ReturnType<typeof createApi>;

beforeEach(async () => {
	site = await startSite();
	api = createApi();
});
afterEach(() => site.stop());

const now = () => Math.floor(Date.now() / 1000);
const signedInCookie = () => `esports_session=${createSession(site.services.db, ME, now())}`;

function send(path: string, init: RequestInit & { cookie?: string; origin?: string | null } = {}) {
	const { cookie, origin = ORIGIN, headers, ...rest } = init;
	const all = new Headers(headers);
	if (cookie) all.set('cookie', cookie);
	if (origin && rest.method && rest.method !== 'GET') all.set('origin', origin);
	return api(new Request(new URL(path, ORIGIN), { ...rest, headers: all }));
}

const cookiesOf = (response: Response) => response.headers.getSetCookie();

describe('every response', () => {
	test('is private, unsniffable and cannot be framed', async () => {
		for (const path of ['/api/health', '/api/v1/site/dashboard', '/nowhere']) {
			const response = await send(path);
			expect(response.headers.get('cache-control'), path).toBe('private, no-store');
			expect(response.headers.get('x-content-type-options'), path).toBe('nosniff');
			expect(response.headers.get('x-frame-options'), path).toBe('DENY');
			expect(response.headers.get('referrer-policy'), path).toBe('strict-origin-when-cross-origin');
		}
	});
});

describe('routing', () => {
	test('answers the health check', async () => {
		const response = await send('/api/health');
		expect(response.status).toBe(200);
		expect(await response.json()).toEqual({ ok: true });
	});

	test.each(['/', '/dashboard', '/api', '/api/v1/teams/1', '/api/v1/teams//scrims', '/auth/nothing'])(
		'has no page at %s',
		async (path) => {
			const response = await send(path);
			expect(response.status).toBe(404);
			expect(await response.json()).toEqual({ error: expect.any(String) });
		}
	);

	test('refuses a method a route does not take', async () => {
		const response = await send('/auth/logout');
		expect(response.status).toBe(405);
		expect(response.headers.get('allow')).toBe('POST');
	});
});

describe('who is asking', () => {
	test('is read from the session cookie', async () => {
		const anonymous = await send('/api/v1/site/dashboard');
		expect(await anonymous.json()).toEqual({ redirect: '/' });
		const member = await send('/api/v1/site/dashboard', { cookie: signedInCookie() });
		expect(await member.json()).toMatchObject({
			layout: { user: { displayName: 'Pat' } },
			page: { name: 'Pat' }
		});
	});

	test('a dead session cookie is cleared', async () => {
		const response = await send('/api/v1/site', { cookie: 'esports_session=gone' });
		expect(cookiesOf(response).some((value) => /^esports_session=;.*Max-Age=0/.test(value))).toBe(true);
	});

	test('the board refuses visitors and other teams', async () => {
		expect((await send(`/api/v1/teams/${GUILD}/scrims`)).status).toBe(401);
		const cookie = signedInCookie();
		expect((await send(`/api/v1/teams/${GUILD}/scrims`, { cookie })).status).toBe(404);
		await site.services.teams.sync.join(GUILD, ME);
		const own = await send(`/api/v1/teams/${GUILD}/scrims`, { cookie });
		expect(own.status).toBe(200);
		expect(await own.json()).toMatchObject({ gameKey: 'marvel-rivals', canJoin: false });
		expect((await send(`/api/v1/teams/${OTHER_GUILD}/scrims`, { cookie })).status).toBe(404);
	});
});

describe('changes', () => {
	const form = () => ({ method: 'POST', body: new URLSearchParams({ intent: 'shout' }) });

	test.each([['another site', 'https://evil.example'], ['no origin', null]])(
		'from %s are blocked before the route runs',
		async (_name, origin) => {
			const response = await send('/auth/logout', {
				method: 'POST', cookie: signedInCookie(), origin
			});
			expect(response.status).toBe(403);
			expect(site.services.db.prepare('SELECT COUNT(*) FROM web_sessions').pluck().get()).toBe(1);
		}
	);

	test('signing out ends the session and goes home', async () => {
		const token = createSession(site.services.db, ME, now());
		const response = await send('/auth/logout', { method: 'POST', cookie: `esports_session=${token}` });
		expect(response.status).toBe(303);
		expect(response.headers.get('location')).toBe('/');
		expect(readSession(site.services.db, token, now())).toBeNull();
		expect(cookiesOf(response).join()).toMatch(/esports_session=;/);
	});

	test('board actions keep their status and message', async () => {
		await site.services.teams.sync.join(GUILD, ME);
		const response = await send(`/api/v1/teams/${GUILD}/scrims`, { ...form(), cookie: signedInCookie() });
		expect(response.status).toBe(400);
		expect(await response.json()).toMatchObject({ data: { message: expect.any(String) } });
	});

	test('named page actions run, and unknown ones do not', async () => {
		await site.services.teams.sync.join(GUILD, ME);
		const cookie = signedInCookie();
		const post = (path: string, fields: Record<string, string>) =>
			send(path, { method: 'POST', cookie, body: new URLSearchParams(fields) });
		expect((await post('/api/v1/site/account?action=constructor', {})).status).toBe(404);
		expect((await post('/api/v1/site/account?action=delete', {})).status).toBe(400);
		const left = await post('/api/v1/site/account?action=leave', { guild: GUILD });
		expect(await left.json()).toEqual({ redirect: '/account?left=1' });
	});

	test('cookies a page sets reach the browser', async () => {
		await site.services.teams.sync.join(GUILD, ME);
		const response = await send('/api/v1/site/dashboard', { cookie: signedInCookie() });
		expect(cookiesOf(response).join()).toMatch(/esports_returning=1;.*HttpOnly/);
	});
});

describe('signing in', () => {
	test('sends the visitor to Discord with a matching state cookie', async () => {
		const response = await send('/auth/login');
		expect(response.status).toBe(302);
		const location = new URL(response.headers.get('location')!);
		expect(location.origin).toBe('https://discord.com');
		const state = cookiesOf(response).find((value) => value.startsWith('esports_oauth_state='))!;
		expect(state).toContain(`esports_oauth_state=${location.searchParams.get('state')};`);
		expect(state).toMatch(/Path=\/auth/);
		expect(state).toMatch(/Max-Age=600/);
		expect(state).toMatch(/HttpOnly/);
		expect(state).toMatch(/SameSite=Lax/);
		// The test origin is plain http on localhost, where a Secure cookie would never be sent.
		expect(state).not.toMatch(/Secure/);
	});
});

describe('account search', () => {
	const search = (cookie?: string) =>
		send('/api/rivals-search', {
			method: 'POST', cookie, headers: { 'content-type': 'application/json' },
			body: JSON.stringify({ username: 'Player' })
		});

	test('is for signed-in members of a team', async () => {
		expect((await search()).status).toBe(401);
		const cookie = signedInCookie();
		expect((await search(cookie)).status).toBe(403);
		await site.services.teams.sync.join(GUILD, ME);
		const response = await search(cookie);
		expect(await response.json()).toEqual({
			players: [{ uid: '555', name: 'Player', token: expect.any(String) }]
		});
	});
});

describe('route parameters', () => {
	test('are decoded, and a broken escape is just a page that is not there', async () => {
		await site.services.teams.sync.join(GUILD, ME);
		const cookie = signedInCookie();
		const encoded = [...GUILD].map((digit) => `%${digit.charCodeAt(0).toString(16)}`).join('');
		expect((await send(`/api/v1/teams/${encoded}/sky`, { cookie })).status).toBe(200);
		expect((await send('/api/v1/teams/%E0%A4%A/sky', { cookie })).status).toBe(404);
	});
});

describe('a request that fails', () => {
	test('is logged without what the error carries, and says nothing about it', async () => {
		const write = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
		const console_ = vi.spyOn(console, 'error').mockImplementation(() => {});
		try {
			site.services.rivals = async () => {
				throw Object.assign(new Error('lookup failed'), { requestBody: 'private-member-answer' });
			};
			await site.services.teams.sync.join(GUILD, ME);
			const response = await send('/api/rivals-search', {
				method: 'POST', cookie: signedInCookie(), body: '{"username":"x"}'
			});
			expect(response.status).toBe(500);
			expect(await response.text()).not.toContain('lookup failed');
			const output = [...write.mock.calls, ...console_.mock.calls].join('\n');
			expect(output).toContain('Request failed | Error');
			expect(output).not.toContain('private-member-answer');
		} finally {
			write.mockRestore();
			console_.mockRestore();
		}
	});
});

describe('the HTTP server', () => {
	async function listening(run: (port: number) => Promise<void>) {
		const server = createApiServer(api, ORIGIN);
		await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
		try {
			await run((server.address() as { port: number }).port);
		} finally {
			await new Promise<void>((resolve) => server.close(() => resolve()));
		}
	}

	function raw(port: number, path: string, options: { method?: string; headers?: Record<string, string>; body?: string } = {}) {
		return new Promise<{ status: number; headers: Record<string, string | string[] | undefined>; text: string }>((resolve, reject) => {
			const request = httpRequest({ port, host: '127.0.0.1', path, method: options.method, headers: options.headers }, (response) => {
				let text = '';
				response.setEncoding('utf8');
				response.on('data', (chunk) => (text += chunk));
				response.on('end', () => resolve({ status: response.statusCode!, headers: response.headers, text }));
			});
			request.on('error', reject);
			request.end(options.body);
		});
	}

	test('serves requests, with each cookie in its own header', async () => {
		await listening(async (port) => {
			const response = await raw(port, '/auth/login?invite=abcdefghij123456');
			expect(response.status).toBe(302);
			expect(response.headers['set-cookie']).toHaveLength(3);
		});
	});

	test('reads the public origin, whatever Host or protocol-relative path says', async () => {
		await listening(async (port) => {
			const response = await raw(port, '//evil.example/api/health', { headers: { host: 'evil.example' } });
			expect(response.status).toBe(404);
		});
	});

	test('refuses a body that is too large, as soon as its size is declared', async () => {
		await listening(async (port) => {
			// Only the declared size is sent: the server must not wait for what it will refuse.
			const response = await raw(port, '/api/rivals-search', {
				method: 'POST', headers: { origin: ORIGIN, 'content-length': '600000' }, body: 'x'
			});
			expect(response.status).toBe(413);
		});
	});
});
