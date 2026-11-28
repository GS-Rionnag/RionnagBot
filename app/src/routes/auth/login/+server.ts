import { redirect } from '@sveltejs/kit';
import { getServices } from '#lib/server/services.ts';
import { authorizeUrl } from '#lib/server/web/oauth.ts';
import {
	cookieOptions,
	INVITE_COOKIE,
	isInviteCode,
	newState,
	STATE_COOKIE
} from '#lib/server/web/security.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ cookies, url }) => {
	const { config } = getServices();
	const state = newState();
	const brief = cookieOptions(config.publicOrigin, 600, '/auth');
	cookies.set(STATE_COOKIE, state, brief);
	const invite = url.searchParams.get('invite');
	if (isInviteCode(invite)) cookies.set(INVITE_COOKIE, invite, brief);
	else cookies.delete(INVITE_COOKIE, cookieOptions(config.publicOrigin, 0, '/auth'));
	redirect(302, authorizeUrl(config, state), { external: ['https://discord.com'] });
};
