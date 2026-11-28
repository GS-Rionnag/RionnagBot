import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { getApplication, getProfile } from '../src/lib/server/profiles/store.ts';
import {
	applyRoleReset,
	applySiteReset,
	formatRoleReset,
	planRoleReset,
	planSiteReset
} from '../src/lib/server/servers/rionnag/rebuild/reset.ts';
import { fetchSnapshot } from '../src/lib/server/servers/rionnag/rebuild/snapshot.ts';
import { silentLogger } from './helpers.ts';
import { BOT, BOT_ROLE, fakeRest, GUILD, OTHER_BOT, OWNER, writesOf } from './rebuild-fake.ts';
import { addPlayer, NOW, OWNER as SITE_OWNER, readyTeam, START } from './scrim-fixtures.ts';

const VISITOR = '1554272420959879188';
const BOOSTER = '300000000000000009';
const TEAM = '1554272432309797015';
const RIONNAG = '1555657055287648326';
const MEMBER = '100000000000000077';

describe('planRoleReset', () => {
	it('leaves the owner and every bot alone and keeps managed roles', async () => {
		const rest = fakeRest();
		const snapshot = await fetchSnapshot(rest, GUILD, { members: true });
		const plan = planRoleReset(snapshot, []);
		expect(plan.errors).toEqual([]);
		expect(plan.members).toEqual([
			{ id: MEMBER, remove: [TEAM], keep: [BOOSTER] },
			{ id: '100000000000000078', remove: [VISITOR], keep: [] }
		]);
		expect(plan.skipped).toEqual({ owner: 1, bots: 2, nothingToRemove: 0 });
		await applyRoleReset(rest, GUILD, plan, { log: silentLogger, record: () => {} });
		const roles = (id: string) => rest.state.members.find((m) => m.id === id)!.roles;
		expect(roles(OWNER)).toEqual([RIONNAG, '1554281222023421992']);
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
		expect(recorded).toEqual([MEMBER, '100000000000000078']);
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
		expect(held.errors.join()).toMatch(/belongs to the owner or a bot/);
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

	it('always preserves the protected Rionnag role', async () => {
		const rest = fakeRest();
		const member = rest.state.members.find((m) => m.id === MEMBER)!;
		member.roles.push(RIONNAG);
		const plan = planRoleReset(await fetchSnapshot(rest, GUILD, { members: true }), [RIONNAG]);
		expect(plan.members.find((m) => m.id === MEMBER)?.keep).toContain(RIONNAG);
		expect(plan.deleteRoles).not.toContain(RIONNAG);
		expect(plan.errors.join()).toContain('cannot be deleted');
	});

	it('summarises the reset without naming members', async () => {
		const rest = fakeRest();
		const snapshot = await fetchSnapshot(rest, GUILD, { members: true });
		const text = formatRoleReset(planRoleReset(snapshot, []), snapshot);
		expect(text).toContain('Members whose roles are removed: 2');
		expect(text).not.toContain(MEMBER);
	});
});

describe('site reset', () => {
	let folder: string;
	let db: Db;
	beforeEach(() => {
		folder = mkdtempSync(join(tmpdir(), 'esports-reset-'));
		db = openDatabase(join(folder, 'db.sqlite3'));
	});
	afterEach(() => {
		db.close();
		rmSync(folder, { recursive: true, force: true });
	});

	it('resets everyone’s application but the owner’s and keeps their profiles', () => {
		const ids = readyTeam(db);
		expect(addPlayer(db, 99)).toBe(SITE_OWNER);
		db.prepare("UPDATE applications SET review_channel_id = '1', review_message_id = '2' WHERE discord_id = ?").run(ids[0]);

		expect(planSiteReset(db, SITE_OWNER, NOW)).toEqual({ applications: 6, votes: 6, cancelledScrims: 0 });
		expect(applySiteReset(db, SITE_OWNER, NOW)).toEqual({ applications: 6, votes: 6, cancelledScrims: 0 });
		expect(getApplication(db, ids[0], 'marvel-rivals')).toBeNull();
		expect(getProfile(db, ids[0], 'marvel-rivals')).not.toBeNull();
		expect(getApplication(db, SITE_OWNER, 'marvel-rivals')?.status).toBe('accepted');
		// The review post holds member answers, so it is queued for deletion.
		expect(db.prepare('SELECT message_id FROM discord_trash').pluck().all()).toEqual(['2']);
	});

	it('cancels upcoming confirmed scrims that other players are booked into', () => {
		readyTeam(db);
		addPlayer(db, 99);
		db.prepare(`INSERT INTO scrim_sessions (id, game, starts_at, ends_at, status, confirmed_by, confirmed_at)
			VALUES (1, 'marvel-rivals', ?, ?, 'confirmed', ?, ?)`).run(START, START + 7200, SITE_OWNER, NOW);
		db.prepare(`INSERT INTO session_players (session_id, discord_id, role, status, updated_at)
			VALUES (1, ?, 'vanguard', 'playing', ?)`).run('100000000000000001', NOW);
		expect(planSiteReset(db, SITE_OWNER, NOW).cancelledScrims).toBe(1);
		applySiteReset(db, SITE_OWNER, NOW);
		expect(db.prepare('SELECT status FROM scrim_sessions WHERE id = 1').pluck().get()).toBe('cancelled');
	});
});
