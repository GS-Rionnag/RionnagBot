import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/lib/server/db/index.ts';
import {
	applyRoleReset,
	formatRoleReset,
	planRoleReset
} from '../src/lib/server/servers/rionnag/rebuild/reset.ts';
import { applySiteReset, planSiteReset } from '../src/lib/server/servers/rionnag/rebuild/site-reset.ts';
import { fetchSnapshot } from '../src/lib/server/servers/rionnag/rebuild/snapshot.ts';
import { silentLogger } from './helpers.ts';
import { BOT, BOT_ROLE, fakeRest, GUILD, OTHER_BOT, OWNER, writesOf } from './rebuild-fake.ts';
import {
	addLegacyPlayer, NOW, openLegacySite, readyLegacyTeam, SITE_OWNER, START
} from './legacy-site.ts';

const VISITOR = '1554272420959879188';
const BOOSTER = '300000000000000009';
const TEAM = '1554272432309797015';
const RIONNAG = '1555657055287648326';
const MEMBER = '100000000000000077';

describe('planRoleReset', () => {
	it('resets the owner and members while keeping the protected role, bots and managed roles', async () => {
		const rest = fakeRest();
		const snapshot = await fetchSnapshot(rest, GUILD, { members: true });
		const plan = planRoleReset(snapshot, []);
		expect(plan.errors).toEqual([]);
		expect(plan.members).toEqual([
			{ id: OWNER, remove: ['1554281222023421992'], keep: [RIONNAG] },
			{ id: MEMBER, remove: [TEAM], keep: [BOOSTER] },
			{ id: '100000000000000078', remove: [VISITOR], keep: [] }
		]);
		expect(plan.skipped).toEqual({ bots: 2, nothingToRemove: 0 });
		await applyRoleReset(rest, GUILD, plan, { log: silentLogger, record: () => {} });
		const roles = (id: string) => rest.state.members.find((m) => m.id === id)!.roles;
		expect(roles(OWNER)).toEqual([RIONNAG]);
		expect(roles(BOT)).toEqual([BOT_ROLE]);
		expect(roles(OTHER_BOT)).toEqual([VISITOR]);
		expect(roles(MEMBER)).toEqual([BOOSTER]);
		const again = planRoleReset(await fetchSnapshot(rest, GUILD, { members: true }), []);
		expect(again.members).toEqual([]);
	});

	it('records each member’s removed roles before changing them', async () => {
		const rest = fakeRest();
		const plan = planRoleReset(await fetchSnapshot(rest, GUILD, { members: true }), []);
		const recorded: string[] = [];
		rest.failOnWrite = 2;
		await expect(
			applyRoleReset(rest, GUILD, plan, { log: silentLogger, record: (m) => recorded.push(m.id) })
		).rejects.toThrow();
		expect(recorded).toEqual([OWNER, MEMBER]);
	});

	it('removes exactly the reviewed roles when a member receives another role after planning', async () => {
		const rest = fakeRest();
		const plan = planRoleReset(await fetchSnapshot(rest, GUILD, { members: true }), []);
		const member = rest.state.members.find((m) => m.id === MEMBER)!;
		member.roles.push(VISITOR);
		await applyRoleReset(rest, GUILD, plan, { log: silentLogger, record: () => {} });
		expect(member.roles).toEqual([BOOSTER, VISITOR]);
	});

	it('deletes Visitor only once no channel permission uses it', async () => {
		const rest = fakeRest();
		const used = planRoleReset(await fetchSnapshot(rest, GUILD, { members: true }), [VISITOR]);
		expect(used.deleteRoles).toEqual([]);
		expect(used.errors.join()).toMatch(/still used by the permissions of 1 channels/);
		for (const channel of rest.state.channels) {
			channel.permission_overwrites = channel.permission_overwrites.filter((o) => o.id !== VISITOR);
		}
		const bot = rest.state.members.find((m) => m.id === OTHER_BOT)!;
		const held = planRoleReset(await fetchSnapshot(rest, GUILD, { members: true }), [VISITOR]);
		expect(held.deleteRoles).toEqual([]);
		expect(held.errors.join()).toMatch(/belongs to a bot/);
		bot.roles = [];
		const free = planRoleReset(await fetchSnapshot(rest, GUILD, { members: true }), [VISITOR]);
		expect(free.errors).toEqual([]);
		expect(free.deleteRoles).toEqual([VISITOR]);
		await applyRoleReset(rest, GUILD, free, { log: silentLogger, record: () => {} });
		expect(rest.state.roles.some((r) => r.id === VISITOR)).toBe(false);
		expect(writesOf(rest).at(-1)).toMatchObject({ method: 'DELETE', path: `/guilds/${GUILD}/roles/${VISITOR}` });
	});

	it('reports a role above the bot instead of failing half-way', async () => {
		const rest = fakeRest();
		rest.state.roles.find((r) => r.id === TEAM)!.position = 10;
		const plan = planRoleReset(await fetchSnapshot(rest, GUILD, { members: true }), []);
		expect(plan.errors.join()).toContain('not below the bot');
	});

	it('never deletes the protected role and only preserves its assignment for the owner and bots', async () => {
		const rest = fakeRest();
		const member = rest.state.members.find((m) => m.id === MEMBER)!;
		member.roles.push(RIONNAG);
		const plan = planRoleReset(await fetchSnapshot(rest, GUILD, { members: true }), [RIONNAG]);
		expect(plan.members.find((m) => m.id === MEMBER)?.remove).toContain(RIONNAG);
		expect(plan.members.find((m) => m.id === OWNER)?.keep).toContain(RIONNAG);
		expect(plan.deleteRoles).not.toContain(RIONNAG);
		expect(plan.errors.join()).toContain('cannot be deleted');
	});

	it('summarises the reset without naming members', async () => {
		const rest = fakeRest();
		const snapshot = await fetchSnapshot(rest, GUILD, { members: true });
		const text = formatRoleReset(planRoleReset(snapshot, []), snapshot);
		expect(text).toContain('Members whose roles are removed: 3');
		expect(text).not.toContain(MEMBER);
	});
});

describe('site reset', () => {
	let folder: string;
	let db: Db;
	beforeEach(() => {
		folder = mkdtempSync(join(tmpdir(), 'esports-reset-'));
		db = openLegacySite(join(folder, 'db.sqlite3'));
	});
	afterEach(() => {
		db.close();
		rmSync(folder, { recursive: true, force: true });
	});

	it('wipes every member including the owner and queues tracked Discord messages for cleanup', () => {
		const ids = readyLegacyTeam(db);
		expect(addLegacyPlayer(db, 99)).toBe(SITE_OWNER);
		db.prepare("UPDATE applications SET review_channel_id = '1', review_message_id = '2' WHERE discord_id = ?").run(ids[0]);
		db.prepare("INSERT INTO web_sessions VALUES ('fake-token-hash', ?, ?, ?)").run(SITE_OWNER, NOW, NOW + 3600);
		db.prepare("INSERT INTO availability VALUES (?, 'marvel-rivals', 1, 720, 840)").run(SITE_OWNER);
		db.prepare(`INSERT INTO notifications(discord_id, subject, channel_id, message_id, status, updated_at)
			VALUES (?, 'test', '3', '4', 'sent', ?)`).run(SITE_OWNER, NOW);
		db.prepare("INSERT INTO feed_history VALUES ('5', '6')").run();
		db.prepare("INSERT INTO scrim_advert_seen VALUES (?, '7')").run(START);
		const plan = planSiteReset(db);
		expect(plan.counts).toMatchObject({ applications: 7, host_votes: 6, web_sessions: 1, scrim_advert_seen: 1 });
		expect(JSON.stringify(plan)).not.toContain('fake-token-hash');
		expect(applySiteReset(db, plan)).toBe(true);
		expect(Object.values(planSiteReset(db).counts).every((count) => count === 0)).toBe(true);
		expect(ids).toHaveLength(6);
		expect(db.prepare('SELECT count(*) FROM applications').pluck().get()).toBe(0);
		expect(db.prepare('SELECT count(*) FROM profiles').pluck().get()).toBe(0);
		expect(db.prepare('SELECT message_id FROM discord_trash ORDER BY message_id').pluck().all()).toEqual(['2', '4']);
		expect(db.prepare('SELECT last_message_id FROM feed_history').pluck().all()).toEqual(['6']);
	});

	it('binds booking IDs and deletes their players and advert jobs', () => {
		readyLegacyTeam(db);
		addLegacyPlayer(db, 99);
		db.prepare(`INSERT INTO scrim_sessions (id, game, starts_at, ends_at, status, confirmed_by, confirmed_at)
			VALUES (1, 'marvel-rivals', ?, ?, 'confirmed', ?, ?)`).run(START, START + 7200, SITE_OWNER, NOW);
		db.prepare(`INSERT INTO session_players (session_id, discord_id, role, status, updated_at)
			VALUES (1, ?, 'vanguard', 'playing', ?)`).run('100000000000000001', NOW);
		db.prepare(`INSERT INTO advert_queue(session_id, content, lineup, requested_by, requested_at, updated_at)
			VALUES (1, 'test advert', '{}', ?, ?, ?)`).run(SITE_OWNER, NOW, NOW);
		const plan = planSiteReset(db);
		expect(plan.bookings).toEqual([1]);
		expect(plan.counts).toMatchObject({ scrim_sessions: 1, session_players: 1, advert_queue: 1 });
		expect(applySiteReset(db, plan)).toBe(true);
		expect(planSiteReset(db).counts).toMatchObject({ scrim_sessions: 0, session_players: 0, advert_queue: 0 });
	});

	it('refuses a stale manifest inside the write transaction even when the row counts match', () => {
		const [first] = readyLegacyTeam(db);
		const plan = planSiteReset(db);
		db.prepare('UPDATE applications SET revision = revision + 1 WHERE discord_id = ?').run(first);
		const updated = planSiteReset(db);
		expect(updated.counts).toEqual(plan.counts);
		expect(updated.applications).not.toEqual(plan.applications);
		expect(applySiteReset(db, plan)).toBe(false);
		expect(planSiteReset(db)).toEqual(updated);
	});
});
