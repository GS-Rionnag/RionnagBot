/** The signed-in pages and endpoints as SvelteKit calls them, against temporary services. */
import { render } from 'svelte/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { getProfile } from '../src/lib/server/profiles/store.ts';
import { upsertMember } from '../src/lib/server/web/members.ts';
import { createSession, readSession } from '../src/lib/server/web/sessions.ts';
import { actions as accountActions, load as accountPage } from '../src/routes/account/+page.server.ts';
import { POST as search } from '../src/routes/api/rivals-search/+server.ts';
import { load as dashboard } from '../src/routes/dashboard/+page.server.ts';
import { actions, load as profilePage } from '../src/routes/profile/[game]/+page.server.ts';
import ProfilePage from '../src/routes/profile/[game]/+page.svelte';
import {
	actions as settingsActions,
	load as settingsPage
} from '../src/routes/team/[guild]/settings/+page.server.ts';
import SettingsPage from '../src/routes/team/[guild]/settings/+page.svelte';
import {
	boss,
	BOSS,
	call,
	cookieJar,
	GUILD,
	ME,
	ORIGIN,
	OTHER_GUILD,
	outcome,
	signedIn,
	signedOut,
	startSite,
	type Site
} from './site-harness.ts';

const account = { uid: '555', name: 'Player' };

let site: Site;
let services: Site['services'];

beforeEach(async () => {
	// Discord and the sidecar are replaced: nothing here leaves the machine.
	site = await startSite();
	services = site.services;
	await services.teams.sync.join(GUILD, ME);
});
afterEach(() => site.stop());

describe('account search endpoint', () => {
	const post = (locals: App.Locals, body: string) =>
		call(search, {
			locals,
			request: new Request('http://localhost:8100/api/rivals-search', {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body
			})
		}) as Promise<Response>;

	test('returns results the member can pick', async () => {
		const response = await post(signedIn, '{"username":"Player"}');
		expect(response.status).toBe(200);
		const { players } = await response.json();
		expect(players).toEqual([{ ...account, token: expect.any(String) }]);
		expect(services.picks.read(ME, players[0].token)).toEqual(account);
		expect(services.rivals).toHaveBeenCalledWith(ME, 'Player');
	});

	test('is only for signed-in people', async () => {
		expect((await post(signedOut, '{"username":"Player"}')).status).toBe(401);
		expect(services.rivals).not.toHaveBeenCalled();
	});

	test('waits until someone has joined a team or already has a profile', async () => {
		await submit();
		await services.teams.sync.remove(GUILD, ME);
		expect((await post(signedIn, '{"username":"Player"}')).status).toBe(200);
		services.db.prepare('DELETE FROM profiles').run();
		vi.mocked(services.rivals).mockClear();
		const response = await post(signedIn, '{"username":"Player"}');
		expect(response.status).toBe(403);
		expect((await response.json()).message).toMatch(/invite link/);
		expect(services.rivals).not.toHaveBeenCalled();
	});

	test('explains a failure in plain words', async () => {
		for (const [reason, status] of [
			['invalid', 400],
			['busy', 429],
			['unavailable', 503]
		] as const) {
			services.rivals = async () => ({ ok: false, reason });
			const response = await post(signedIn, '{"username":"Player"}');
			expect(response.status).toBe(status);
			expect((await response.json()).message).toEqual(expect.any(String));
		}
	});

	test('treats a broken request as an empty name', async () => {
		await post(signedIn, 'not json');
		await post(signedIn, '{"username":7}');
		await post(signedIn, 'null');
		expect(vi.mocked(services.rivals).mock.calls).toEqual([
			[ME, ''],
			[ME, ''],
			[ME, '']
		]);
	});
});

const GAME = 'marvel-rivals';

const openDashboard = async (locals: App.Locals = signedIn, query = '') =>
	outcome(() =>
		call(dashboard, { locals, url: new URL(`http://localhost:8100/dashboard${query}`) })
	);
const openProfile = (locals: App.Locals = signedIn, game = GAME, query = '') =>
	outcome(() => call(profilePage, { locals, params: { game }, url: new URL(`http://localhost:8100/profile/${game}${query}`) }));

function submit(
	changes: Record<string, string | string[] | null> = {},
	locals: App.Locals = signedIn,
	game = GAME
) {
	const values: Record<string, string | string[] | null> = {
		account: services.picks.sign(ME, account),
		time_zone: 'America/New_York',
		best_role: 'vanguard',
		second_role: '',
		slot: ['13', '14'],
		...changes
	};
	const body = new FormData();
	for (const [key, value] of Object.entries(values)) {
		for (const item of value === null ? [] : [value].flat()) body.append(key, item);
	}
	const request = new Request(`http://localhost:8100/profile/${game}`, { method: 'POST', body });
	return outcome(() => call(actions.default, { locals, params: { game }, request }));
}

const failure = (status: number, errors: Record<string, unknown>) => ({
	value: expect.objectContaining({ status, data: expect.objectContaining({ errors }) })
});
const saved = () => getProfile(services.db, ME, GAME);

describe('dashboard', () => {
	test('is only for signed-in people', async () => {
		expect(await openDashboard(signedOut)).toEqual({ redirect: '/' });
	});

	test('invites a new member to set up a profile', async () => {
		expect((await openDashboard()).value).toEqual({
			name: 'Pat',
			canSearch: true,
			notice: null,
			games: [{ key: GAME, name: 'Marvel Rivals', profile: null, week: [], missing: [] }]
		});
	});

	test('shows a saved profile in plain words', async () => {
		await submit({ second_role: 'strategist' });
		const data = (await openDashboard(signedIn, '?saved=profile')).value as {
			notice: string;
			games: object[];
		};
		expect(data.notice).toMatch(/saved/i);
		expect(data.games[0]).toEqual({
			key: GAME,
			name: 'Marvel Rivals',
			profile: {
				accountName: 'Player',
				accountUid: '555',
				timeZone: 'America/New_York',
				bestRole: 'Vanguard',
				secondRole: 'Strategist',
				answers: []
			},
			week: [{ day: 0, ranges: ['7 PM – 9 PM'] }],
			missing: []
		});
	});

	test('never shows text from the address bar', async () => {
		for (const query of ['?saved=<b>hi</b>', '?saved=toString']) {
			expect((await openDashboard(signedIn, query)).value).toMatchObject({ notice: null });
		}
	});
});

describe('profile page', () => {
	test('is only for signed-in people and known games', async () => {
		expect(await openProfile(signedOut)).toEqual({ redirect: '/' });
		expect(await openProfile(signedIn, 'chess')).toEqual({ error: 404 });
		expect(await submit({}, signedOut)).toEqual({ redirect: '/' });
		expect(await submit({}, signedIn, 'chess')).toEqual({ error: 404 });
		expect(saved()).toBeNull();
	});

	test('starts empty, then reopens with the saved answers', async () => {
		const empty = (await openProfile()).value as { timeZones: string[] };
		expect(empty).toMatchObject({ saved: null, game: { key: GAME } });
		expect(empty.timeZones).toEqual(expect.arrayContaining(['America/New_York', 'UTC']));
		await submit();
		expect((await openProfile()).value).toMatchObject({
			saved: {
				account,
				timeZone: 'America/New_York',
				bestRole: 'vanguard',
				secondRole: null,
				slots: [13, 14]
			}
		});
	});
});

describe('saving the profile', () => {
	test('returns only to a same-game team the player belongs to', async () => {
		expect((await openProfile(signedIn, GAME, `?team=${GUILD}`)).value).toMatchObject({
			returnTeam: { guildId: GUILD }
		});
		expect(await submit({ return_team: GUILD })).toEqual({
			redirect: `/team/${GUILD}/scrims?saved=profile`
		});
		expect(await submit({ return_team: OTHER_GUILD })).toEqual({ redirect: '/dashboard?saved=profile' });
		expect(await submit({ return_team: 'https://example.org/' })).toEqual({ redirect: '/dashboard?saved=profile' });
	});

	test('saves and returns to the dashboard', async () => {
		expect(await submit()).toEqual({ redirect: '/dashboard?saved=profile' });
		expect(saved()).toMatchObject({ accountUid: '555' });
	});

	test('keeps the saved account when it is not changed', async () => {
		await submit();
		expect(await submit({ account: 'keep', best_role: 'duelist' }))
			.toEqual({ redirect: '/dashboard?saved=profile' });
		expect(saved()).toMatchObject({ accountUid: '555', bestRole: 'duelist' });
	});

	test('only accepts an account this member searched for', async () => {
		const forAnother = services.picks.sign('100000000000000002', account);
		for (const value of ['keep', 'forged', forAnother]) {
			expect(await submit({ account: value }), value).toEqual(
				failure(400, { account: expect.any(String) })
			);
		}
		expect(saved()).toBeNull();
	});

	test('reports every problem and saves nothing', async () => {
		expect(await submit({ best_role: null, slot: null })).toEqual(
			failure(400, { best_role: expect.any(String), availability: expect.any(String) })
		);
		expect(saved()).toBeNull();
	});

	test('refuses an account another member uses', async () => {
		upsertMember(
			services.db,
			{ id: '100000000000000002', username: 'o', displayName: 'Other', avatar: null },
			1
		);
		services.db
			.prepare(
				`INSERT INTO profiles(discord_id, game, account_uid, account_name, time_zone, best_role,
					updated_at) VALUES('100000000000000002', ?, '555', 'Theirs', 'UTC', 'vanguard', 1)`
			)
			.run(GAME);
		const result = await submit();
		expect(result).toEqual(failure(409, { account: expect.any(String) }));
		expect(JSON.stringify(result)).not.toContain('Other');
		expect(saved()).toBeNull();
	});
});

const bossIn = { user: boss };
const request = (path: string, fields: Record<string, string>) => {
	const body = new FormData();
	for (const [key, value] of Object.entries(fields)) body.append(key, value);
	return new Request(`${ORIGIN}${path}`, { method: 'POST', body });
};
const team = (guildId = GUILD) => services.teams.store.get(guildId)!;
const tierOf = (userId = ME, guildId = GUILD) => services.teams.store.tierOf(guildId, userId);
const roleNames = (userId = ME, guildId = GUILD) => site.discord.roleNames(guildId, userId);

type SettingsData = {
	range: { min: string; max: string };
	inviteLink: string;
	members: { discordId: string; name: string; tier: string; account: string | null }[];
	notice: string | null;
};

const openSettings = (locals: object = bossIn, guild = GUILD, query = '') =>
	outcome(() =>
		call(settingsPage, {
			locals,
			params: { guild },
			url: new URL(`${ORIGIN}/team/${guild}/settings${query}`)
		})
	);
const settingsData = async (guild = GUILD) =>
	(await openSettings(bossIn, guild)).value as SettingsData;

const change = (
	action: keyof typeof settingsActions,
	fields: Record<string, string>,
	locals: object = bossIn,
	guild = GUILD
) =>
	outcome(() =>
		call(settingsActions[action], {
			locals,
			params: { guild },
			request: request(`/team/${guild}/settings?/${action}`, fields)
		})
	);

const saidNo = (status: number) => ({
	value: expect.objectContaining({
		status,
		data: expect.objectContaining({ message: expect.any(String) })
	})
});
const back = (notice: string, guild = GUILD) => ({
	redirect: `/team/${guild}/settings?saved=${notice}`
});

describe('a profile belongs to the account', () => {
	test('saved once, it shows for every team', async () => {
		await services.teams.sync.join(OTHER_GUILD, ME);
		await submit();
		for (const guild of [GUILD, OTHER_GUILD]) {
			const pat = (await settingsData(guild)).members.find((m) => m.discordId === ME);
			expect(pat, guild).toMatchObject({ name: 'Pat', account: 'Player' });
		}
	});
});

describe('team settings', () => {
	const EVERY_ACTION: [keyof typeof settingsActions, Record<string, string>][] = [
		['range', { min: 'Gold I', max: 'Gold I' }],
		['invite', {}],
		['tier', { member: BOSS, tier: 'tryout' }],
		['remove', { member: BOSS }]
	];

	test('are for the team’s Managers only', async () => {
		const before = team();
		for (const tier of ['tryout', 'member'] as const) {
			await services.teams.sync.setTier(GUILD, ME, tier, null);
			expect(await openSettings(signedIn)).toEqual({ error: 403 });
			for (const [action, fields] of EVERY_ACTION) {
				expect(await change(action, fields, signedIn), action).toEqual({ error: 403 });
			}
		}
		expect(await openSettings(signedIn, OTHER_GUILD)).toEqual({ error: 404 });
		for (const [action, fields] of EVERY_ACTION) {
			expect(await change(action, fields, signedIn, OTHER_GUILD)).toEqual({ error: 404 });
			expect(await change(action, fields, signedOut)).toEqual({ redirect: '/' });
		}
		expect(team()).toEqual(before);
		expect(tierOf(BOSS)).toBe('manager');
	});

	test('show the range, the invite link and the roster', async () => {
		const data = await settingsData();
		expect(data).toMatchObject({
			range: { min: 'Gold I', max: 'Diamond I' },
			inviteLink: `${ORIGIN}/?invite=${team().inviteCode}`,
			notice: null
		});
		expect(data.members.map(({ name, tier, account }) => [name, tier, account])).toEqual([
			['Bo', 'manager', null],
			['Pat', 'tryout', null]
		]);
		expect(JSON.stringify(data)).not.toContain(team().webhookToken);
		const { body } = render(SettingsPage, {
			props: {
				data: { ...data, team: { guildId: GUILD, name: 'Stars' } } as never,
				form: null,
				params: { guild: GUILD }
			}
		});
		expect(body).toContain(data.inviteLink);
		expect(body).toContain('Pat');
	});

	test('never show text from the address bar', async () => {
		expect((await openSettings(bossIn, GUILD, '?saved=toString')).value).toMatchObject({
			notice: null
		});
	});

	test('change the rank range and tell listeners', async () => {
		const ranged = vi.fn<() => void>();
		services.teams.hooks.onTeamRangeChanged.add(ranged);
		expect(await change('range', { min: 'Platinum II', max: 'Eternity' })).toEqual(back('range'));
		expect(team()).toMatchObject({ rankMin: 'Platinum II', rankMax: 'Eternity' });
		expect(ranged).toHaveBeenCalledExactlyOnceWith(GUILD);
		await change('range', { min: 'Platinum II', max: 'Eternity' });
		expect(ranged).toHaveBeenCalledTimes(1);
		const refused: Record<string, string>[] = [
			{ min: 'Eternity', max: 'Gold I' },
			{ min: 'Gold', max: 'Gold I' },
			{}
		];
		for (const fields of refused) {
			expect(await change('range', fields)).toEqual(saidNo(400));
		}
		expect(ranged).toHaveBeenCalledTimes(1);
		expect(team().rankMin).toBe('Platinum II');
	});

	test('reset the invite link', async () => {
		const old = team().inviteCode;
		expect(await change('invite', {})).toEqual(back('invite'));
		expect(team().inviteCode).not.toBe(old);
		expect(services.teams.store.byInvite(old)).toBeNull();
	});

	test('change a tier, and the roles with it', async () => {
		expect(await change('tier', { member: ME, tier: 'manager' })).toEqual(back('tier'));
		expect(tierOf()).toBe('manager');
		expect(roleNames()).toEqual(['Manager', 'Member']);
		// Someone who stops being a Manager can no longer see this page.
		expect(await change('tier', { member: BOSS, tier: 'member' })).toEqual({
			redirect: `/team/${GUILD}/scrims`
		});
		expect(tierOf(BOSS)).toBe('member');
	});

	test('keep at least one Manager', async () => {
		expect(await change('tier', { member: BOSS, tier: 'member' })).toEqual(saidNo(409));
		expect(await change('remove', { member: BOSS })).toEqual(saidNo(409));
		expect(tierOf(BOSS)).toBe('manager');
	});

	test('only change people on this team, to tiers that exist', async () => {
		await services.teams.sync.setTier(OTHER_GUILD, ME, 'member', null);
		await services.teams.sync.remove(GUILD, ME);
		for (const action of ['tier', 'remove'] as const) {
			expect(await change(action, { member: ME, tier: 'manager' })).toEqual(saidNo(404));
			expect(await change(action, { tier: 'manager' })).toEqual(saidNo(404));
		}
		expect(tierOf()).toBeNull();
		await services.teams.sync.join(GUILD, ME);
		expect(await change('tier', { member: ME, tier: 'owner' })).toEqual(saidNo(400));
		expect(tierOf()).toBe('tryout');
	});

	test('remove a member and their roles', async () => {
		expect(await change('remove', { member: ME })).toEqual(back('removed'));
		expect(tierOf()).toBeNull();
		expect(roleNames()).toEqual([]);
	});

	test('say when Discord roles did not follow', async () => {
		site.discord.addRole.mockRejectedValueOnce(new Error('offline'));
		expect(await change('tier', { member: ME, tier: 'member' })).toEqual(back('roles'));
		expect(tierOf()).toBe('member');
		expect(await openSettings(bossIn, GUILD, '?saved=roles')).toMatchObject({
			value: { notice: expect.stringMatching(/#team-log/) }
		});
	});
});

describe('leaving a team', () => {
	const open = (locals: object = signedIn) =>
		outcome(() => call(accountPage, { locals, url: new URL(`${ORIGIN}/account`) }));
	const leave = (guild: string, locals: object = signedIn) =>
		outcome(() =>
			call(accountActions.leave, { locals, request: request('/account?/leave', { guild }) })
		);

	test('lists a person’s teams', async () => {
		site.discord.join(OTHER_GUILD, ME, 'Pat');
		await services.teams.sync.setTier(OTHER_GUILD, ME, 'manager', null);
		await services.teams.sync.remove(OTHER_GUILD, BOSS);
		expect((await open()).value).toMatchObject({
			teams: [
				{ guildId: OTHER_GUILD, name: 'Comets', tier: 'Manager', onlyManager: true },
				{ guildId: GUILD, name: 'Stars', tier: 'Tryout', onlyManager: false }
			]
		});
		expect(await open(signedOut)).toEqual({ redirect: '/' });
	});

	test('removes the membership and the roles, and keeps the profile', async () => {
		await submit();
		expect(await leave(GUILD)).toEqual({ redirect: '/account?left=1' });
		expect(tierOf()).toBeNull();
		expect(roleNames()).toEqual([]);
		expect(saved()).not.toBeNull();
	});

	test('is refused to the only Manager and for teams one is not on', async () => {
		expect(await leave(GUILD, bossIn)).toEqual(saidNo(409));
		expect(tierOf(BOSS)).toBe('manager');
		expect(await leave(OTHER_GUILD)).toEqual(saidNo(404));
		expect(await leave('nonsense')).toEqual(saidNo(404));
		expect(await leave(GUILD, signedOut)).toEqual({ redirect: '/' });
	});

	test('works for a team whose server removed the bot', async () => {
		await services.teams.lifecycle.deactivate(GUILD);
		site.discord.removeRole.mockClear();
		expect(await leave(GUILD)).toEqual({ redirect: '/account?left=1' });
		// There is no team left to protect, so its only Manager may go too.
		expect(await leave(GUILD, bossIn)).toEqual({ redirect: '/account?left=1' });
		expect(tierOf()).toBeNull();
		expect(tierOf(BOSS)).toBeNull();
		expect(site.discord.removeRole).not.toHaveBeenCalled();
		expect(
			services.db.prepare("SELECT 1 FROM team_log WHERE text LIKE '%team roles%'").get()
		).toBeUndefined();
	});
});

describe('deleting an account', () => {
	const remove = (fields: Record<string, string>, locals: object, cookies = cookieJar()) =>
		outcome(() =>
			call(accountActions.delete, {
				locals,
				cookies,
				request: request('/account?/delete', fields)
			})
		);
	const count = (table: string) =>
		services.db
			.prepare(`SELECT COUNT(*) FROM ${table} WHERE discord_id = ?`)
			.pluck()
			.get(ME) as number;

	test('is offered on the profile page', async () => {
		await submit();
		const data = (await openProfile()).value;
		const { body } = render(ProfilePage, {
			props: { data: data as never, form: null, params: { game: GAME } }
		});
		expect(body).toContain('href="/account"');
		expect(body).toContain('Manage or delete your site account');
	});

	test('needs the box ticked', async () => {
		await submit();
		expect(await remove({}, signedIn)).toEqual(saidNo(400));
		expect(await remove({ confirm: 'yes' }, signedOut)).toEqual({ redirect: '/' });
		expect(count('members')).toBe(1);
		expect(saved()).not.toBeNull();
	});

	test('removes the profile, every membership with its roles, and the sign-in', async () => {
		await submit();
		// Also the only Manager of a second team: deleting is never refused.
		site.discord.join(OTHER_GUILD, ME, 'Pat');
		await services.teams.sync.setTier(OTHER_GUILD, ME, 'manager', null);
		await services.teams.sync.remove(OTHER_GUILD, BOSS);
		const gone = vi.fn<(guild: string) => void>(() => {
			// Listeners still see the person's data.
			expect(count('profiles')).toBe(1);
		});
		services.teams.hooks.onMemberRemoved.add(gone);
		const nowS = Math.floor(Date.now() / 1000);
		const session = createSession(services.db, ME, nowS);
		const cookies = cookieJar({ esports_session: session, esports_returning: '1' });

		expect(await remove({ confirm: 'yes' }, signedIn, cookies)).toEqual({ redirect: '/' });

		for (const table of ['members', 'profiles', 'availability', 'team_members', 'web_sessions']) {
			expect(count(table), table).toBe(0);
		}
		expect(roleNames(ME, GUILD)).toEqual([]);
		expect(roleNames(ME, OTHER_GUILD)).toEqual([]);
		expect(gone.mock.calls.map(([guild]) => guild).sort()).toEqual([GUILD, OTHER_GUILD]);
		expect(readSession(services.db, session, nowS)).toBeNull();
		expect(cookies.values.size).toBe(0);
		expect(tierOf(BOSS)).toBe('manager');
	});
});
