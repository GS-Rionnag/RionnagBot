/** A team's Discord server picture, as the website's layout offers it. */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { load as layout } from '../src/lib/server/web/pages/layout.ts';
import { forgetIcons, warmIcons } from '../src/lib/server/web/team-icons.ts';
import { cookieJar, GUILD, ME, signedIn, startSite, type Site } from './site-harness.ts';

let site: Site;
beforeEach(async () => {
	forgetIcons();
	site = await startSite();
	await site.services.teams.sync.join(GUILD, ME);
});
afterEach(() => site.stop());

const HASH = 'a'.repeat(32);
const guild = (icon: string | null | undefined) => ({ name: 'Stars', ownerId: '1', roles: [], icon });
const teams = () => (layout({ locals: signedIn, params: {}, cookies: cookieJar() } as never) as { teams: { iconUrl: string | null }[] }).teams;

describe('team pictures', () => {
	test('are the server icon, once it has been asked for', async () => {
		expect(teams()[0].iconUrl).toBeNull();
		site.discord.guild.mockResolvedValue(guild(HASH));
		await warmIcons([GUILD], site.services.teams.discord);
		expect(teams()[0].iconUrl).toBe(`https://cdn.discordapp.com/icons/${GUILD}/${HASH}.png?size=128`);
	});

	test('are left out when the server has none, or the answer is not an icon hash', async () => {
		for (const icon of [null, undefined, '../../x', 'a'.repeat(31)]) {
			forgetIcons();
			site.discord.guild.mockResolvedValue(guild(icon));
			await warmIcons([GUILD], site.services.teams.discord);
			expect(teams()[0].iconUrl, String(icon)).toBeNull();
		}
	});

	test('are asked for once, and Discord failing leaves the team without one', async () => {
		site.discord.guild.mockClear();
		site.discord.guild.mockRejectedValueOnce(new Error('offline'));
		await warmIcons([GUILD], site.services.teams.discord);
		await warmIcons([GUILD], site.services.teams.discord);
		expect(site.discord.guild).toHaveBeenCalledTimes(1);
		expect(teams()[0].iconUrl).toBeNull();
	});
});
