import { redirect } from '@sveltejs/kit';
import { getServices } from '#lib/server/services.ts';
import { authorizeUrl } from '#lib/server/web/oauth.ts';
import { cookieOptions, newState, STATE_COOKIE } from '#lib/server/web/security.ts';
import type { RequestHandler } from './$types';

export const GET: RequestHandler = ({ cookies }) => {
	const { config } = getServices();
	const state = newState();
	cookies.set(STATE_COOKIE, state, cookieOptions(config.publicOrigin, 600, '/auth'));
	redirect(302, authorizeUrl(config, state), { external: ['https://discord.com'] });
};
