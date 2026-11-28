/** Tiers and Discord roles in step, departures, and what happens when the bot leaves. */
import { GatewayIntentBits, Partials } from 'discord.js';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { createTeams, teamsFeature, type Teams } from '../src/lib/server/features/teams/index.ts';
import { LastManagerError } from '../src/lib/server/features/teams/store.ts';
import { silentLogger } from './helpers.ts';
import {
	BOT,
	fakeTeamDiscord,
	MANAGEMENT,
	type FakeTeamDiscord
} from './team-discord-fake.ts';

const GUILD = '200000000000000001';
const OTHER = '200000000000000002';
const OWNER = '100000000000000001';
const BOSS = '100000000000000002';
const PIA = '100000000000000003';
const NOW = 1_800_000_000;
const DAY = 86400;

let db: Db;
let discord: FakeTeamDiscord;
let teams: Teams;
let clock: number;
let removed: ReturnType<typeof vi.fn<() => void>>;

beforeEach(async () => {
	db = openDatabase(':memory:');
	clock = NOW;
	discord = fakeTeamDiscord();
	discord.addServer(GUILD, { ownerId: OWNER });
	const staff = discord.addServerRole(GUILD, 'Staff', MANAGEMENT);
	discord.join(GUILD, BOSS, 'Bo', [staff]);
	discord.join(GUILD, PIA, 'Pia');
	teams = createTeams({ db, discord, log: silentLogger, now: () => clock });
	await teams.setup.runSetup(GUILD, BOSS, 'marvel-rivals', 'Gold I', 'Gold I');
	removed = vi.fn<() => void>();
	teams.hooks.onMemberRemoved.add(removed);
	member(PIA, 'Pia');
	db.prepare('DELETE FROM team_log').run();
});
afterEach(() => db.close());

function member(id: string, name: string) {
	db.prepare(
		`INSERT INTO members(discord_id, username, display_name, created_at, updated_at)
		VALUES(?, ?, ?, 1, 1)`
	).run(id, name.toLowerCase(), name);
}

const team = () => teams.store.get(GUILD)!;
const tier = (id = PIA) => teams.store.tierOf(GUILD, id);
const roles = (id = PIA) =>
	discord.roleNames(GUILD, id).filter((name) => name !== 'Staff' && name !== 'Rionnag');
const held = (id = PIA) => [...discord.server(GUILD).members.get(id)!.roles];
const lines = () => db.prepare('SELECT text FROM team_log ORDER BY id').pluck().all() as string[];
const roleId = (name: 'Manager' | 'Member' | 'Tryout') =>
	({ Manager: team().managerRoleId!, Member: team().memberRoleId!, Tryout: team().tryoutRoleId! })[
		name
	];

/** A manager changes roles in Discord, and the gateway reports it. */
async function byHand(
	changes: { add?: string[]; remove?: string[] },
	{ userId = PIA, cached = true } = {}
) {
	const person = discord.server(GUILD).members.get(userId)!;
	const previous = [...person.roles];
	const gone = changes.remove ?? [];
	person.roles = [...person.roles.filter((id) => !gone.includes(id)), ...(changes.add ?? [])];
	await teams.sync.memberUpdated(GUILD, userId, {
		previous: cached ? previous : null,
		current: [...person.roles]
	});
}

/** Delivers a member update event for every role the bot changes, as the gateway would. */
function echoBotChanges() {
	const events: Promise<void>[] = [];
	for (const method of ['addRole', 'removeRole'] as const) {
		const real = discord[method].getMockImplementation()!;
		discord[method].mockImplementation(async (guildId, userId, role) => {
			const previous = held(userId);
			await real(guildId, userId, role);
			events.push(
				teams.sync.memberUpdated(guildId, userId, { previous, current: held(userId) })
			);
		});
	}
	return () => Promise.all(events);
}

describe('changes made on the site', () => {
	test('joining adds a Tryout with the role, and keeps an existing tier', async () => {
		expect(await teams.sync.join(GUILD, PIA)).toEqual({ tier: 'tryout', rolesApplied: true });
		expect(roles()).toEqual(['Tryout']);
		await teams.sync.setTier(GUILD, PIA, 'member', BOSS);
		discord.server(GUILD).members.get(PIA)!.roles = [];
		expect(await teams.sync.join(GUILD, PIA)).toEqual({ tier: 'member', rolesApplied: true });
		expect(roles()).toEqual(['Member']);
	});

	test('promoting and demoting set exactly the tier’s roles', async () => {
		await teams.sync.join(GUILD, PIA);
		await teams.sync.setTier(GUILD, PIA, 'member', BOSS);
		expect(roles()).toEqual(['Member']);
		await teams.sync.setTier(GUILD, PIA, 'manager', BOSS);
		expect(roles()).toEqual(['Manager', 'Member']);
		await teams.sync.setTier(GUILD, PIA, 'tryout', BOSS);
		expect(roles()).toEqual(['Tryout']);
	});

	test('removing takes the roles away and tells listeners', async () => {
		await teams.sync.setTier(GUILD, PIA, 'member', null);
		expect(await teams.sync.remove(GUILD, PIA, { by: BOSS })).toEqual({
			removed: true,
			rolesApplied: true
		});
		expect(tier()).toBeNull();
		expect(roles()).toEqual([]);
		expect(removed).toHaveBeenCalledExactlyOnceWith(GUILD, PIA);
		expect((await teams.sync.remove(GUILD, PIA)).removed).toBe(false);
		expect(removed).toHaveBeenCalledTimes(1);
	});

	test('the last manager cannot be removed or demoted', async () => {
		await expect(teams.sync.setTier(GUILD, BOSS, 'member', BOSS)).rejects.toThrow(
			LastManagerError
		);
		await expect(teams.sync.remove(GUILD, BOSS)).rejects.toThrow(LastManagerError);
		expect(tier(BOSS)).toBe('manager');
		expect(roles(BOSS)).toEqual(['Manager', 'Member']);
		expect((await teams.sync.remove(GUILD, BOSS, { force: true })).removed).toBe(true);
		expect(roles(BOSS)).toEqual([]);
	});

	test('do not come back as hand-made changes', async () => {
		const delivered = echoBotChanges();
		await teams.sync.join(GUILD, PIA);
		await teams.sync.setTier(GUILD, PIA, 'manager', BOSS);
		await teams.sync.setTier(GUILD, PIA, 'tryout', BOSS);
		await teams.sync.setTier(GUILD, PIA, 'member', BOSS);
		await teams.sync.remove(GUILD, PIA, { by: BOSS });
		await delivered();
		expect(tier()).toBeNull();
		expect(lines()).toEqual([
			`<@${PIA}> joined the team as Tryout.`,
			`<@${PIA}> was promoted to Manager by <@${BOSS}>.`,
			`<@${PIA}> was demoted to Tryout by <@${BOSS}>.`,
			`<@${PIA}> was promoted to Member by <@${BOSS}>.`,
			`<@${PIA}> was removed from the team by <@${BOSS}>.`
		]);
	});
});

describe('roles changed by hand', () => {
	beforeEach(async () => {
		await teams.sync.join(GUILD, PIA);
		db.prepare('DELETE FROM team_log').run();
	});

	test('adding a higher role promotes', async () => {
		await byHand({ add: [roleId('Member')] });
		expect(tier()).toBe('member');
		await byHand({ add: [roleId('Manager')] });
		expect(tier()).toBe('manager');
		expect(roles()).toContain('Member');
		expect(lines()).toEqual([
			`<@${PIA}> was promoted to Member.`,
			`<@${PIA}> was promoted to Manager.`
		]);
	});

	test('adding only the Manager role gives Member too', async () => {
		await byHand({ add: [roleId('Manager')], remove: [roleId('Tryout')] });
		expect(tier()).toBe('manager');
		expect(roles()).toEqual(['Manager', 'Member']);
	});

	test('removing a role demotes to the highest one left', async () => {
		await teams.sync.setTier(GUILD, PIA, 'manager', null);
		await byHand({ remove: [roleId('Manager')] });
		expect(tier()).toBe('member');
		await byHand({ add: [roleId('Tryout')] });
		expect(tier()).toBe('member');
		await byHand({ remove: [roleId('Member')] });
		expect(tier()).toBe('tryout');
		expect(roles()).toEqual(['Tryout']);
	});

	test('a Manager keeps the Member role', async () => {
		await teams.sync.setTier(GUILD, PIA, 'manager', null);
		await byHand({ remove: [roleId('Member')] });
		expect(tier()).toBe('manager');
		expect(roles()).toEqual(['Manager', 'Member']);
	});

	/** As after a restart: nothing about members is remembered. */
	function restart() {
		teams = createTeams({ db, discord, log: silentLogger, now: () => clock });
		teams.hooks.onMemberRemoved.add(removed);
	}

	test('an event for a member never seen before changes nothing', async () => {
		restart();
		// A role the bot could not give earlier is still missing: that is not a removal.
		discord.server(GUILD).members.get(PIA)!.roles = [];
		await byHand({ add: [] }, { cached: false });
		await byHand({ add: [] }, { cached: false });
		expect(tier()).toBe('tryout');
		expect(removed).not.toHaveBeenCalled();
		expect(lines()).toEqual([]);
	});

	test('a team whose setup never finished takes no changes from Discord', async () => {
		db.prepare('UPDATE teams SET member_role_id = NULL').run();
		await byHand({ remove: held() });
		expect(tier()).toBe('tryout');
	});

	test.each([true, false])('removing every team role leaves the team (cached: %s)', async (cached) => {
		// Either Discord's library or the bot itself knows the roles from before.
		if (cached) restart();
		await byHand({ remove: held() }, { cached });
		expect(tier()).toBeNull();
		expect(removed).toHaveBeenCalledExactlyOnceWith(GUILD, PIA);
		expect(lines()).toEqual([`<@${PIA}> left the team.`]);
		expect(db.prepare('SELECT 1 FROM members WHERE discord_id = ?').get(PIA)).toBeDefined();
	});

	test('the last Manager’s role is put back', async () => {
		await byHand({ remove: [roleId('Manager')] }, { userId: BOSS });
		expect(tier(BOSS)).toBe('manager');
		expect(roles(BOSS)).toEqual(['Manager', 'Member']);
		await byHand({ remove: [roleId('Manager'), roleId('Member')] }, { userId: BOSS });
		expect(tier(BOSS)).toBe('manager');
		expect(roles(BOSS)).toEqual(['Manager', 'Member']);
		expect(lines()).toEqual(
			Array(2).fill(`<@${BOSS}> is the only Manager, so I gave the Manager role back.`)
		);
	});

	test('with a second Manager, the first can be demoted', async () => {
		await teams.sync.setTier(GUILD, PIA, 'manager', null);
		await byHand({ remove: [roleId('Manager')] }, { userId: BOSS });
		expect(tier(BOSS)).toBe('member');
	});

	test('a team role given to someone off the team does not add them', async () => {
		await teams.sync.remove(GUILD, PIA);
		db.prepare('DELETE FROM team_log').run();
		await byHand({ add: [roleId('Member')] });
		await byHand({ add: [] });
		expect(tier()).toBeNull();
		expect(lines()).toEqual([
			`<@${PIA}> was given a team role by hand. To join the team, they need its invite link.`
		]);
	});

	test('other role changes are ignored without asking Discord', async () => {
		discord.member.mockClear();
		const extra = discord.addServerRole(GUILD, 'Streamer');
		await byHand({ add: [extra] });
		await byHand({ add: [extra] }, { userId: BOSS });
		discord.join(GUILD, OWNER, 'Olive');
		await byHand({ add: [extra] }, { userId: OWNER, cached: false });
		expect(discord.member).not.toHaveBeenCalled();
		expect(tier()).toBe('tryout');
		expect(lines()).toEqual([]);
	});

	test('a deleted team role is reported, not taken as people leaving', async () => {
		const tryout = roleId('Tryout');
		const previous = held();
		discord.deleteRole(GUILD, tryout);
		await teams.sync.memberUpdated(GUILD, PIA, { previous, current: [] });
		await teams.sync.memberUpdated(GUILD, PIA, { previous: null, current: [] });
		expect(tier()).toBe('tryout');
		expect(lines()).toEqual([
			'A team role was deleted. Run /setup to restore it.'
		]);
	});

	test('events for a server without a team are ignored', async () => {
		await teams.sync.memberUpdated(OTHER, PIA, { previous: null, current: [] });
		expect(lines()).toEqual([]);
	});
});

describe('when the bot cannot change roles', () => {
	/** Server Settings: the bot's role is dragged below the team roles. */
	const demoteBot = () => {
		const bot = discord.server(GUILD).roles.find((role) => role.name === 'Rionnag')!;
		bot.position = 1;
		for (const name of ['Manager', 'Member', 'Tryout'] as const) {
			discord.moveRole(GUILD, roleId(name), 10);
		}
	};
	const cannot = `I couldn’t change the team roles of <@${PIA}>. Move my role above the team roles in Server Settings → Roles, then try again.`;

	test('a site change is saved and the log says why the roles did not follow', async () => {
		demoteBot();
		expect(await teams.sync.join(GUILD, PIA)).toEqual({ tier: 'tryout', rolesApplied: false });
		expect(await teams.sync.setTier(GUILD, PIA, 'member', BOSS)).toEqual({
			change: 'promoted',
			rolesApplied: false
		});
		expect(tier()).toBe('member');
		expect(lines().filter((line) => line === cannot)).toHaveLength(2);
		discord.server(GUILD).members.get(PIA)!.roles = [roleId('Tryout')];
		expect((await teams.sync.remove(GUILD, PIA)).rolesApplied).toBe(false);
		expect(tier()).toBeNull();
	});

	test('a later unrelated change does not undo the site change', async () => {
		await teams.sync.join(GUILD, PIA);
		demoteBot();
		await teams.sync.setTier(GUILD, PIA, 'member', BOSS);
		const extra = discord.addServerRole(GUILD, 'Streamer');
		await byHand({ add: [extra] }, { cached: false });
		expect(tier()).toBe('member');
	});

	test('failing to restore the last Manager does not crash or demote', async () => {
		const before = held(BOSS);
		demoteBot();
		await byHand({ remove: [roleId('Manager')] }, { userId: BOSS });
		expect(held(BOSS)).not.toContain(roleId('Manager'));
		expect(before).toContain(roleId('Manager'));
		expect(tier(BOSS)).toBe('manager');
		expect(lines()).toEqual([expect.stringContaining(`<@${BOSS}>. Move my role above`)]);
	});

	test('restoring many members writes one line', async () => {
		await teams.sync.join(GUILD, PIA);
		discord.server(GUILD).members.get(PIA)!.roles = [];
		discord.server(GUILD).members.get(BOSS)!.roles = [];
		demoteBot();
		db.prepare('DELETE FROM team_log').run();
		await teams.sync.applyAll(GUILD);
		expect(lines()).toEqual([expect.stringMatching(/2 member\(s\).*run \/setup again/)]);
		expect([tier(), tier(BOSS)]).toEqual(['tryout', 'manager']);
	});

	test('other Discord failures are swallowed too', async () => {
		discord.addRole.mockRejectedValueOnce(new Error('offline'));
		expect(await teams.sync.join(GUILD, PIA)).toEqual({ tier: 'tryout', rolesApplied: false });
		discord.member.mockRejectedValueOnce(new Error('offline'));
		await expect(byHand({ remove: [roleId('Manager')] }, { userId: BOSS })).resolves.toBeUndefined();
	});
});

describe('leaving the server', () => {
	test('ends the membership and keeps the profile', async () => {
		await teams.sync.join(GUILD, PIA);
		db.prepare(
			`INSERT INTO profiles(discord_id, game, time_zone, best_role, updated_at)
			VALUES(?, 'marvel-rivals', 'UTC', 'vanguard', 1)`
		).run(PIA);
		discord.leave(GUILD, PIA);
		await teams.sync.memberLeft(GUILD, PIA);
		await teams.sync.memberLeft(GUILD, PIA);
		expect(tier()).toBeNull();
		expect(db.prepare('SELECT COUNT(*) FROM profiles').pluck().get()).toBe(1);
		expect(removed).toHaveBeenCalledExactlyOnceWith(GUILD, PIA);
		expect(lines().at(-1)).toBe(`<@${PIA}> left the team.`);
	});

	test('removes even the last Manager', async () => {
		discord.leave(GUILD, BOSS);
		await teams.sync.memberLeft(GUILD, BOSS);
		expect(tier(BOSS)).toBeNull();
		expect(lines().at(-1)).toMatch(/no Manager/);
	});

	test('missed while offline, is noticed at the next start', async () => {
		await teams.sync.join(GUILD, PIA);
		discord.leave(GUILD, PIA);
		await teams.lifecycle.reconcile(new Set([GUILD]));
		expect(tier()).toBeNull();
		expect(tier(BOSS)).toBe('manager');
		expect(removed).toHaveBeenCalledExactlyOnceWith(GUILD, PIA);
	});
});

describe('the bot leaving a server', () => {
	let inactive: ReturnType<typeof vi.fn<() => void>>;
	const START = NOW + 3600;
	const session = (startsAt: number, guildId = GUILD) =>
		db
			.prepare(
				`INSERT INTO scrim_sessions(guild_id, starts_at, ends_at, status, confirmed_by,
					confirmed_at) VALUES(?, ?, ?, 'confirmed', ?, ?)`
			)
			.run(guildId, startsAt, startsAt + 7200, BOSS, NOW).lastInsertRowid;
	const statuses = () =>
		db.prepare('SELECT status FROM scrim_sessions ORDER BY starts_at').pluck().all();
	const count = (table: string) => db.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get();

	beforeEach(async () => {
		inactive = vi.fn<() => void>();
		teams.hooks.onTeamInactive.add(inactive);
		await teams.sync.join(GUILD, PIA);
		session(NOW - DAY);
		session(START);
		db.prepare(
			'INSERT INTO host_votes(guild_id, starts_at, discord_id, created_at) VALUES(?,?,?,?)'
		).run(GUILD, START + 7200, PIA, NOW);
		db.prepare(
			`INSERT INTO notifications(discord_id, subject, status, updated_at)
			VALUES(?, ?, 'pending', 1)`
		).run(PIA, `scrim:${GUILD}:${START}`);
	});

	test('marks the team inactive and cancels what is still open', async () => {
		await teams.lifecycle.deactivate(GUILD);
		await teams.lifecycle.deactivate(GUILD);
		expect(team()).toMatchObject({ status: 'inactive', inactiveSince: NOW });
		expect(statuses()).toEqual(['confirmed', 'cancelled']);
		expect(count('host_votes')).toBe(0);
		expect(count('team_members')).toBe(2);
		expect(inactive).toHaveBeenCalledExactlyOnceWith(GUILD);
		expect(teams.store.byInvite(team().inviteCode)).toBeNull();
	});

	test('a failing listener does not stop the others', async () => {
		teams.hooks.onTeamInactive.add(() => {
			throw new Error('boom');
		});
		const last = vi.fn();
		teams.hooks.onTeamInactive.add(last);
		await teams.lifecycle.deactivate(GUILD);
		expect(last).toHaveBeenCalled();
	});

	test('ignores servers without a team', async () => {
		await teams.lifecycle.deactivate(OTHER);
		expect(inactive).not.toHaveBeenCalled();
	});

	test('deletes the team’s data after 30 days', async () => {
		await teams.lifecycle.deactivate(GUILD);
		clock = NOW + 30 * DAY - 1;
		expect(teams.lifecycle.purge()).toBe(0);
		clock = NOW + 30 * DAY;
		expect(teams.lifecycle.purge()).toBe(1);
		for (const table of ['teams', 'team_members', 'team_log', 'scrim_sessions', 'notifications']) {
			expect(count(table), table).toBe(0);
		}
		expect(count('members')).toBe(2);
	});

	test('keeps only the block on a blocked team', async () => {
		teams.store.setBlocked(GUILD, true);
		await teams.lifecycle.deactivate(GUILD);
		expect(team()).toMatchObject({ status: 'blocked', inactiveSince: NOW });
		clock = NOW + 31 * DAY;
		teams.lifecycle.purge();
		expect(team().status).toBe('blocked');
		for (const table of ['team_members', 'team_log', 'scrim_sessions', 'notifications']) {
			expect(count(table), table).toBe(0);
		}
	});

	test('running setup again within 30 days restores tiers and roles', async () => {
		await teams.lifecycle.deactivate(GUILD);
		discord.server(GUILD).members.get(PIA)!.roles = [];
		const { inviteCode } = team();
		clock = NOW + 29 * DAY;
		await teams.setup.runSetup(GUILD, BOSS, 'marvel-rivals', 'Gold I', 'Gold I');
		expect(team()).toMatchObject({ status: 'active', inactiveSince: null, inviteCode });
		expect(tier()).toBe('tryout');
		expect(roles()).toEqual(['Tryout']);
		clock = NOW + 40 * DAY;
		expect(teams.lifecycle.purge()).toBe(0);
	});

	test('missed while offline, is noticed at the next start', async () => {
		discord.servers.delete(GUILD);
		await teams.lifecycle.reconcile(new Set());
		expect(team().inactiveSince).toBe(NOW);
		expect(inactive).toHaveBeenCalledWith(GUILD);
	});

	test('is not assumed while Discord still shows the server or cannot say', async () => {
		await teams.lifecycle.reconcile(new Set());
		expect(team().inactiveSince).toBeNull();
		discord.guild.mockRejectedValueOnce(new Error('offline'));
		await teams.lifecycle.reconcile(new Set());
		expect(team().inactiveSince).toBeNull();
	});

	test('old teams are purged by the background round', async () => {
		vi.useFakeTimers();
		try {
			await teams.lifecycle.deactivate(GUILD);
			clock = NOW + 30 * DAY - 60;
			const stop = teams.start();
			expect(teams.store.get(GUILD)).not.toBeNull();
			clock = NOW + 30 * DAY;
			await vi.advanceTimersByTimeAsync(3_600_000);
			expect(teams.store.get(GUILD)).toBeNull();
			await stop();
		} finally {
			vi.useRealTimers();
		}
	});
});

describe('the gateway events', () => {
	const feature = () => teamsFeature(teams, { publicOrigin: 'https://esports.example' });
	const roleCache = (ids: string[]) => ({ cache: new Map(ids.map((id) => [id, {}])) });
	const asMember = (userId: string, ids: string[], partial = false) => ({
		id: userId,
		partial,
		guild: { id: GUILD },
		roles: roleCache(ids)
	});

	test('need member events, including for members not yet seen', () => {
		expect(feature().intents).toContain(GatewayIntentBits.GuildMembers);
		expect(feature().partials).toContain(Partials.GuildMember);
	});

	test('pass role changes on, without old roles for an unseen member', async () => {
		const spy = vi.spyOn(teams.sync, 'memberUpdated').mockResolvedValue();
		const { guildMemberUpdate } = feature().events;
		await guildMemberUpdate!(asMember(PIA, ['1']) as never, asMember(PIA, ['2']) as never);
		await guildMemberUpdate!(asMember(PIA, [], true) as never, asMember(PIA, ['2']) as never);
		expect(spy.mock.calls).toEqual([
			[GUILD, PIA, { previous: ['1'], current: ['2'] }],
			[GUILD, PIA, { previous: null, current: ['2'] }]
		]);
	});

	test('handle departures, removal and a new server name', async () => {
		await teams.sync.join(GUILD, PIA);
		const { events } = feature();
		await events.guildMemberRemove!(asMember(PIA, []) as never);
		expect(tier()).toBeNull();
		await events.guildUpdate!({} as never, { id: GUILD, name: 'Comets' } as never);
		expect(team().name).toBe('Comets');
		await events.guildDelete!({ id: GUILD } as never);
		expect(team().status).toBe('inactive');
	});

	test('check every team once connected, and learn its members’ roles', async () => {
		const reconcile = vi.spyOn(teams.lifecycle, 'reconcile').mockResolvedValue();
		const server = (id: string, fetch = vi.fn().mockResolvedValue(new Map())) => ({
			id,
			members: { fetch }
		});
		const team = server(GUILD, vi.fn().mockRejectedValue(new Error('timed out')));
		const other = server(OTHER);
		await feature().events.clientReady!({
			guilds: { cache: new Map([[GUILD, team], [OTHER, other]]) }
		} as never);
		expect(team.members.fetch).toHaveBeenCalled();
		expect(other.members.fetch).not.toHaveBeenCalled();
		expect(reconcile).toHaveBeenCalledWith(new Set([GUILD, OTHER]));
	});

	test('the bot is never treated as a team member', async () => {
		await teams.sync.memberLeft(GUILD, BOT);
		expect(lines()).toEqual([]);
	});
});
