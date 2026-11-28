import { json } from '@sveltejs/kit';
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
	if (locals.unverified) {
		return refuse(503, 'Discord could not confirm your membership. Try again in a minute.');
	}
	if (!locals.user) return refuse(401, 'You are logged out. Reload the page and log in again.');
	const { discordId } = locals.user;
	const { rivals, picks } = getServices();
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
