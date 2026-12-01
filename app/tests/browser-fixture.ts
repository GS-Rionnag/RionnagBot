/**
 * The whole website on loopback with nothing real behind it, for browser testing. Build the
 * frontend first, then from app/:
 *
 *   node tests/browser-fixture.ts [port]                    synthetic teams and players
 *   node tests/browser-fixture.ts [port] --copy <database>  a private copy of that database
 *
 * Discord is a stand-in, the bot and sidecar are off, and every change lands in a temporary
 * folder that is deleted on exit. A source database is only ever read.
 *
 * Sign in at /__fixture, which lists who can be signed in.
 */
import Database from 'better-sqlite3';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { createFrontendServer } from '../../frontend/server.ts';
import { createApi } from '../src/api/app.ts';
import { createApiServer } from '../src/api/server.ts';
import { candidateStarts } from '../src/lib/scrims.ts';
import { confirmBooking, lineupKey, setVote } from '../src/lib/server/features/scrims/booking.ts';
import { volunteersAt } from '../src/lib/server/features/scrims/eligibility.ts';
import { selectLineup } from '../src/lib/server/features/scrims/lineup.ts';
import { teamSky } from '../src/lib/server/features/scrims/views.ts';
import type { TeamDiscord } from '../src/lib/server/features/teams/discord.ts';
import { getServices, startServices } from '../src/lib/server/services.ts';
import { upsertMember } from '../src/lib/server/web/members.ts';
import { createSession } from '../src/lib/server/web/sessions.ts';
import { addPlayer, addTeam, joinTeam, MANAGER, playerId, GUILD, OTHER_GUILD } from './scrim-fixtures.ts';

const { values, positionals } = parseArgs({
	options: { copy: { type: 'string' } },
	allowPositionals: true
});
const port = Number(positionals[0] ?? 5201);
const apiPort = port + 1;
const origin = `http://127.0.0.1:${port}`;

const root = mkdtempSync(join(tmpdir(), 'rionnag-preview-'));
mkdirSync(join(root, 'data'));
const databasePath = join(root, 'data', 'esports.sqlite3');
if (values.copy) {
	const source = new Database(resolve(values.copy), { readonly: true, fileMustExist: true });
	await source.backup(databasePath);
	source.close();
	// Nobody's real sign-in comes along.
	const copy = new Database(databasePath);
	copy.exec('DELETE FROM web_sessions');
	copy.close();
}

/** The owner page needs an owner: whoever set up the first team in the copy. */
function ownerOf(): string {
	if (!values.copy) return MANAGER;
	const db = new Database(databasePath, { readonly: true });
	const id = db.prepare('SELECT created_by FROM teams WHERE inactive_since IS NULL').pluck().get();
	db.close();
	return typeof id === 'string' ? id : MANAGER;
}

const envFile = join(root, 'preview.env');
writeFileSync(envFile, [
	'DISCORD_TOKEN=preview-token',
	'DISCORD_CLIENT_ID=111111111111111111',
	'DISCORD_CLIENT_SECRET=preview-secret',
	'BOT_ENABLED=false',
	'SIDECAR_ENABLED=false',
	// Ports nothing listens on, so no wake can reach a real sidecar or bot.
	`SIDECAR_PORT=${port + 2}`,
	`PORT=${port}`,
	`API_PORT=${apiPort}`,
	`OWNER_DISCORD_ID=${ownerOf()}`,
	`PUBLIC_ORIGIN=${origin}`
].join('\n'));

const unsupported = async () => {
	throw new Error('This Discord operation is unavailable in the preview.');
};
const teamDiscord: TeamDiscord = {
	botId: '111111111111111111',
	guild: async () => null,
	member: async (guildId, id) => {
		const found = getServices().db
			.prepare('SELECT username, display_name AS displayName FROM members WHERE discord_id = ?')
			.get(id) as { username: string; displayName: string } | undefined;
		return found ? { id, ...found, avatarHash: null, roles: [] } : null;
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
await startServices({
	dev: true,
	teamDiscord,
	env: { ESPORTS_ROOT: root, ESPORTS_ENV_FILE: envFile, NODE_LINK_PORT: String(port + 3) }
});
const services = getServices();
const { db } = services;
services.rivals = async () => ({
	ok: true,
	players: [{ uid: '555', name: 'Nightjar' }, { uid: '556', name: 'Nightjaar' }]
});

const now = () => Math.floor(Date.now() / 1000);

/** A team a few days into its fortnight: lineups filling, one full, one confirmed. */
function synthetic() {
	addTeam(db);
	addTeam(db, OTHER_GUILD);
	db.prepare('UPDATE teams SET name = ? WHERE guild_id = ?').run('Northstar', GUILD);
	db.prepare('UPDATE teams SET name = ? WHERE guild_id = ?').run('Comets', OTHER_GUILD);
	const people = [
		[MANAGER, 'Rowan'], [playerId(50), 'Newcomer'], [playerId(52), 'Solo']
	] as const;
	for (const [id, name] of people) {
		upsertMember(db, { id, username: name.toLowerCase(), displayName: name, avatar: null }, now());
	}
	joinTeam(db, MANAGER, 'manager');
	joinTeam(db, playerId(50), 'tryout');
	const evenings = (days: number[], from: number, until: number) =>
		days.map((day) => ({ day, start: from * 60, end: until * 60 }));
	const roster = [
		['Moss', 'vanguard', evenings([0, 1, 2, 3, 4, 5, 6], 18, 24)],
		['Atlas', 'vanguard', evenings([1, 2, 4, 5, 6], 17, 23)],
		['Ember', 'duelist', evenings([0, 1, 2, 4, 5, 6], 19, 24)],
		['Kite', 'duelist', evenings([1, 3, 4, 5, 6], 16, 23)],
		['Sol', 'strategist', evenings([0, 1, 3, 4, 5], 18, 23)],
		['Nova', 'strategist', evenings([2, 4, 5, 6], 15, 22)],
		['Harbor', 'vanguard', evenings([5, 6], 12, 18)],
		['Finch', 'duelist', evenings([0, 2, 3], 20, 25)]
	] as const;
	const ids = roster.map(([name, bestRole, availability], index) => {
		const id = addPlayer(db, 60 + index, { bestRole, availability: [...availability] });
		db.prepare('UPDATE members SET display_name = ? WHERE discord_id = ?').run(name, id);
		return id;
	});
	db.prepare(`INSERT INTO profiles(discord_id, game, account_uid, account_name, time_zone, best_role, second_role, answers, created_at, updated_at)
		SELECT ?, game, 'uid-rowan', 'Rowan', 'America/New_York', 'strategist', 'vanguard', answers, created_at, updated_at
		FROM profiles WHERE discord_id = ?`).run(MANAGER, ids[0]);
	db.prepare(`INSERT INTO availability(discord_id, game, day, start_minute, end_minute)
		SELECT ?, game, day, start_minute, end_minute FROM availability WHERE discord_id = ?`).run(MANAGER, ids[0]);
	db.prepare('UPDATE profiles SET time_zone = ?').run('America/New_York');
	return { guildId: GUILD, ids };
}

/**
 * Votes that show every state of a time, spread over distinct evenings. Uses only people the
 * database already has, so a copy keeps its own names.
 */
function showcase(guildId: string) {
	const sky = teamSky(db, { guildId, discordId: '', now: now() });
	const full = sky.slots.filter((slot) => slot.others.every((count) => count >= 2));
	const members = db.prepare(`SELECT t.discord_id FROM team_members t JOIN members m USING (discord_id)
		WHERE t.guild_id = ? AND m.username <> 'newcomer'`).pluck().all(guildId) as string[];
	const dayOf = (start: number) => Math.floor((start - 5 * 3600) / 86400);
	const used = new Set<number>();
	const plan = [6, 6, 5, 3];
	for (const [index, seats] of plan.entries()) {
		const slot = full.find((item) => !used.has(dayOf(item.start)) && candidateStarts(now()).includes(item.start));
		if (!slot) break;
		used.add(dayOf(slot.start));
		let filled = 0;
		for (const id of members) {
			if (filled >= seats) break;
			if (setVote(db, guildId, id, slot.start, true, now()) !== 'ok') continue;
			const seated = selectLineup(volunteersAt(db, guildId, slot.start)).length;
			if (seated === filled) setVote(db, guildId, id, slot.start, false, now());
			else filled = seated;
		}
		if (index === 1) {
			const key = lineupKey(selectLineup(volunteersAt(db, guildId, slot.start)));
			confirmBooking(db, guildId, members[0], slot.start, key, now());
		}
	}
}

if (!values.copy) synthetic();
const team = db.prepare('SELECT guild_id AS guildId, invite_code AS invite FROM teams WHERE inactive_since IS NULL ORDER BY name DESC').get() as { guildId: string; invite: string } | undefined;
if (team) showcase(values.copy ? team.guildId : GUILD);

const people = () => db.prepare(`SELECT m.discord_id AS id, m.display_name AS name,
	group_concat(t.tier, ', ') AS tiers
	FROM members m LEFT JOIN team_members t USING (discord_id)
	GROUP BY m.discord_id ORDER BY m.display_name`).all() as { id: string; name: string; tiers: string | null }[];

const escape = (text: string) => text.replace(/[&<>"]/g, (mark) => `&#${mark.charCodeAt(0)};`);

const api = createApiServer(createApi(), origin);
const web = createFrontendServer({
	root: resolve(import.meta.dirname, '../../frontend/dist'),
	apiOrigin: `http://127.0.0.1:${apiPort}`
});
const webPort = port + 4;

/** The website, with a page in front that signs a visitor in as anyone in the preview. */
const front = createServer((incoming, outgoing) => {
	const url = new URL(incoming.url ?? '/', origin);
	if (url.pathname !== '/__fixture') {
		const upstream = httpRequest(
			{ host: '127.0.0.1', port: webPort, path: incoming.url, method: incoming.method, headers: incoming.headers },
			(response) => {
				outgoing.writeHead(response.statusCode ?? 502, response.headers);
				response.pipe(outgoing);
			}
		);
		upstream.on('error', () => outgoing.writeHead(502).end());
		incoming.pipe(upstream);
		return;
	}
	const as = url.searchParams.get('as');
	const found = people().find((person) => person.name === as || person.id === as);
	if (found) {
		const token = createSession(db, found.id, now());
		const to = url.searchParams.get('to') ?? '/dashboard';
		outgoing.writeHead(303, {
			'set-cookie': `esports_session=${token}; HttpOnly; SameSite=Lax; Path=/`,
			location: to.startsWith('/') && !to.startsWith('//') ? to : '/dashboard'
		}).end();
	} else if (as === 'visitor') {
		outgoing.writeHead(303, { 'set-cookie': 'esports_session=; Max-Age=0; Path=/', location: '/' }).end();
	} else {
		outgoing.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end(
			`<!doctype html><meta name="viewport" content="width=device-width"><h1>Preview sign-in</h1><ul>` +
			people().map((person) => `<li><a href="/__fixture?as=${person.id}">${escape(person.name)}</a> ${escape(person.tiers ?? 'no team')}</li>`).join('') +
			`<li><a href="/__fixture?as=visitor">Signed out</a></li></ul>` +
			(team ? `<p><a href="/?invite=${team.invite}">Open the team's invite link</a></p>` : '')
		);
	}
});

api.listen(apiPort, '127.0.0.1');
web.listen(webPort, '127.0.0.1');
front.listen(port, '127.0.0.1', () => console.log(`Preview at ${origin}/__fixture`));

let stopping = false;
async function stop() {
	if (stopping) return;
	stopping = true;
	for (const server of [front, web, api]) server.close();
	await services.shutdown();
	rmSync(root, { recursive: true, force: true });
	process.exit(0);
}
process.once('SIGINT', () => void stop());
process.once('SIGTERM', () => void stop());
// For scripted runs: end after this many seconds.
const lifetime = Number(process.env.PREVIEW_SECONDS ?? 0);
if (lifetime > 0) setTimeout(() => void stop(), lifetime * 1000);
