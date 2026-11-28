import { redirect } from '@sveltejs/kit';
import { getServices } from '#lib/server/services.ts';
import { cookieOptions, SESSION_COOKIE } from '#lib/server/web/security.ts';
import { deleteSession } from '#lib/server/web/sessions.ts';
import type { RequestHandler } from './$types';

export const POST: RequestHandler = ({ cookies }) => {
	const { config, db } = getServices();
	const token = cookies.get(SESSION_COOKIE);
	if (token) deleteSession(db, token);
	cookies.delete(SESSION_COOKIE, cookieOptions(config.publicOrigin, 0));
	redirect(303, '/');
};
