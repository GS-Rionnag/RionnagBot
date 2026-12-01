/** The start page, invite links, the team switcher and who may open a team's pages. */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { load as layout } from '../src/lib/server/web/pages/layout.ts';
import { load as home } from '../src/lib/server/web/pages/home.ts';
import { load as teamLayout } from '../src/lib/server/web/pages/team-layout.ts';
import { load as scrimsPage } from '../src/lib/server/web/pages/team-scrims.ts';
import {
	BOSS,
	boss,
	call,
	cookieJar,
	GUILD,
	ME,
	ORIGIN,
	outcome,
	OTHER_GUILD,
	signedIn,
	signedOut,
	startSite,
	type Site
} from './site-harness.ts';

let site: Site;
beforeEach(async () => {
	site = await startSite();
});
afterEach(() => site.stop());

const code = (guildId = GUILD) => site.services.teams.store.get(guildId)!.inviteCode;
const tier = (userId = ME, guildId = GUILD) =>
	site.services.teams.store.tierOf(guildId, userId);

const openHome = (query = '', locals: object = signedOut, cookies = cookieJar()) =>
	outcome(() => call(home, { locals, cookies, url: new URL(`${ORIGIN}/${query}`) }));

/** What the start page tells this visitor. */
async function seen(query = '', locals: object = signedOut, cookies = cookieJar()) {
	const result = await openHome(query, locals, cookies);
	expect(result.redirect).toBeUndefined();
	return result.value as Record<string, unknown>;
}

describe('the start page', () => {
	test('tells a visitor about the project, with no way to sign in', async () => {
		expect(await seen()).toEqual({ view: 'about', problem: null, returning: false });
	});

	test('offers a returning player a way to sign in', async () => {
		const page = await seen('', signedOut, cookieJar({ esports_returning: '1' }));
		expect(page).toMatchObject({ view: 'about', returning: true });
	});

	test('sends a signed-in person to their dashboard', async () => {
		expect(await openHome('', signedIn)).toEqual({ redirect: '/dashboard' });
	});

	test('explains a failed sign-in in our own words only', async () => {
		expect((await seen('?error=state')).problem).toMatch(/expired/);
		expect((await seen('?error=<b>x</b>')).problem).toBeNull();
		expect((await seen('?error=toString')).problem).toBeNull();
	});
});

describe('an invite link', () => {
	test.each([
		['unknown', '?invite=abcdefghijklmnop'],
		['malformed', '?invite=%3Cscript%3E'],
		['empty', '?invite=']
	])('that is %s is refused', async (_name, query) => {
		for (const locals of [signedOut, signedIn]) {
			expect(await seen(query, locals)).toEqual({ view: 'bad_invite' });
		}
		expect(tier()).toBeNull();
	});

	test('of a team whose server removed the bot is refused', async () => {
		const invite = code();
		await site.services.teams.lifecycle.deactivate(GUILD);
		expect(await seen(`?invite=${invite}`, signedIn)).toEqual({ view: 'bad_invite' });
		expect(tier()).toBeNull();
	});

	test('asks a visitor to sign in with Discord, and does not send them there unasked', async () => {
		expect(await openHome(`?invite=${code()}`)).toEqual({
			value: { view: 'sign_in', problem: null, code: code() }
		});
	});

	test('does not loop when sign-in failed', async () => {
		expect(await seen(`?invite=${code()}&error=denied`)).toMatchObject({
			view: 'sign_in',
			problem: expect.stringMatching(/cancelled/),
			code: code()
		});
	});

	test('asks someone outside the server to join it first, then try again', async () => {
		site.discord.leave(GUILD, ME);
		const page = await seen(`?invite=${code()}`, signedIn);
		expect(page).toEqual({
			view: 'join_server',
			server: 'Stars',
			iconUrl: null,
			discordInvite: site.services.teams.store.get(GUILD)!.discordInviteUrl,
			code: code()
		});
		expect(JSON.stringify(page)).not.toContain(site.services.teams.store.get(GUILD)!.webhookToken!);
		expect(tier()).toBeNull();
	});

	test('puts a server member on the team as Tryout and opens its scrims', async () => {
		expect(await openHome(`?invite=${code()}`, signedIn)).toEqual({
			redirect: `/team/${GUILD}/scrims`
		});
		expect(tier()).toBe('tryout');
		expect(site.discord.roleNames(GUILD, ME)).toEqual(['Tryout']);
		expect(tier(ME, OTHER_GUILD)).toBeNull();
	});

	test('keeps the tier of someone already on the team', async () => {
		await openHome(`?invite=${code()}`, { user: boss });
		expect(tier(BOSS)).toBe('manager');
	});

	test('says so when Discord cannot be asked, and joins nobody', async () => {
		site.discord.member.mockRejectedValueOnce(new Error('offline'));
		expect(await seen(`?invite=${code()}`, signedIn)).toEqual({ view: 'unavailable', code: code() });
		expect(tier()).toBeNull();
	});
});

describe('the team switcher', () => {
	const openLayout = (locals: object, params: object = {}, cookies = cookieJar()) =>
		call(layout, { locals, params, cookies }) as Promise<Record<string, unknown>>;

	test('lists the teams a signed-in person is on and marks the open one', async () => {
		await site.services.teams.sync.join(GUILD, ME);
		await site.services.teams.sync.setTier(OTHER_GUILD, ME, 'member', null);
		const data = await openLayout(signedIn, { guild: GUILD });
		expect(data).toMatchObject({
			teams: [
				{ guildId: OTHER_GUILD, name: 'Comets' },
				{ guildId: GUILD, name: 'Stars' }
			],
			currentTeam: { guildId: GUILD, name: 'Stars' }
		});
	});

	test('leaves out teams the bot has left', async () => {
		await site.services.teams.sync.join(GUILD, ME);
		await site.services.teams.lifecycle.deactivate(GUILD);
		expect(await openLayout(signedIn)).toMatchObject({ teams: [], currentTeam: null });
	});

	test('remembers that someone has joined a team, so they can sign in again', async () => {
		const cookies = cookieJar();
		await openLayout(signedIn, {}, cookies);
		expect(cookies.values.has('esports_returning')).toBe(false);
		await site.services.teams.sync.join(GUILD, ME);
		await openLayout(signedIn, {}, cookies);
		expect(cookies.set).toHaveBeenCalledWith(
			'esports_returning',
			'1',
			expect.objectContaining({ path: '/', httpOnly: true, maxAge: expect.any(Number) })
		);
	});

	test('shows nobody’s teams to a visitor', async () => {
		const data = await openLayout(signedOut, { guild: GUILD });
		expect(data).toEqual({ user: null, teams: [], currentTeam: null });
	});
});

describe('a team’s pages', () => {
	const open = (load: unknown, locals: object, guild = GUILD) =>
		outcome(() =>
			call(load, {
				locals,
				params: { guild },
				url: new URL(`http://localhost:8100/team/${guild}/scrims`)
			})
		);

	test.each([
		['layout', teamLayout],
		['scrims page', scrimsPage]
	])('open for its own members only (%s)', async (_name, load) => {
		await site.services.teams.sync.join(GUILD, ME);
		expect((await open(load, signedIn)).value).toBeDefined();
		expect(await open(load, signedIn, OTHER_GUILD)).toEqual({ error: 404 });
		expect(await open(load, signedIn, '999')).toEqual({ error: 404 });
		expect(await open(load, signedOut)).toEqual({ redirect: '/' });
	});

	test('give the team’s name and the viewer’s tier, and no secrets', async () => {
		await site.services.teams.sync.join(GUILD, ME);
		expect((await open(teamLayout, signedIn)).value).toEqual({
			team: { guildId: GUILD, name: 'Stars', iconUrl: null },
			tier: 'tryout'
		});
	});

	test('close while the bot is out of the server', async () => {
		await site.services.teams.sync.join(GUILD, ME);
		await site.services.teams.lifecycle.deactivate(GUILD);
		expect(await open(teamLayout, signedIn)).toEqual({ error: 404 });
	});
});
