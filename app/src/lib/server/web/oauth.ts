/** Discord login with the identify scope. Access tokens are used once and dropped. */
import type { Config } from '../config.ts';

export interface Identity {
	id: string;
	username: string;
	displayName: string;
	avatar: string | null;
}

type ClientConfig = Pick<Config, 'clientId' | 'clientSecret' | 'publicOrigin'>;

const API = 'https://discord.com/api/v10';
const TIMEOUT_MS = 10_000;

export const redirectUri = (config: Pick<Config, 'publicOrigin'>) =>
	`${config.publicOrigin}/auth/callback`;

export function authorizeUrl(
	config: Pick<Config, 'clientId' | 'publicOrigin'>,
	state: string
): string {
	const url = new URL('https://discord.com/oauth2/authorize');
	url.search = new URLSearchParams({
		client_id: config.clientId,
		response_type: 'code',
		scope: 'identify',
		redirect_uri: redirectUri(config),
		state
	}).toString();
	return url.toString();
}

export async function exchangeCode(
	config: ClientConfig,
	code: string,
	fetchFn: typeof fetch = fetch
): Promise<string> {
	const response = await fetchFn(`${API}/oauth2/token`, {
		method: 'POST',
		body: new URLSearchParams({
			client_id: config.clientId,
			client_secret: config.clientSecret.reveal(),
			grant_type: 'authorization_code',
			code,
			redirect_uri: redirectUri(config)
		}),
		signal: AbortSignal.timeout(TIMEOUT_MS)
	});
	// Status only: response bodies and the request carry secrets.
	if (!response.ok) throw new Error(`Discord token exchange failed (${response.status})`);
	const { access_token } = (await response.json()) as { access_token?: unknown };
	if (typeof access_token !== 'string') throw new Error('Discord returned no access token');
	return access_token;
}

export async function fetchIdentity(
	accessToken: string,
	fetchFn: typeof fetch = fetch
): Promise<Identity> {
	const response = await fetchFn(`${API}/users/@me`, {
		headers: { authorization: `Bearer ${accessToken}` },
		signal: AbortSignal.timeout(TIMEOUT_MS)
	});
	if (!response.ok) throw new Error(`Discord identity request failed (${response.status})`);
	const user = (await response.json()) as Record<string, unknown>;
	const { id, username, global_name: globalName, avatar } = user;
	if (typeof id !== 'string' || !/^\d{17,20}$/.test(id) || typeof username !== 'string') {
		throw new Error('Discord returned an unexpected identity');
	}
	return {
		id,
		username,
		displayName: typeof globalName === 'string' && globalName ? globalName : username,
		avatar: typeof avatar === 'string' ? avatar : null
	};
}
