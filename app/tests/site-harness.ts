/** Temporary services with a stand-in for Discord, for tests that call the site's routes. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { vi } from 'vitest';
import { getServices, startServices } from '../src/lib/server/services.ts';
import { isHttpError, isRedirect } from '../src/lib/server/web/http.ts';
import { upsertMember, type Member } from '../src/lib/server/web/members.ts';
import { silentLogger } from './helpers.ts';
import { fakeRelayDiscord } from './relay-fake.ts';
import { fakeTeamDiscord, MANAGEMENT } from './team-discord-fake.ts';

export type { Locals } from '../src/lib/server/web/pages/types.ts';
export const ORIGIN = 'http://localhost:8100';
export const GUILD = '200000000000000001';
export const OTHER_GUILD = '200000000000000002';
export const ME = '100000000000000001';
export const BOSS = '100000000000000002';

export const me: Member = { discordId: ME, username: 'p', displayName: 'Pat', avatarHash: null };
export const boss: Member = {
	discordId: BOSS,
	username: 'bo',
	displayName: 'Bo',
	avatarHash: null
};
export const signedIn = { user: me };
export const signedOut = { user: null };

/**
 * Fresh services whose Discord has two servers, each set up as a team by Bo. Pat is signed up
 * to the site and in the first server, but on no team.
 */
export async function startSite({ env = [] }: { env?: string[] } = {}) {
	const root = mkdtempSync(join(tmpdir(), 'esports-site-'));
	mkdirSync(join(root, 'app'));
	const envFile = join(root, 'app', 'esports.env');
	writeFileSync(
		envFile,
		`DISCORD_TOKEN=fake-token\nDISCORD_CLIENT_ID=111111111111111111\n` +
			`DISCORD_CLIENT_SECRET=fake-secret\nPUBLIC_ORIGIN=${ORIGIN}\n` +
			env.map((line) => `${line}\n`).join('')
	);
	const discord = fakeTeamDiscord();
	await startServices({
		dev: false,
		env: { ESPORTS_ENV_FILE: envFile, ESPORTS_ROOT: root },
		teamDiscord: discord,
		relayDiscord: fakeRelayDiscord().discord,
		log: silentLogger
	});
	const services = getServices();
	for (const person of [me, boss]) {
		upsertMember(
			services.db,
			{
				id: person.discordId,
				username: person.username,
				displayName: person.displayName,
				avatar: null
			},
			1_800_000_000
		);
	}
	for (const [guildId, name] of [
		[GUILD, 'Stars'],
		[OTHER_GUILD, 'Comets']
	]) {
		discord.addServer(guildId, { name });
		const staff = discord.addServerRole(guildId, 'Staff', MANAGEMENT);
		discord.join(guildId, BOSS, 'Bo', [staff]);
		await services.teams.setup.runSetup(guildId, BOSS, 'marvel-rivals', 'Gold I', 'Diamond I');
	}
	discord.join(GUILD, ME, 'Pat');
	services.rivals = vi.fn(async () => ({
		ok: true as const,
		players: [{ uid: '555', name: 'Player' }]
	}));
	return {
		services,
		discord,
		async stop() {
			await services.shutdown();
			rmSync(root, { recursive: true, force: true });
		}
	};
}

export type Site = Awaited<ReturnType<typeof startSite>>;

export const call = (handler: unknown, event: object) =>
	(handler as (event: object) => unknown)(event);

/** Runs a load or action and reports how it answered. */
export async function outcome(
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

export function cookieJar(initial: Record<string, string> = {}) {
	const values = new Map(Object.entries(initial));
	return {
		values,
		get: vi.fn((name: string) => values.get(name)),
		set: vi.fn<(name: string, value: string, options: object) => void>((name, value) => {
			values.set(name, value);
		}),
		delete: vi.fn<(name: string, options: object) => void>((name) => {
			values.delete(name);
		})
	};
}
