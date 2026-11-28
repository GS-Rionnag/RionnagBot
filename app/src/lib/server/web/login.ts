/**
 * Discord sign-in. Any Discord account may sign in: what it can see depends on the teams it has
 * joined through their invite links.
 */
import type { Config } from '../config.ts';
import type { Db } from '../db/index.ts';
import type { Logger } from '../log.ts';
import { getMember, upsertMember, type Member } from './members.ts';
import { exchangeCode, fetchIdentity } from './oauth.ts';
import { sameValue } from './security.ts';
import { createSession, readSession } from './sessions.ts';

export type LoginFailure = 'denied' | 'state' | 'unavailable';

export async function completeLogin(
	input: {
		code: string | null;
		state: string | null;
		expectedState: string | undefined;
		error: string | null;
	},
	deps: {
		config: Pick<Config, 'clientId' | 'clientSecret' | 'publicOrigin'>;
		db: Db;
		log: Logger;
		nowS: number;
		fetchFn?: typeof fetch;
	}
): Promise<{ ok: true; sessionToken: string } | { ok: false; reason: LoginFailure }> {
	const failed = (reason: LoginFailure) => ({ ok: false as const, reason });
	if (input.error) return failed('denied');
	const { code, state, expectedState } = input;
	if (!code || !state || !expectedState || !sameValue(state, expectedState)) {
		return failed('state');
	}
	let identity;
	try {
		const accessToken = await exchangeCode(deps.config, code, deps.fetchFn);
		identity = await fetchIdentity(accessToken, deps.fetchFn);
	} catch (error) {
		deps.log.warn('Discord login failed', error);
		return failed('unavailable');
	}
	upsertMember(deps.db, identity, deps.nowS);
	return { ok: true, sessionToken: createSession(deps.db, identity.id, deps.nowS) };
}

export type CurrentUser =
	| { kind: 'anonymous'; stale: boolean }
	| { kind: 'member'; member: Member; renewed: boolean };

/** Who is behind this cookie? */
export function currentUser(
	token: string | undefined,
	deps: { db: Db; nowS: number }
): CurrentUser {
	if (!token) return { kind: 'anonymous', stale: false };
	const session = readSession(deps.db, token, deps.nowS);
	if (!session) return { kind: 'anonymous', stale: true };
	const member = getMember(deps.db, session.discordId);
	if (!member) return { kind: 'anonymous', stale: true };
	return { kind: 'member', member, renewed: session.renewed };
}
