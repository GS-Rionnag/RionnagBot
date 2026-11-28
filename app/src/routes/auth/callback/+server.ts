import { redirect } from '@sveltejs/kit';
import { getServices } from '#lib/server/services.ts';
import { completeLogin } from '#lib/server/web/login.ts';
import {
	cookieOptions,
	INVITE_COOKIE,
	isInviteCode,
	SESSION_COOKIE,
	STATE_COOKIE
} from '#lib/server/web/security.ts';
import { SESSION_SECONDS } from '#lib/server/web/sessions.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = async ({ cookies, url }) => {
	const { config, db, log } = getServices();
	const expectedState = cookies.get(STATE_COOKIE);
	const invite = cookies.get(INVITE_COOKIE);
	for (const name of [STATE_COOKIE, INVITE_COOKIE]) {
		cookies.delete(name, cookieOptions(config.publicOrigin, 0, '/auth'));
	}
	const result = await completeLogin(
		{
			code: url.searchParams.get('code'),
			state: url.searchParams.get('state'),
			expectedState,
			error: url.searchParams.get('error')
		},
		{ config, db, log, nowS: Math.floor(Date.now() / 1000) }
	);
	const query = new URLSearchParams(result.ok ? {} : { error: result.reason });
	if (isInviteCode(invite)) query.set('invite', invite);
	if (!result.ok) redirect(303, `/?${query}`);
	cookies.set(
		SESSION_COOKIE,
		result.sessionToken,
		cookieOptions(config.publicOrigin, SESSION_SECONDS)
	);
	// Back to the invite link, which now has a signed-in person to put on the team.
	redirect(303, query.size ? `/?${query}` : '/dashboard');
};
