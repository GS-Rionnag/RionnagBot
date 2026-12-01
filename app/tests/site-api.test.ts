import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { GET, POST } from '../src/routes/api/v1/site/[...page]/+server.ts';
import { POST as boardPost } from '../src/routes/api/v1/teams/[guild]/scrims/+server.ts';
import {
	boss, call, cookieJar, GUILD, ME, ORIGIN, OTHER_GUILD,
	signedIn, signedOut, startSite, type Site
} from './site-harness.ts';

let site: Site;
beforeEach(async () => {
	site = await startSite({ env: [`OWNER_DISCORD_ID=${boss.discordId}`] });
});
afterEach(async () => site.stop());

function event(page: string, locals: App.Locals = signedIn, form?: Record<string, string>, query = '') {
	const url = new URL(`/api/v1/site/${page}${query}`, ORIGIN);
	const request = new Request(url, form && { method: 'POST', body: new URLSearchParams(form) });
	return { locals, params: { page }, url, cookies: cookieJar(), request };
}

describe('site JSON API', () => {
	test('preserves anonymous redirects and serves the signed-in dashboard privately', async () => {
		const anonymous = await call(GET, event('dashboard', signedOut)) as Response;
		expect(await anonymous.json()).toEqual({ redirect: '/' });
		const member = await call(GET, event('dashboard')) as Response;
		expect(member.headers.get('cache-control')).toBe('private, no-store');
		expect(await member.json()).toMatchObject({
			layout: { user: { displayName: 'Pat' } },
			page: { name: 'Pat' }
		});
	});

	test('restricts settings and action mutations to the requested team and authorized tier', async () => {
		await site.services.teams.sync.join(GUILD, ME);
		const path = `team/${GUILD}/settings`;
		const manager = await call(GET, event(path, { user: boss })) as Response;
		expect(await manager.json()).toMatchObject({
			layout: { team: { guildId: GUILD }, tier: 'manager' },
			page: { me: boss.discordId }
		});
		expect((await call(GET, event(path)) as Response).status).toBe(403);
		const before = site.services.teams.store.get(OTHER_GUILD)!.inviteCode;
		const crossGuild = await call(
			POST, event(`team/${OTHER_GUILD}/settings`, signedIn, {}, '?action=invite')
		) as Response;
		expect(crossGuild.status).toBe(404);
		expect(site.services.teams.store.get(OTHER_GUILD)!.inviteCode).toBe(before);
	});

	test('preserves status and payloads for invalid actions and hides owner tools', async () => {
		const unauthorized = await call(POST, event('owner', signedIn, { guild: GUILD }, '?action=block')) as Response;
		expect(unauthorized.status).toBe(404);
		expect(site.services.teams.store.get(GUILD)?.status).toBe('active');
		const invalid = await call(POST, event('account', signedIn, {}, '?action=delete')) as Response;
		expect(invalid.status).toBe(400);
		expect(await invalid.json()).toMatchObject({ data: { message: expect.any(String) } });
		const inherited = await call(POST, event('account', signedIn, {}, '?action=constructor')) as Response;
		expect(inherited.status).toBe(404);
	});

	test('routes board POST through the same guild checks and form validation', async () => {
		await site.services.teams.sync.join(GUILD, ME);
		const run = (guild: string) => call(boardPost, {
			...event('', signedIn, { intent: 'invalid' }), params: { guild }
		}) as Promise<Response>;
		expect((await run(OTHER_GUILD)).status).toBe(404);
		const invalid = await run(GUILD);
		expect(invalid.status).toBe(400);
		expect(await invalid.json()).toMatchObject({ data: { start: null, message: expect.any(String) } });
	});
});
