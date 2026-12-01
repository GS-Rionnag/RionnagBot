/**
 * CSRF: cookies are SameSite=Lax, every request that can change data must carry our own
 * Origin (SvelteKit's form check runs on top), and the login flow uses a one-time state.
 */
import { randomBytes, timingSafeEqual } from 'node:crypto';

export const SESSION_COOKIE = 'esports_session';
export const STATE_COOKIE = 'esports_oauth_state';
/** The invite being followed, kept while the visitor is at Discord. */
export const INVITE_COOKIE = 'esports_invite';
/** The sign-in is in a small window, which ends on a page that tells the window that opened it. */
export const POPUP_COOKIE = 'esports_popup';
/** This browser has been signed in by someone on a team, so it is offered "Sign in". */
export const RETURNING_COOKIE = 'esports_returning';
export const RETURNING_SECONDS = 365 * 86400;

export const isInviteCode = (value: string | null | undefined): value is string =>
	typeof value === 'string' && /^[A-Za-z0-9_-]{10,64}$/.test(value);

const READS = new Set(['GET', 'HEAD', 'OPTIONS']);

export function isSameOriginRequest(
	method: string,
	originHeader: string | null,
	publicOrigin: string
): boolean {
	return READS.has(method) || originHeader === publicOrigin;
}

export function cookieOptions(publicOrigin: string, maxAge: number, path = '/') {
	return {
		path,
		httpOnly: true,
		sameSite: 'lax' as const,
		secure: publicOrigin.startsWith('https:'),
		maxAge
	};
}

export const newState = (): string => randomBytes(24).toString('base64url');

export function sameValue(a: string, b: string): boolean {
	const left = Buffer.from(a);
	const right = Buffer.from(b);
	return left.length === right.length && timingSafeEqual(left, right);
}
