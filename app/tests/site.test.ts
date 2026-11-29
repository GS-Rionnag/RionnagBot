/** The start page, invite links, the team switcher and who may open a team's pages. */
import { createRawSnippet } from 'svelte';
import { render } from 'svelte/server';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { load as layout } from '../src/routes/+layout.server.ts';
import Layout from '../src/routes/+layout.svelte';
import { load as home } from '../src/routes/+page.server.ts';
import Home from '../src/routes/+page.svelte';
import { load as teamLayout } from '../src/routes/team/[guild]/+layout.server.ts';
import { load as scrimsPage } from '../src/routes/team/[guild]/scrims/+page.server.ts';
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

/** The page as a visitor sees it, as markup and as plain text. */
async function seen(query = '', locals: object = signedOut, cookies = cookieJar()) {
	const result = await openHome(query, locals, cookies);
	expect(result.redirect).toBeUndefined();
	const { body } = render(Home, { props: { data: result.value as never, params: {}, form: null } });
	const html = body.replace(/<!--.*?-->/g, '');
	return { html, text: html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ') };
}

describe('the start page', () => {
	test('tells a visitor about the project, with no way to sign in', async () => {
		const { html, text } = await seen();
		expect(text).toMatch(/scrim/i);
		expect(text).toContain('invite link');
		expect(html).toContain('https://github.com/GS-Rionnag/RionnagBot');
		expect(html).not.toContain('/auth/login');
		expect(text).not.toMatch(/sign in|log in/i);
	});

	test('offers a returning player a way to sign in', async () => {
		const { html, text } = await seen('', signedOut, cookieJar({ esports_returning: '1' }));
		expect(html).toContain('/auth/login');
		expect(text).toContain('Sign in');
	});

	test('sends a signed-in person to their dashboard', async () => {
		expect(await openHome('', signedIn)).toEqual({ redirect: '/dashboard' });
	});

	test('explains a failed sign-in in our own words only', async () => {
		expect((await seen('?error=state')).text).toMatch(/expired/);
		expect((await seen('?error=<b>x</b>')).html).not.toContain('<b>x</b>');
		expect((await seen('?error=toString')).html).not.toContain('function');
	});
});

describe('an invite link', () => {
	test.each([
		['unknown', '?invite=abcdefghijklmnop'],
		['malformed', '?invite=%3Cscript%3E'],
		['empty', '?invite=']
	])('that is %s is refused', async (_name, query) => {
		for (const locals of [signedOut, signedIn]) {
			expect((await seen(query, locals)).text).toContain("This invite link isn't valid.");
		}
		expect(tier()).toBeNull();
	});

	test('of a team whose server removed the bot is refused', async () => {
		const invite = code();
		await site.services.teams.lifecycle.deactivate(GUILD);
		expect((await seen(`?invite=${invite}`, signedIn)).text).toContain("isn't valid");
		expect(tier()).toBeNull();
	});

	test('signs a visitor in with Discord first', async () => {
		expect(await openHome(`?invite=${code()}`)).toEqual({
			redirect: `/auth/login?invite=${code()}`
		});
	});

	test('does not loop when sign-in failed', async () => {
		const { html, text } = await seen(`?invite=${code()}&error=denied`);
		expect(text).toMatch(/cancelled/);
		expect(html).toContain(`/auth/login?invite=${code()}`);
	});

	test('asks someone outside the server to join it first, then try again', async () => {
		site.discord.leave(GUILD, ME);
		const { html, text } = await seen(`?invite=${code()}`, signedIn);
		expect(text).toContain('Join Stars on Discord first');
		expect(html).toContain(`href="${site.services.teams.store.get(GUILD)!.discordInviteUrl}"`);
		expect(html).toContain(`href="/?invite=${code()}"`);
		expect(html).not.toContain(site.services.teams.store.get(GUILD)!.webhookToken!);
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
		const { html, text } = await seen(`?invite=${code()}`, signedIn);
		expect(text).toMatch(/Discord/);
		expect(html).toContain(`href="/?invite=${code()}"`);
		expect(tier()).toBeNull();
	});
});

describe('the team switcher', () => {
	const openLayout = (locals: object, params: object = {}, cookies = cookieJar()) =>
		call(layout, { locals, params, cookies }) as Promise<Record<string, unknown>>;
	const header = (data: unknown) =>
		render(Layout, {
			props: {
				data: data as never,
				params: {},
				children: createRawSnippet(() => ({ render: () => '<p></p>' }))
			}
		}).body;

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
		const html = header(data);
		expect(html).toContain(`href="/team/${GUILD}/scrims"`);
		expect(html).toContain(`href="/team/${OTHER_GUILD}/scrims"`);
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
		expect(header(data)).not.toContain('/team/');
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
			team: { guildId: GUILD, name: 'Stars' },
			tier: 'tryout'
		});
	});

	test('close while the bot is out of the server', async () => {
		await site.services.teams.sync.join(GUILD, ME);
		await site.services.teams.lifecycle.deactivate(GUILD);
		expect(await open(teamLayout, signedIn)).toEqual({ error: 404 });
	});
});
