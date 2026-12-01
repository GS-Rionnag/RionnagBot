/** Discord sign-in and sign-out. */
import { getServices } from '#lib/server/services.ts';
import { redirect } from '#lib/server/web/http.ts';
import { completeLogin } from '#lib/server/web/login.ts';
import { authorizeUrl } from '#lib/server/web/oauth.ts';
import {
	cookieOptions,
	INVITE_COOKIE,
	isInviteCode,
	newState,
	SESSION_COOKIE,
	STATE_COOKIE
} from '#lib/server/web/security.ts';
import { deleteSession, SESSION_SECONDS } from '#lib/server/web/sessions.ts';
import type { RequestContext } from '../types.ts';

export function login({ cookies, url }: RequestContext): never {
	const { config } = getServices();
	const state = newState();
	const brief = cookieOptions(config.publicOrigin, 600, '/auth');
	cookies.set(STATE_COOKIE, state, brief);
	const invite = url.searchParams.get('invite');
	if (isInviteCode(invite)) cookies.set(INVITE_COOKIE, invite, brief);
	else cookies.delete(INVITE_COOKIE, cookieOptions(config.publicOrigin, 0, '/auth'));
	redirect(302, authorizeUrl(config, state));
}

export async function callback({ cookies, url }: RequestContext): Promise<never> {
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
}

export function logout({ cookies }: RequestContext): never {
	const { config, db } = getServices();
	const token = cookies.get(SESSION_COOKIE);
	if (token) deleteSession(db, token);
	cookies.delete(SESSION_COOKIE, cookieOptions(config.publicOrigin, 0));
	redirect(303, '/');
}
