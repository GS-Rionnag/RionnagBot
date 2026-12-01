import { building, dev } from '$app/env';
import type { Handle, HandleServerError, ServerInit } from '@sveltejs/kit/hooks';
import { createLogger } from '#lib/server/log.ts';
import { exitWithServices, getServices, startServices } from '#lib/server/services.ts';
import { privateJson } from '#lib/server/web/json-api.ts';
import { currentUser } from '#lib/server/web/login.ts';
import {
	cookieOptions,
	isSameOriginRequest,
	SESSION_COOKIE
} from '#lib/server/web/security.ts';
import { SESSION_SECONDS } from '#lib/server/web/sessions.ts';

export const init: ServerInit = async () => {
	if (building) return;
	// Listen first, so a stop request during a slow startup is not lost.
	if (!dev) exitWithServices();
	await startServices({ dev, role: 'api' });
};

const errors = createLogger('web');

/** SvelteKit's default prints whole error objects, which can carry private data. */
export const handleError: HandleServerError = ({ kind, error }) => {
	if (kind === 'unknown') errors.error('Request failed', error);
};

export const handle: Handle = async ({ event, resolve }) => {
	const { config, db } = getServices();
	const { method, headers } = event.request;
	if (!isSameOriginRequest(method, headers.get('origin'), config.publicOrigin)) {
		if (new URL(event.request.url).pathname.startsWith('/api/v1/')) {
			return privateJson({ error: 'Cross-site requests are not allowed.' }, 403);
		}
		return new Response('Cross-site requests are not allowed.', { status: 403 });
	}

	const token = event.cookies.get(SESSION_COOKIE);
	const user = currentUser(token, { db, nowS: Math.floor(Date.now() / 1000) });
	const cookie = (maxAge: number) => cookieOptions(config.publicOrigin, maxAge);
	if (token && user.kind === 'member' && user.renewed) {
		event.cookies.set(SESSION_COOKIE, token, cookie(SESSION_SECONDS));
	}
	if (user.kind === 'anonymous' && user.stale) {
		event.cookies.delete(SESSION_COOKIE, cookie(0));
	}
	event.locals.user = user.kind === 'member' ? user.member : null;

	const response = await resolve(event);
	response.headers.set('x-content-type-options', 'nosniff');
	response.headers.set('x-frame-options', 'DENY');
	response.headers.set('referrer-policy', 'strict-origin-when-cross-origin');
	if (token) response.headers.set('cache-control', 'private, no-store');
	return response;
};
