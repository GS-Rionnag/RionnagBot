/** A team's rank range, invite link and roster, for its Managers. */
import { fail, redirect } from '#lib/server/web/http.ts';
import { isRankRange, RANKS } from '#lib/ranks.ts';
import { inviteLink } from '#lib/server/features/teams/index.ts';
import { LastManagerError, TIER_LABELS, TIERS } from '#lib/server/features/teams/store.ts';
import { getProfile } from '#lib/server/profiles/store.ts';
import { getServices } from '#lib/server/services.ts';
import { requireTeam } from '#lib/server/web/guard.ts';
import type { Locals, PageActions, PageContext } from './types.ts';

/** Only our own wording is ever shown, never text from the address bar. */
const NOTICES: Record<string, string> = {
	range: 'The rank range is saved.',
	invite: 'There is a new invite link. The old one no longer works.',
	tier: 'The tier is saved.',
	removed: 'They are off the team.',
	roles: 'Saved, but their Discord roles could not be changed. See #team-log in your server.'
};

function context(locals: Locals, guildId: string) {
	const { teams, db, config } = getServices();
	const { user, team } = requireTeam(teams.store, locals, guildId, 'manager');
	return { user, team, teams, db, config };
}

export const load = ({ locals, params, url }: PageContext<{ guild: string }>) => {
	const { user, team, teams, db, config } = context(locals, params.guild);
	const saved = url.searchParams.get('saved') ?? '';
	return {
		notice: Object.hasOwn(NOTICES, saved) ? NOTICES[saved] : null,
		range: { min: team.rankMin, max: team.rankMax },
		ranks: [...RANKS],
		inviteLink: inviteLink(config.publicOrigin, team.inviteCode),
		tiers: TIERS.map((value) => ({ value, label: TIER_LABELS[value] })),
		me: user.discordId,
		members: teams.store.members(team.guildId).map((member) => ({
			discordId: member.discordId,
			name: member.displayName,
			avatarUrl: member.avatarHash
				? `https://cdn.discordapp.com/avatars/${member.discordId}/${member.avatarHash}.png?size=64`
				: null,
			tier: member.tier,
			account: getProfile(db, member.discordId, team.game)?.accountName ?? null
		}))
	};
};

const saved = (guildId: string, notice: string): never =>
	redirect(303, `/team/${guildId}/settings?saved=${notice}`);
const text = (form: FormData, name: string) => String(form.get(name) ?? '');
const notOnTeam = () => fail(404, { message: 'That person is not on this team.' });
const lastManager = () =>
	fail(409, { message: 'A team needs a Manager. Make someone else a Manager first.' });

export const actions = {
	range: async ({ locals, params, request }) => {
		const { team, teams } = context(locals, params.guild);
		const form = await request.formData();
		const [minimum, maximum] = [text(form, 'min'), text(form, 'max')];
		if (!isRankRange(minimum, maximum)) {
			return fail(400, { message: 'Pick both ranks, with the lowest first.' });
		}
		await teams.changeRange(team.guildId, minimum, maximum);
		saved(team.guildId, 'range');
	},

	invite: ({ locals, params }) => {
		const { team, teams } = context(locals, params.guild);
		teams.store.resetInvite(team.guildId);
		saved(team.guildId, 'invite');
	},

	tier: async ({ locals, params, request }) => {
		const { user, team, teams } = context(locals, params.guild);
		const form = await request.formData();
		const member = text(form, 'member');
		if (!teams.store.tierOf(team.guildId, member)) return notOnTeam();
		const tier = TIERS.find((value) => value === form.get('tier'));
		if (!tier) return fail(400, { message: 'Pick Tryout, Member or Manager.' });
		let result;
		try {
			result = await teams.sync.setTier(team.guildId, member, tier, user.discordId);
		} catch (error) {
			if (error instanceof LastManagerError) return lastManager();
			throw error;
		}
		// Someone who is no longer a Manager cannot come back to this page.
		if (member === user.discordId && tier !== 'manager') {
			redirect(303, `/team/${team.guildId}/scrims`);
		}
		saved(team.guildId, result.rolesApplied ? 'tier' : 'roles');
	},

	remove: async ({ locals, params, request }) => {
		const { user, team, teams } = context(locals, params.guild);
		const member = text(await request.formData(), 'member');
		if (!teams.store.tierOf(team.guildId, member)) return notOnTeam();
		let result;
		try {
			result = await teams.sync.remove(team.guildId, member, { by: user.discordId });
		} catch (error) {
			if (error instanceof LastManagerError) return lastManager();
			throw error;
		}
		if (member === user.discordId) redirect(303, '/dashboard');
		saved(team.guildId, result.rolesApplied ? 'removed' : 'roles');
	}
} satisfies PageActions<{ guild: string }>;
