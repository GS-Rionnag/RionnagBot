import { redirect } from '@sveltejs/kit';
import { getServices } from '#lib/server/services.ts';
import { completeLogin } from '#lib/server/web/login.ts';
import { cookieOptions, SESSION_COOKIE, STATE_COOKIE } from '#lib/server/web/security.ts';
import { SESSION_SECONDS } from '#lib/server/web/sessions.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ cookies, url }) => {
	const { config, db, membership, log } = getServices();
	const expectedState = cookies.get(STATE_COOKIE);
	cookies.delete(STATE_COOKIE, cookieOptions(config.publicOrigin, 0, '/auth'));
	const result = await completeLogin(
		{
			code: url.searchParams.get('code'),
			state: url.searchParams.get('state'),
			expectedState,
			error: url.searchParams.get('error')
		},
		{ config, db, membership, log, nowS: Math.floor(Date.now() / 1000) }
	);
	if (!result.ok) redirect(303, `/?error=${result.reason}`);
	cookies.set(
		SESSION_COOKIE,
		result.sessionToken,
		cookieOptions(config.publicOrigin, SESSION_SECONDS)
	);
	redirect(303, '/dashboard');
};
