/** Looking up a player's Marvel Rivals account through the sidecar. */
import { canSearchAccounts } from '#lib/server/rivals/access.ts';
import { getServices } from '#lib/server/services.ts';
import { json } from '#lib/server/web/http.ts';
import type { RequestContext } from '../types.ts';

const PROBLEMS = {
	invalid: { status: 400, message: 'Type your in-game name (up to 64 characters).' },
	busy: { status: 429, message: 'Search is busy. Try again in a few seconds.' },
	unavailable: {
		status: 503,
		message: "Account search isn't working right now. Please try again in a few minutes."
	}
};

const refuse = (status: number, message: string) => json({ message }, { status });

export async function post({ locals, request }: RequestContext): Promise<Response> {
	if (!locals.user) return refuse(401, 'You are logged out. Reload the page and sign in again.');
	const { discordId } = locals.user;
	const { rivals, picks } = getServices();
	// Anyone may sign in, so the search account is only used for people who play here.
	if (!canSearchAccounts(discordId)) {
		return refuse(403, 'Join a team with its invite link first, then search for your account.');
	}
	const body = (await request.json().catch(() => null)) as { username?: unknown } | null;
	const username = typeof body?.username === 'string' ? body.username : '';
	const result = await rivals(discordId, username);
	if (!result.ok) {
		const { status, message } = PROBLEMS[result.reason];
		return refuse(status, message);
	}
	return json({
		players: result.players.map((player) => ({
			...player,
			token: picks.sign(discordId, player)
		}))
	});
}
