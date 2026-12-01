/** A team's scrim times: players say when they are in, and Managers confirm and cancel. */
import { hasFilters, readFilters, type BoardFilters } from '#lib/board-filters.ts';
import { fail, redirect } from '#lib/server/web/http.ts';
import { setVote } from '#lib/server/features/scrims/booking.ts';
import { availableStarts, volunteersAt } from '#lib/server/features/scrims/eligibility.ts';
import { selectLineup } from '#lib/server/features/scrims/lineup.ts';
import { scrimBoard } from '#lib/server/features/scrims/views.ts';
import { getProfile } from '#lib/server/profiles/store.ts';
import { getServices } from '#lib/server/services.ts';
import { ROLE_LABELS, scrimTime } from '#lib/scrims.ts';
import { requireTeam } from '#lib/server/web/guard.ts';
import { readTeamBoard } from '#lib/server/web/team-board.ts';
import { viewerZone } from '../zone.ts';
import type { PageActions, PageContext } from './types.ts';

const nowSeconds = () => Math.floor(Date.now() / 1000);
const integer = (input: unknown) =>
	typeof input === 'string' && /^\d+$/.test(input) ? Number(input) : NaN;

export const load = ({ locals, params, url }: PageContext<{ guild: string }>) => {
	const services = getServices();
	const membership = requireTeam(services.teams.store, locals, params.guild);
	return readTeamBoard(services, membership, url.searchParams, nowSeconds());
};

/** Confirming and cancelling are for the team's Managers. */
function decide(guildId: string, by: string, intent: 'confirm' | 'cancel', form: FormData) {
	const { scrims } = getServices();
	const start = integer(form.get('start'));
	const refuse = (status: number, message: string) => fail(status, { start: null, message });
	if (intent === 'cancel') {
		if (form.get('confirm') !== 'yes') {
			return refuse(400, 'Tick the box to confirm that you want to cancel the scrim.');
		}
		if (scrims.cancelScrim(guildId, start, by) !== 'ok') {
			return refuse(409, 'That scrim is no longer confirmed.');
		}
	} else {
		const result = scrims.confirmScrim(
			guildId,
			start,
			by,
			null,
			String(form.get('lineup') ?? '')
		);
		if (result === 'booked') return refuse(409, 'That time is already confirmed.');
		if (result === 'lineup_changed') {
			return refuse(409, 'The lineup changed. Check it and confirm again.');
		}
		if (result !== 'ok') return refuse(409, 'That time no longer has a full team.');
	}
	redirect(303, `/team/${guildId}/scrims#team-scrims`);
}

function browseBoard(
	guildId: string, discordId: string, game: string, form: FormData, filters: BoardFilters,
	at = integer(form.get('at'))
) {
	const { db } = getServices();
	const profile = getProfile(db, discordId, game);
	const timeZone = viewerZone(profile?.timeZone, form.get('zone'));
	const now = nowSeconds();
	return scrimBoard(db, {
		guildId, discordId, timeZone, now, filters, at,
		available: availableStarts(profile?.availability ?? [], timeZone, now),
		showAll: form.get('view') === 'all',
		day: String(form.get('day') ?? '')
	});
}

export const actions = {
	default: async ({ locals, params, request, url }) => {
		const { teams, db, scrims } = getServices();
		const { user, team } = requireTeam(teams.store, locals, params.guild);
		const { guildId } = team;
		const form = await request.formData();
		const intent = form.get('intent');
		const filters = readFilters(form);
		if (!filters) return fail(400, { start: null, message: 'Check the filter choices and try again.' });
		if (intent === 'browse') {
			const board = browseBoard(guildId, user.discordId, team.game, form, filters);
			if (board.invalidTeammate) return fail(400, { start: null, message: 'Choose teammates from this team.' });
			return { board, filters, start: null, message: null };
		}
		if (intent === 'confirm' || intent === 'cancel') {
			requireTeam(teams.store, locals, guildId, 'manager');
			return decide(guildId, user.discordId, intent, form);
		}
		const start = integer(form.get('start'));
		if (intent !== 'join' && intent !== 'leave' && intent !== 'withdraw') {
			return fail(400, { start: null, message: 'Choose a scrim action and try again.' });
		}
		if (filters.teammates.length && browseBoard(guildId, user.discordId, team.game, form, filters, start).invalidTeammate) {
			return fail(400, { start: null, message: 'Choose teammates from this team.' });
		}
		const result =
			intent === 'withdraw'
				? scrims.withdraw(guildId, user.discordId, integer(form.get('session')))
				: setVote(db, guildId, user.discordId, start, intent === 'join', nowSeconds());
		if (result === 'ineligible') {
			return fail(403, { start, message: 'Add your game account to your profile to join.' });
		}
		if (result === 'invalid_time') {
			return fail(400, { start: null, message: 'That time is outside the upcoming schedule.' });
		}
		if (result === 'booked') {
			return fail(409, { start, message: 'A Manager already confirmed this time.' });
		}
		if (result !== 'ok') {
			return fail(409, {
				start: null,
				message: 'That scrim is no longer available to withdraw from.'
			});
		}
		if (intent !== 'withdraw') scrims.changed();

		if (intent !== 'withdraw' && hasFilters(filters)) {
			const board = browseBoard(guildId, user.discordId, team.game, form, filters, start);
			const role = selectLineup(volunteersAt(db, guildId, start))
				.find(({ discordId }) => user.discordId === discordId)?.role;
			const zone = getProfile(db, user.discordId, team.game)?.timeZone ?? 'UTC';
			const time = scrimTime(start, zone);
			return { board, filters, start: null, message: null, receipt: intent === 'leave'
				? `You left ${time}.`
				: role ? `You're in as ${ROLE_LABELS[role]} for ${time}.` : `You're waiting for a role for ${time}.` };
		}

		const query = new URLSearchParams();
		if (url.searchParams.get('view') === 'all') query.set('view', 'all');
		const day = url.searchParams.get('day');
		if (day && /^\d{4}-\d{2}-\d{2}$/.test(day)) query.set('day', day);
		if (intent !== 'withdraw') query.set('at', String(start));
		const anchor = intent === 'withdraw' ? '#my-scrims' : `#slot-${start}`;
		redirect(303, `/team/${guildId}/scrims${query.size ? '?' + query : ''}${anchor}`);
	}
} satisfies PageActions<{ guild: string }>;
