/** The site owner's page: every team, with blocking and unblocking. */
import { afterEach, describe, expect, test } from 'vitest';
import { load as layout } from '../src/lib/server/web/pages/layout.ts';
import { actions, load } from '../src/lib/server/web/pages/owner.ts';
import {
	boss, BOSS, call, cookieJar, GUILD, ORIGIN, OTHER_GUILD, outcome, signedIn, signedOut,
	startSite, type Locals, type Site
} from './site-harness.ts';

let site: Site;
afterEach(() => site.stop());

/** Bo owns the site; Pat is only signed up. */
const start = async () => (site = await startSite({ env: [`OWNER_DISCORD_ID=${BOSS}`] }));
const owner = { user: boss };

const open = (locals: Locals) => outcome(() => call(load, { locals }));
const post = (action: 'block' | 'unblock', guild: string, locals: Locals = owner) =>
	outcome(() =>
		call(actions[action], {
			locals,
			request: new Request(`${ORIGIN}/owner`, {
				method: 'POST',
				body: new URLSearchParams({ guild })
			})
		})
	);

describe('the owner page', () => {
	test('is for the owner alone', async () => {
		await start();
		expect(await open(signedOut)).toEqual({ redirect: '/' });
		expect(await open(signedIn)).toEqual({ error: 404 });
		expect(await post('block', GUILD, signedIn)).toEqual({ error: 404 });
		expect(site.services.teams.store.get(GUILD)!.status).toBe('active');
		expect((await open(owner)).value).toBeDefined();
	});

	test('belongs to nobody when no owner is configured', async () => {
		site = await startSite();
		expect(await open(owner)).toEqual({ error: 404 });
		expect(await open(signedIn)).toEqual({ error: 404 });
	});

	test('lists every team with its state, without secrets', async () => {
		await start();
		site.services.scrims.board.listItem(
			{
				guildId: GUILD,
				startsAt: Math.floor(Date.now() / 1000) + 86_400,
				endsAt: Math.floor(Date.now() / 1000) + 93_600,
				rankMin: 'Gold I',
				rankMax: 'Diamond I'
			},
			Math.floor(Date.now() / 1000)
		);
		const { value } = await open(owner);
		expect(value).toEqual({
			teams: [
				{
					guildId: OTHER_GUILD, name: 'Comets', blocked: false, present: true,
					rankMin: 'Gold I', rankMax: 'Diamond I', members: 1, listed: 0
				},
				{
					guildId: GUILD, name: 'Stars', blocked: false, present: true,
					rankMin: 'Gold I', rankMax: 'Diamond I', members: 1, listed: 1
				}
			]
		});
		expect(JSON.stringify(value)).not.toContain(site.services.teams.store.get(GUILD)!.inviteCode);
	});

	test('blocks a team and unblocks it', async () => {
		await start();
		const now = Math.floor(Date.now() / 1000);
		const startsAt = Math.ceil(now / 1800) * 1800 + 86_400;
		site.services.scrims.board.listItem(
			{ guildId: GUILD, startsAt, endsAt: startsAt + 7200, rankMin: 'Gold I', rankMax: 'Gold I' },
			now
		);
		expect(await post('block', GUILD)).toEqual({ redirect: '/owner' });
		expect(site.services.teams.store.get(GUILD)!.status).toBe('blocked');
		expect(site.services.scrims.board.listed(now)).toEqual([]);
		expect((await open(owner)).value).toMatchObject({
			teams: [{ name: 'Comets' }, { name: 'Stars', blocked: true, listed: 0 }]
		});
		expect(await post('unblock', GUILD)).toEqual({ redirect: '/owner' });
		expect(site.services.teams.store.get(GUILD)!.status).toBe('active');
		expect(await post('block', '999')).toMatchObject({ value: { status: 404 } });
	});

	test('is linked in the header for the owner only', async () => {
		await start();
		const header = (locals: Locals) =>
			call(layout, { locals, params: {}, cookies: cookieJar() }) as { owner?: boolean };
		expect(header(owner).owner).toBe(true);
		expect(header(signedIn).owner).toBeUndefined();
		expect(header(signedOut).owner).toBeUndefined();
	});
});
