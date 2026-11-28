/** The signed-in pages and endpoints as SvelteKit calls them, against temporary services. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { getServices, startServices, type Services } from '../src/lib/server/services.ts';
import { upsertMember, type Member } from '../src/lib/server/web/members.ts';
import { POST as search } from '../src/routes/api/rivals-search/+server.ts';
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
