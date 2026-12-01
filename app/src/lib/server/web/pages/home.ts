/** The start page: what the project is, and where invite links lead. */
import { redirect } from '#lib/server/web/http.ts';
import { getServices } from '#lib/server/services.ts';
import { cachedIcon, warmIcons } from '#lib/server/web/team-icons.ts';
import { isInviteCode, RETURNING_COOKIE } from '#lib/server/web/security.ts';
import type { PageContext } from './types.ts';

const PROBLEMS: Record<string, string> = {
	denied: 'Discord sign-in was cancelled.',
	state: 'That sign-in link expired. Please try again.',
	unavailable: 'Discord could not complete the sign-in. Please try again in a minute.'
};

export const load = async ({ locals, url, cookies }: PageContext) => {
	const reason = url.searchParams.get('error') ?? '';
	// Only our own wording is ever shown, never text from the address bar.
	const problem = Object.hasOwn(PROBLEMS, reason) ? PROBLEMS[reason] : null;
	const code = url.searchParams.get('invite');
	if (code === null) {
		if (locals.user) redirect(303, '/dashboard');
		const returning = cookies.get(RETURNING_COOKIE) === '1';
		return { view: 'about' as const, problem, returning };
	}

	const { teams, log } = getServices();
	const team = isInviteCode(code) ? teams.store.byInvite(code) : null;
	if (!team) return { view: 'bad_invite' as const };
	const user = locals.user;
	// Signing in is the visitor's move: explain it first, and let them choose when to go.
	if (!user) return { view: 'sign_in' as const, problem, code };
	let member;
	try {
		member = await teams.discord.member(team.guildId, user.discordId);
	} catch (error) {
		log.warn('Could not check an invited person’s server membership', error);
		return { view: 'unavailable' as const, code };
	}
	if (!member) {
		await warmIcons([team.guildId], teams.discord);
		return {
			view: 'join_server' as const,
			server: team.name,
			iconUrl: cachedIcon(team.guildId),
			discordInvite: team.discordInviteUrl,
			code
		};
	}
	await teams.sync.join(team.guildId, user.discordId);
	redirect(303, `/team/${team.guildId}/scrims`);
};
