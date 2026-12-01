/** Signing in with Discord in a small window, and hearing back from it. */

/** Invite codes are long, URL-safe and chosen by the server. */
const INVITE = /^[A-Za-z0-9_-]{10,64}$/;
const FAILURES = ['denied', 'state', 'unavailable'] as const;
export type SignInFailure = (typeof FAILURES)[number];

export const SIGN_IN_MESSAGE = 'rionnag:sign-in';
/** The same news by broadcast, for a browser that cut the two windows apart. */
export const SIGN_IN_CHANNEL = 'rionnag-sign-in';

export function signInUrl({ invite, popup = false }: { invite?: string; popup?: boolean }) {
  const params = new URLSearchParams();
  if (invite && INVITE.test(invite)) params.set('invite', invite);
  if (popup) params.set('popup', '1');
  return params.size ? `/auth/login?${params}` : '/auth/login';
}

/** A window of the size Discord's page wants, in the middle of the one that opened it. */
export function popupFeatures(from: { outerWidth: number; outerHeight: number; screenX: number; screenY: number }) {
  const width = Math.min(520, from.outerWidth);
  const height = Math.min(760, from.outerHeight);
  const left = Math.round(from.screenX + (from.outerWidth - width) / 2);
  const top = Math.round(from.screenY + (from.outerHeight - height) / 2);
  return `popup=yes,width=${width},height=${height},left=${left},top=${top}`;
}

export type SignInResult = { ok: true; invite?: string } | { ok: false; error: SignInFailure };

/** What a sign-in report says, when it is one. Anything in it is checked before it is used. */
export function parseSignIn(value: unknown): SignInResult | null {
  const data = value as { type?: unknown; ok?: unknown; invite?: unknown; error?: unknown } | null;
  if (!data || data.type !== SIGN_IN_MESSAGE) return null;
  if (data.ok === true) {
    return typeof data.invite === 'string' && INVITE.test(data.invite) ? { ok: true, invite: data.invite } : { ok: true };
  }
  // Only wording this page already has: anything else is the same as Discord not answering.
  const error = FAILURES.find((known) => known === data.error) ?? 'unavailable';
  return { ok: false, error };
}

/** The same, from a window message: only the window this page opened, from this site. */
export function readSignInMessage(event: MessageEvent, popup: unknown, origin: string): SignInResult | null {
  return event.origin === origin && event.source === popup ? parseSignIn(event.data) : null;
}

/** Where to go once signed in: the invite, which now has someone to put on the team, or home. */
export const afterSignIn = (invite?: string) =>
  invite && INVITE.test(invite) ? `/?invite=${invite}` : '/dashboard';

/** The explanation of each failure, in the app's own words. */
export const FAILURE_TEXT: Record<SignInFailure, string> = {
  denied: 'Discord sign-in was cancelled.',
  state: 'That sign-in link expired. Please try again.',
  unavailable: 'Discord could not complete the sign-in. Please try again in a minute.'
};
