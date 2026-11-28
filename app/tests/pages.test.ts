/** The signed-in pages and endpoints as SvelteKit calls them, against temporary services. */
import { isHttpError, isRedirect } from '@sveltejs/kit';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { getApplication, getProfile } from '../src/lib/server/profiles/store.ts';
import { getServices, startServices, type Services } from '../src/lib/server/services.ts';
import { upsertMember, type Member } from '../src/lib/server/web/members.ts';
import { POST as search } from '../src/routes/api/rivals-search/+server.ts';
import { load as dashboard } from '../src/routes/dashboard/+page.server.ts';
import { actions, load as profilePage } from '../src/routes/profile/[game]/+page.server.ts';
import { silentLogger } from './helpers.ts';

const ME = '100000000000000001';
const member: Member = { discordId: ME, username: 'p', displayName: 'Pat', avatarHash: null };
const account = { uid: '555', name: 'Player' };

let root: string;
let services: Services;

beforeAll(async () => {
	root = mkdtempSync(join(tmpdir(), 'esports-pages-'));
	mkdirSync(join(root, 'app'));
	const envFile = join(root, 'app', 'esports.env');
	writeFileSync(
		envFile,
		`DISCORD_TOKEN=fake-token\nDISCORD_CLIENT_ID=111111111111111111\n` +
			`DISCORD_CLIENT_SECRET=fake-secret\nPUBLIC_ORIGIN=http://localhost:8100\n`
	);
	await startServices({
		dev: false,
		env: { ESPORTS_ENV_FILE: envFile, ESPORTS_ROOT: root },
		log: silentLogger
	});
	services = getServices();
});
afterAll(async () => {
	await services.shutdown();
	rmSync(root, { recursive: true, force: true });
});

beforeEach(() => {
	services.db.prepare('DELETE FROM members').run();
	upsertMember(
		services.db,
		{ id: ME, username: 'p', displayName: 'Pat', avatar: null },
		1_800_000_000
	);
	// Discord and the sidecar are replaced: nothing here leaves the machine.
	services.membership = vi.fn(async () => 'member' as const);
	services.guildOwner = vi.fn(async () => '100000000000000099');
	services.changed = vi.fn();
	services.rivals = vi.fn(async () => ({ ok: true as const, players: [account] }));
});

const call = (handler: unknown, event: object) =>
	(handler as (event: object) => unknown)(event);

const signedIn = { user: member, unverified: false };
const signedOut = { user: null, unverified: false };
const unverified = { user: null, unverified: true };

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

	test('is only for signed-in members', async () => {
		expect((await post(signedOut, '{"username":"Player"}')).status).toBe(401);
		expect((await post(unverified, '{"username":"Player"}')).status).toBe(503);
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

/** Runs a load or action and reports what SvelteKit would do with it. */
async function outcome(
	run: () => unknown
): Promise<{ value?: unknown; redirect?: string; error?: number }> {
	try {
		return { value: await run() };
	} catch (thrown) {
		if (isRedirect(thrown)) return { redirect: thrown.location };
		if (isHttpError(thrown)) return { error: thrown.status };
		throw thrown;
	}
}

const openDashboard = async (locals: App.Locals = signedIn, query = '') =>
	outcome(() =>
		call(dashboard, { locals, url: new URL(`http://localhost:8100/dashboard${query}`) })
	);
const openProfile = (locals: App.Locals = signedIn, game = GAME) =>
	outcome(() => call(profilePage, { locals, params: { game } }));

function submit(
	changes: Record<string, string | string[] | null> = {},
	locals: App.Locals = signedIn,
	game = GAME
) {
	const values: Record<string, string | string[] | null> = {
		expected_status: 'none',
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
	test('is only for confirmed members', async () => {
		expect(await openDashboard(signedOut)).toEqual({ redirect: '/' });
		expect(await openDashboard(unverified)).toEqual({ error: 503 });
	});

	test('invites a new member to sign up', async () => {
		expect((await openDashboard()).value).toEqual({
			name: 'Pat',
			notice: null,
			bookings: [],
			games: [
				{ key: GAME, name: 'Marvel Rivals', status: 'none', profile: null, week: [], missing: [] }
			]
		});
	});

	test('shows a saved sign-up in plain words', async () => {
		await submit({ second_role: 'strategist' });
		const data = (await openDashboard(signedIn, '?saved=applied')).value as {
			notice: string;
			games: object[];
		};
		expect(data.notice).toMatch(/application sent/i);
		expect(data.games[0]).toEqual({
			key: GAME,
			name: 'Marvel Rivals',
			status: 'pending',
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
	test('wakes the bot after a saved sign-up', async () => {
		expect(await submit()).toEqual({ redirect: '/dashboard?saved=applied' });
		expect(services.changed).toHaveBeenCalledTimes(1);
		expect(getApplication(services.db, ME, GAME)?.status).toBe('pending');
	});

	test('accepts the server owner at once, checking ownership afresh', async () => {
		services.guildOwner = vi.fn(async () => ME);
		expect(await submit()).toEqual({ redirect: '/dashboard?saved=accepted' });
		expect(services.guildOwner).toHaveBeenCalledWith(true);
		expect(getApplication(services.db, ME, GAME)?.status).toBe('accepted');
		expect((await openDashboard(signedIn, '?saved=accepted')).value)
			.toMatchObject({ notice: expect.stringMatching(/accepted/i) });
	});

	test('is only for confirmed members and known games', async () => {
		expect(await openProfile(signedOut)).toEqual({ redirect: '/' });
		expect(await openProfile(unverified)).toEqual({ error: 503 });
		expect(await openProfile(signedIn, 'chess')).toEqual({ error: 404 });
		expect(await submit({}, signedOut)).toEqual({ redirect: '/' });
		expect(await submit({}, signedIn, 'chess')).toEqual({ error: 404 });
		expect(saved()).toBeNull();
	});

	test('starts empty, then reopens with the saved answers', async () => {
		const empty = (await openProfile()).value as { timeZones: string[] };
		expect(empty).toMatchObject({ status: 'none', saved: null, game: { key: GAME } });
		expect(empty.timeZones).toEqual(expect.arrayContaining(['America/New_York', 'UTC']));
		await submit();
		expect((await openProfile()).value).toMatchObject({
			status: 'pending',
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
	test('sends a new application and returns to the dashboard', async () => {
		expect(await submit()).toEqual({ redirect: '/dashboard?saved=applied' });
		expect(getApplication(services.db, ME, GAME)?.status).toBe('pending');
		expect(services.membership).toHaveBeenCalledWith(ME, true);
	});

	test('keeps the saved account when it is not changed', async () => {
		await submit();
		expect(
			await submit({ expected_status: 'pending', account: 'keep', best_role: 'duelist' })
		).toEqual({ redirect: '/dashboard?saved=updated' });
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
		expect(await submit({ expected_status: 'owner' })).toEqual(
			failure(400, { form: expect.any(String) })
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
				`INSERT INTO applications(discord_id, game, status, account_uid, submitted_at, updated_at)
				VALUES('100000000000000002', ?, 'accepted', '555', 1, 1)`
			)
			.run(GAME);
		const result = await submit();
		expect(result).toEqual(failure(409, { account: expect.any(String) }));
		expect(JSON.stringify(result)).not.toContain('Other');
		expect(saved()).toBeNull();
	});

	test('does not overwrite a review made while editing', async () => {
		await submit();
		services.db.prepare("UPDATE applications SET status='rejected'").run();
		const result = await submit({ expected_status: 'pending', account: 'keep' });
		expect(result).toEqual(failure(409, { form: expect.stringMatching(/reviewed/i) }));
		expect(result.value).toMatchObject({ data: { stale: true } });
		expect(getApplication(services.db, ME, GAME)?.status).toBe('rejected');
	});

	test('rechecks membership with Discord before saving', async () => {
		for (const [answer, status] of [
			['not_member', 403],
			['unknown', 503]
		] as const) {
			services.membership = async () => answer;
			expect(await submit()).toEqual(failure(status, { form: expect.any(String) }));
		}
		expect(saved()).toBeNull();
	});
});
