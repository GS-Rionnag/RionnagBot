/**
 * The website's HTTP API. It serves data and takes actions; the React frontend draws the pages.
 * Every request passes the same guard: our own origin for changes, then the session cookie.
 */
import { createLogger } from '#lib/server/log.ts';
import { getServices } from '#lib/server/services.ts';
import { createCookies, isHttpError, isRedirect, json } from '#lib/server/web/http.ts';
import { currentUser } from '#lib/server/web/login.ts';
import { cookieOptions, isSameOriginRequest, SESSION_COOKIE } from '#lib/server/web/security.ts';
import { SESSION_SECONDS } from '#lib/server/web/sessions.ts';
import * as auth from './routes/auth.ts';
import * as search from './routes/search.ts';
import * as site from './routes/site.ts';
import * as teams from './routes/teams.ts';
import type { RequestContext, Route } from './types.ts';

const ROUTES: Route[] = [
	{ path: '/api/health', GET: () => json({ ok: true }) },
	{ path: '/api/rivals-search', POST: search.post },
	{ path: '/api/v1/site/**', GET: site.get, POST: site.post },
	{ path: '/api/v1/teams/:guild/scrims', GET: teams.board, POST: teams.act },
	{ path: '/api/v1/teams/:guild/sky', GET: teams.sky },
	{ path: '/auth/login', GET: auth.login },
	{ path: '/auth/callback', GET: auth.callback },
	{ path: '/auth/logout', POST: auth.logout }
];

/** The text of a path segment, as the browser meant it. Null when its escapes are broken. */
function decoded(value: string): string | null {
	try {
		return decodeURIComponent(value);
	} catch {
		return null;
	}
}

/** The named parts of a path that fits the pattern. `**` takes whatever is left, even nothing. */
function match(pattern: string, path: string): Record<string, string> | null {
	const wanted = pattern.split('/');
	const given = path.split('/');
	const params: Record<string, string> = {};
	for (const [index, part] of wanted.entries()) {
		if (part === '**') {
			const rest = given.slice(index).map(decoded);
			// A segment is decoded alone, so an encoded slash cannot make a new segment.
			return rest.includes(null) ? null : { ...params, rest: rest.join('/') };
		}
		const value = given[index];
		if (part.startsWith(':')) {
			const text = value ? decoded(value) : null;
			if (!text) return null;
			params[part.slice(1)] = text;
		} else if (value !== part) return null;
	}
	return wanted.length === given.length ? params : null;
}

function findRoute(path: string) {
	for (const route of ROUTES) {
		const params = match(route.path, path);
		if (params) return { route, params };
	}
}

async function dispatch(context: Omit<RequestContext, 'params'>): Promise<Response> {
	const found = findRoute(context.url.pathname);
	if (!found) return json({ error: 'There is no page here.' }, { status: 404 });
	const { route, params } = found;
	const method = context.request.method === 'HEAD' ? 'GET' : context.request.method;
	const handler = method === 'GET' ? route.GET : method === 'POST' ? route.POST : undefined;
	if (!handler) {
		const allow = [route.GET && 'GET', route.POST && 'POST'].filter(Boolean).join(', ');
		return json({ error: 'That is not allowed here.' }, { status: 405, headers: { allow } });
	}
	return handler({ ...context, params });
}

export function createApi() {
	const errors = createLogger('web');
	return async function handle(request: Request): Promise<Response> {
		const cookies = createCookies(request.headers.get('cookie'));
		let response: Response;
		try {
			const { config, db } = getServices();
			if (!isSameOriginRequest(request.method, request.headers.get('origin'), config.publicOrigin)) {
				response = json({ error: 'Cross-site requests are not allowed.' }, { status: 403 });
			} else {
				const token = cookies.get(SESSION_COOKIE);
				const user = currentUser(token, { db, nowS: Math.floor(Date.now() / 1000) });
				const cookie = (maxAge: number) => cookieOptions(config.publicOrigin, maxAge);
				if (token && user.kind === 'member' && user.renewed) {
					cookies.set(SESSION_COOKIE, token, cookie(SESSION_SECONDS));
				}
				if (user.kind === 'anonymous' && user.stale) cookies.delete(SESSION_COOKIE, cookie(0));
				response = await dispatch({
					request,
					url: new URL(request.url),
					locals: { user: user.kind === 'member' ? user.member : null },
					cookies
				});
			}
		} catch (thrown) {
			if (isRedirect(thrown)) {
				response = new Response(null, { status: thrown.status, headers: { location: thrown.location } });
			} else if (isHttpError(thrown)) {
				response = json({ error: thrown.message }, { status: thrown.status });
			} else {
				// Only the kind of failure: the error may carry private data.
				errors.error('Request failed', thrown);
				response = json({ error: 'Something went wrong. Please try again.' }, { status: 500 });
			}
		}
		const headers = response.headers;
		for (const cookie of cookies.headers()) headers.append('set-cookie', cookie);
		headers.set('cache-control', 'private, no-store');
		headers.set('x-content-type-options', 'nosniff');
		headers.set('x-frame-options', 'DENY');
		headers.set('referrer-policy', 'strict-origin-when-cross-origin');
		headers.set('content-security-policy', "default-src 'none'; frame-ancestors 'none'");
		return response;
	};
}
