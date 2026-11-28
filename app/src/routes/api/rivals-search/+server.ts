import { json } from '@sveltejs/kit';
import { SCRIM_GAME } from '#lib/scrims.ts';
import { getProfile } from '#lib/server/profiles/store.ts';
import { getServices } from '#lib/server/services.ts';
import type { RequestHandler } from './$types';

const PROBLEMS = {
	invalid: { status: 400, message: 'Type your in-game name (up to 64 characters).' },
	busy: { status: 429, message: 'Search is busy. Try again in a few seconds.' },
	unavailable: {
		status: 503,
		message: "Account search isn't working right now. Please try again in a few minutes."
	}
};

const refuse = (status: number, message: string) => json({ message }, { status });

export const POST: RequestHandler = async ({ locals, request }) => {
	if (!locals.user) return refuse(401, 'You are logged out. Reload the page and sign in again.');
	const { discordId } = locals.user;
	const { db, teams, rivals, picks } = getServices();
	// Anyone may sign in, so the search account is only used for people who play here.
	if (!teams.store.teamsOf(discordId).length && !getProfile(db, discordId, SCRIM_GAME)) {
		return refuse(403, 'Join a team with its invite link first, then search for your account.');
	}
	const body = await request.json().catch(() => null);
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
};
