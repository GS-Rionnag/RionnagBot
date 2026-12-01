/**
 * Loopback-only browser fixture. From app/: node tests/browser-fixture.ts
 * Build first. Serves production routes with isolated data and stub search.
 */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { TeamDiscord } from '../src/lib/server/features/teams/discord.ts';
import { createSession } from '../src/lib/server/web/sessions.ts';
import { upsertMember } from '../src/lib/server/web/members.ts';
import { GUILD, OTHER_GUILD, MANAGER, playerId, joinTeam, addTeam, addPlayer } from './scrim-fixtures.ts';

const port = Number(process.argv[2] ?? 5201);
const origin = `http://127.0.0.1:${port}`;
// A practice at Sunday 8:30 PM Eastern always falls inside the test horizon.
const fixtureTime = Date.parse('2026-11-29T19:00:00Z');
Date.now = () => fixtureTime;
const root = mkdtempSync(join(tmpdir(), 'match-sheet-'));
const envFile = join(root, 'browser.env');
writeFileSync(envFile, [
	'DISCORD_TOKEN=fixture-token',
	'DISCORD_CLIENT_ID=111111111111111111',
	'DISCORD_CLIENT_SECRET=fixture-secret',
	'BOT_ENABLED=false',
	'SIDECAR_ENABLED=false',
	'OWNER_DISCORD_ID=100000000000000099',
	`PUBLIC_ORIGIN=${origin}`
].join('\n'));

// The production handler and the fixture must use the same service instance.
const modulePath = join(process.cwd(), 'build/server/chunks/services.js');
const source = readFileSync(modulePath, 'utf8');
const built = await import(pathToFileURL(modulePath).href);
const startAlias = /\bstartServices as (\w+)/.exec(source)?.[1];
const getAlias = /\bgetServices as (\w+)/.exec(source)?.[1];
if (!startAlias || !getAlias) throw new Error('Build the app before running this fixture.');
const startServices: typeof import('../src/lib/server/services.ts').startServices = built[startAlias];
const getServices: typeof import('../src/lib/server/services.ts').getServices = built[getAlias];
const identities = { player: playerId(50), outsider: playerId(51), solo: playerId(52), manager: MANAGER, returning: playerId(53) };
const unsupported = async () => { throw new Error('This Discord operation is unavailable in the browser fixture.'); };
const teamDiscord: TeamDiscord = {
	botId: '111111111111111111',
	guild: async (id) => id === GUILD ? { name: 'Northstar', ownerId: MANAGER, roles: [] } : null,
	member: async (guildId, id) => {
		const found = Object.entries(identities).find(([, candidate]) => candidate === id);
		const visible = guildId === GUILD && id !== identities.solo && id !== identities.outsider;
		return found && visible ? { id, username: found[0], displayName: found[0], avatarHash: null, roles: [] } : null;
	},
	channels: async () => [],
	createRole: unsupported,
	createChannel: unsupported,
	setOverwrite: unsupported,
	createWebhook: unsupported,
	webhookChannel: unsupported,
	createInvite: unsupported,
	inviteExists: async () => false,
	addRole: async () => {},
	removeRole: async () => {},
	post: async () => {}
};
await startServices({ dev: true, teamDiscord, env: { ESPORTS_ROOT: root, ESPORTS_ENV_FILE: envFile } });
const services = getServices();
const { db } = services;
process.env.ORIGIN = origin;
const { handler } = await import(pathToFileURL(join(process.cwd(), 'build/handler.js')).href);

addTeam(db);
addTeam(db, OTHER_GUILD);
db.prepare('UPDATE teams SET name=? WHERE guild_id=?').run('Northstar', GUILD);
db.prepare('UPDATE teams SET name=? WHERE guild_id=?').run('Comets', OTHER_GUILD);
const now = Math.floor(Date.now() / 1000);
for (const [name, id] of Object.entries(identities)) {
	upsertMember(db, { id, username: name, displayName: name, avatar: null }, now);
}
joinTeam(db, identities.outsider, 'member', OTHER_GUILD);
joinTeam(db, identities.manager, 'manager');
addPlayer(db, 53, { bestRole: 'strategist' });
const nova = addPlayer(db, 54, {
	bestRole: 'duelist',
	availability: Array.from({ length: 7 }, (_, day) => ({ day, start: 0, end: 1440 }))
});
db.prepare('UPDATE members SET display_name=? WHERE discord_id=?').run('Nova', nova);
const sol = addPlayer(db, 55, {
	bestRole: 'vanguard',
	availability: [{ day: 5, start: 19 * 60, end: 21 * 60 }]
});
db.prepare('UPDATE members SET display_name=? WHERE discord_id=?').run('Sol', sol);
for (const [index, bestRole] of ([[56, 'vanguard'], [57, 'duelist'], [58, 'strategist']] as const)) {
	addPlayer(db, index, {
		bestRole,
		availability: [{ day: 5, start: 18 * 60, end: 22 * 60 }]
	});
}
services.rivals = async () => ({
	ok: true,
	players: [{ uid: '555', name: 'Nightjar' }, { uid: '556', name: 'Nightjaar' }]
});
const server = createServer((request, response) => {
	const url = new URL(request.url ?? '/', origin);
	if (url.pathname === '/auth/login' || url.pathname === '/auth/callback') {
		response.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
		response.end('Use a synthetic login at /__fixture?as=player.');
		return;
	}
	if (url.pathname !== '/__fixture') {
		handler(request, response);
		return;
	}
	const name = url.searchParams.get('as');
	response.setHeader('Cache-Control', 'no-store');
	if (name && Object.hasOwn(identities, name)) {
		const token = createSession(db, identities[name as keyof typeof identities], now);
		response.setHeader('Set-Cookie', `esports_session=${token}; HttpOnly; SameSite=Lax; Path=/`);
		const invite = services.teams.store.get(GUILD)?.inviteCode;
		response.writeHead(303, { Location: name === 'player' ? `/?invite=${invite}` : '/dashboard' });
	} else {
		response.setHeader('Set-Cookie', 'esports_session=; Max-Age=0; Path=/');
		response.writeHead(303, { Location: '/' });
	}
	response.end();
});
server.listen(port, '127.0.0.1');
console.log(`Synthetic browser fixture at ${origin}/__fixture?as=player`);

async function stop() {
	await new Promise<void>((resolve) => server.close(() => resolve()));
	await services.shutdown();
	rmSync(root, { recursive: true, force: true });
}
process.once('SIGINT', () => void stop());
process.once('SIGTERM', () => void stop());
