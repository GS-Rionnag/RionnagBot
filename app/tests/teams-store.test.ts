/** Ranks, and the database side of teams: invite codes, tiers and the team log. */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { RANKS, rankIndex } from '../src/lib/ranks.ts';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import {
	createTeamStore,
	LastManagerError,
	type TeamInput,
	type TeamStore
} from '../src/lib/server/features/teams/store.ts';
import { upsertMember } from '../src/lib/server/web/members.ts';

const GUILD = '200000000000000001';
const OTHER = '200000000000000002';
const ANN = '100000000000000001';
const BEA = '100000000000000002';
const NOW = 1_800_000_000;

let db: Db;
let store: TeamStore;
let clock: number;

beforeEach(() => {
	db = openDatabase(':memory:');
	clock = NOW;
	store = createTeamStore(db, () => clock);
	for (const [id, name] of [
		[ANN, 'Ann'],
		[BEA, 'Bea']
	]) {
		upsertMember(db, { id, username: name.toLowerCase(), displayName: name, avatar: null }, NOW);
	}
});
afterEach(() => db.close());

const input = (guildId = GUILD, changes: Partial<TeamInput> = {}): TeamInput => ({
	guildId,
	game: 'marvel-rivals',
	name: 'Stars',
	rankMin: 'Diamond I',
	rankMax: 'Grandmaster III',
	createdBy: ANN,
	...changes
});

const logLines = (guildId = GUILD) =>
	db
		.prepare('SELECT text FROM team_log WHERE guild_id = ? ORDER BY id')
		.pluck()
		.all(guildId) as string[];

describe('ranks', () => {
	test('list every division in ascending order', () => {
		expect(RANKS.slice(0, 4)).toEqual(['Bronze III', 'Bronze II', 'Bronze I', 'Silver III']);
		expect(RANKS.slice(-4)).toEqual(['Celestial II', 'Celestial I', 'Eternity', 'One Above All']);
		expect(RANKS).toHaveLength(23);
	});

	test('compare by position, and reject unknown names', () => {
		expect(rankIndex('Diamond I')).toBeLessThan(rankIndex('Grandmaster III'));
		expect(rankIndex('Eternity')).toBeLessThan(rankIndex('One Above All'));
		expect(rankIndex('Diamond')).toBe(-1);
		expect(rankIndex('diamond i')).toBe(-1);
	});
});

describe('teams', () => {
	test('a new team is active with a random, URL-safe invite code', () => {
		const team = store.upsert(input());
		expect(team).toMatchObject({
			guildId: GUILD,
			name: 'Stars',
			status: 'active',
			createdBy: ANN,
			createdAt: NOW,
			inactiveSince: null,
			managerRoleId: null,
			webhookToken: null
		});
		expect(team.inviteCode).toMatch(/^[A-Za-z0-9_-]{10,}$/);
		expect(store.get(GUILD)).toEqual(team);
		expect(store.get(OTHER)).toBeNull();
	});

	test('invite codes are unique', () => {
		const codes = Array.from({ length: 50 }, (_, index) =>
			store.upsert(input(String(300000000000000000n + BigInt(index)))).inviteCode
		);
		expect(new Set(codes).size).toBe(50);
	});

	test('saving again keeps the code, the founder and anything not given', () => {
		const first = store.upsert(input(GUILD, { managerRoleId: '1', logChannelId: '2' }));
		clock = NOW + 100;
		const second = store.upsert(
			input(GUILD, { name: 'New name', createdBy: BEA, logChannelId: '3', rankMin: 'Gold I' })
		);
		expect(second).toMatchObject({
			inviteCode: first.inviteCode,
			createdBy: ANN,
			createdAt: NOW,
			name: 'New name',
			rankMin: 'Gold I',
			managerRoleId: '1',
			logChannelId: '3'
		});
	});

	test('resetting the invite retires the old code', () => {
		const { inviteCode: old } = store.upsert(input());
		const fresh = store.resetInvite(GUILD);
		expect(fresh).toMatch(/^[A-Za-z0-9_-]{10,}$/);
		expect(fresh).not.toBe(old);
		expect(store.byInvite(old)).toBeNull();
		expect(store.byInvite(fresh)?.guildId).toBe(GUILD);
	});

	test('an inactive team cannot be joined until restored, with the same code', () => {
		const { inviteCode } = store.upsert(input());
		db.prepare("UPDATE teams SET status = 'inactive', inactive_since = ?").run(NOW);
		expect(store.byInvite(inviteCode)).toBeNull();
		store.restore(GUILD);
		expect(store.byInvite(inviteCode)).toMatchObject({ status: 'active', inactiveSince: null });
	});

	test('a blocked team stays blocked through removal and restore', () => {
		store.upsert(input());
		store.setBlocked(GUILD, true);
		expect(store.get(GUILD)?.status).toBe('blocked');
		db.prepare('UPDATE teams SET inactive_since = ?').run(NOW);
		store.restore(GUILD);
		expect(store.get(GUILD)).toMatchObject({ status: 'blocked', inactiveSince: null });
		store.setBlocked(GUILD, false);
		expect(store.get(GUILD)?.status).toBe('active');
		store.setBlocked(GUILD, true);
		db.prepare('UPDATE teams SET inactive_since = ?').run(NOW);
		store.setBlocked(GUILD, false);
		expect(store.get(GUILD)?.status).toBe('inactive');
	});

	test('the rank range must name known ranks in order', () => {
		store.upsert(input());
		store.setRange(GUILD, 'Gold II', 'Gold II');
		expect(store.get(GUILD)).toMatchObject({ rankMin: 'Gold II', rankMax: 'Gold II' });
		expect(() => store.setRange(GUILD, 'Diamond I', 'Diamond II')).toThrow(RangeError);
		expect(() => store.setRange(GUILD, 'Wood I', 'Diamond II')).toThrow(RangeError);
		expect(() => store.setRange(GUILD, 'Gold I', 'Diamond')).toThrow(RangeError);
		expect(store.get(GUILD)).toMatchObject({ rankMin: 'Gold II', rankMax: 'Gold II' });
	});
});

describe('members', () => {
	beforeEach(() => {
		store.upsert(input());
		store.upsert(input(OTHER, { name: 'Comets' }));
	});

	test('are added, promoted and demoted, each with a log line', () => {
		expect(store.setTier(GUILD, BEA, 'tryout', null)).toBe('joined');
		expect(store.setTier(GUILD, BEA, 'member', ANN)).toBe('promoted');
		expect(store.setTier(GUILD, BEA, 'member', ANN)).toBe('unchanged');
		expect(store.setTier(GUILD, BEA, 'tryout', ANN)).toBe('demoted');
		expect(store.tierOf(GUILD, BEA)).toBe('tryout');
		expect(logLines()).toEqual([
			`<@${BEA}> joined the team as Tryout.`,
			`<@${BEA}> was promoted to Member by <@${ANN}>.`,
			`<@${BEA}> was demoted to Tryout by <@${ANN}>.`
		]);
		expect(logLines(OTHER)).toEqual([]);
	});

	test('the last manager cannot be demoted', () => {
		store.setTier(GUILD, ANN, 'manager', null);
		store.setTier(OTHER, BEA, 'manager', null);
		store.setTier(GUILD, BEA, 'member', null);
		expect(() => store.setTier(GUILD, ANN, 'member', ANN)).toThrow(LastManagerError);
		expect(store.tierOf(GUILD, ANN)).toBe('manager');
		store.setTier(GUILD, BEA, 'manager', ANN);
		expect(store.setTier(GUILD, ANN, 'member', BEA)).toBe('demoted');
	});

	test('leaving removes the membership and open votes, but not the profile', () => {
		store.setTier(GUILD, ANN, 'manager', null);
		store.setTier(GUILD, BEA, 'member', null);
		store.setTier(OTHER, BEA, 'tryout', null);
		const vote = db.prepare(
			'INSERT INTO host_votes(guild_id, starts_at, discord_id, created_at) VALUES(?,?,?,?)'
		);
		vote.run(GUILD, NOW + 3600, BEA, NOW);
		vote.run(OTHER, NOW + 3600, BEA, NOW);
		expect(store.removeMember(GUILD, BEA)).toBe(true);
		expect(store.removeMember(GUILD, BEA)).toBe(false);
		expect(store.tierOf(GUILD, BEA)).toBeNull();
		expect(store.tierOf(OTHER, BEA)).toBe('tryout');
		expect(db.prepare('SELECT guild_id FROM host_votes').pluck().all()).toEqual([OTHER]);
		expect(db.prepare('SELECT COUNT(*) FROM members').pluck().get()).toBe(2);
		expect(logLines().at(-1)).toBe(`<@${BEA}> left the team.`);
	});

	test('being removed names who did it', () => {
		store.setTier(GUILD, ANN, 'manager', null);
		store.setTier(GUILD, BEA, 'member', null);
		store.removeMember(GUILD, BEA, { by: ANN });
		expect(logLines().at(-1)).toBe(`<@${BEA}> was removed from the team by <@${ANN}>.`);
	});

	test('the last manager only goes when forced, and the log says the team has none', () => {
		store.setTier(GUILD, ANN, 'manager', null);
		expect(() => store.removeMember(GUILD, ANN)).toThrow(LastManagerError);
		expect(store.tierOf(GUILD, ANN)).toBe('manager');
		expect(store.removeMember(GUILD, ANN, { force: true })).toBe(true);
		expect(logLines().slice(-2)).toEqual([
			`<@${ANN}> left the team.`,
			'The team has no Manager now. Run /setup to become one.'
		]);
	});

	test('lists a team roster and the teams of one person', () => {
		store.setTier(GUILD, BEA, 'tryout', null);
		store.setTier(GUILD, ANN, 'manager', null);
		store.setTier(OTHER, BEA, 'member', null);
		expect(store.members(GUILD)).toEqual([
			{ discordId: ANN, username: 'ann', displayName: 'Ann', avatarHash: null, tier: 'manager', joinedAt: NOW },
			{ discordId: BEA, username: 'bea', displayName: 'Bea', avatarHash: null, tier: 'tryout', joinedAt: NOW }
		]);
		expect(store.teamsOf(BEA)).toEqual([
			{ guildId: OTHER, name: 'Comets', game: 'marvel-rivals', status: 'active', inactiveSince: null, tier: 'member' },
			{ guildId: GUILD, name: 'Stars', game: 'marvel-rivals', status: 'active', inactiveSince: null, tier: 'tryout' }
		]);
		expect(store.teamsOf(ANN)).toHaveLength(1);
	});

	test('log lines wait unposted', () => {
		store.log(GUILD, 'Scrim confirmed.');
		expect(
			db.prepare('SELECT guild_id, text, created_at, posted_at FROM team_log').all()
		).toEqual([{ guild_id: GUILD, text: 'Scrim confirmed.', created_at: NOW, posted_at: null }]);
	});
});
