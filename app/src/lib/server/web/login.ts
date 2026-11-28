import type { Config } from '../config.ts';
import type { Db } from '../db/index.ts';
import type { Logger } from '../log.ts';
import { getMember, upsertMember, type Member } from './members.ts';
import type { MembershipChecker } from './membership.ts';
import { exchangeCode, fetchIdentity } from './oauth.ts';
import { sameValue } from './security.ts';
import { createSession, deleteSession, readSession } from './sessions.ts';

export type LoginFailure = 'denied' | 'state' | 'not_member' | 'unavailable';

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
		membership: MembershipChecker;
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
	const answer = await deps.membership(identity.id, true);
	if (answer !== 'member') return failed(answer === 'unknown' ? 'unavailable' : 'not_member');
	upsertMember(deps.db, identity, deps.nowS);
	return { ok: true, sessionToken: createSession(deps.db, identity.id, deps.nowS) };
}

export type CurrentUser =
	| { kind: 'anonymous'; stale: boolean }
	| { kind: 'left' }
	| { kind: 'unverified' }
	| { kind: 'member'; member: Member; renewed: boolean };

/** Who is behind this cookie, and are they still in the server? */
export async function currentUser(
	token: string | undefined,
	deps: { db: Db; membership: MembershipChecker; nowS: number }
): Promise<CurrentUser> {
	if (!token) return { kind: 'anonymous', stale: false };
	const session = readSession(deps.db, token, deps.nowS);
	if (!session) return { kind: 'anonymous', stale: true };
	const answer = await deps.membership(session.discordId);
	if (answer === 'unknown') return { kind: 'unverified' };
	if (answer === 'not_member') {
		// Only the login ends here. Removing site data on leave is the bot's job.
		deleteSession(deps.db, token);
		return { kind: 'left' };
	}
	const member = getMember(deps.db, session.discordId);
	if (!member) return { kind: 'anonymous', stale: true };
	return { kind: 'member', member, renewed: session.renewed };
}
