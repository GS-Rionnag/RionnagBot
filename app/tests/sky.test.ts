/** The team's two-week sky: how many of each role could play every start, never who. */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { createApi } from '../src/api/app.ts';
import { EMPTY_FILTERS, readFilters } from '../src/lib/board-filters.ts';
import { SCRIM_ROLES, SLOT_SECONDS } from '../src/lib/scrims.ts';
import { confirmBooking, setVote } from '../src/lib/server/features/scrims/booking.ts';
import { scrimBoard, teamSky } from '../src/lib/server/features/scrims/views.ts';
import { createSession } from '../src/lib/server/web/sessions.ts';
import { saveProfile } from '../src/lib/server/profiles/store.ts';
import { addPlayer, currentKey, NOW, START } from './scrim-fixtures.ts';
import { boss, GUILD, ME, ORIGIN, OTHER_GUILD, startSite, type Site } from './site-harness.ts';

let site: Site;
let db: Site['services']['db'];

beforeEach(async () => {
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date(NOW * 1000));
	site = await startSite();
	db = site.services.db;
	await site.services.teams.sync.join(GUILD, ME);
});
afterEach(async () => {
	await site.stop();
	vi.useRealTimers();
});

/** Pat's own profile: Vanguard main, Saturday 6–10 PM UTC. */
const myProfile = () =>
	saveProfile(db, {
		discordId: ME,
		game: 'marvel-rivals',
		input: {
			account: { uid: 'me', name: 'Pat' },
			timeZone: 'UTC',
			bestRole: 'vanguard',
			secondRole: null,
			availability: [{ day: 5, start: 18 * 60, end: 22 * 60 }],
			answers: {}
		}
	}, NOW);

/** Six mains who have all joined one time. Their IDs differ from the harness's Pat and Bo. */
function fullTime(start = START) {
	const ids = Array.from({ length: 6 }, (_, index) =>
		addPlayer(db, 41 + index, { bestRole: SCRIM_ROLES[Math.floor(index / 2)] })
	);
	for (const id of ids) setVote(db, GUILD, id, start, true, NOW);
	return ids;
}

const sky = (discordId = ME, guildId = GUILD) => teamSky(db, { guildId, discordId, now: NOW });
const at = (start: number, view = sky()) => view.slots.find((slot) => slot.start === start);

describe('the team sky', () => {
	test('counts the other players by main role, and says whether the viewer fits', () => {
		myProfile();
		addPlayer(db, 11, { bestRole: 'vanguard' });
		addPlayer(db, 12, { bestRole: 'duelist', secondRole: 'strategist' });
		addPlayer(db, 13, { bestRole: 'strategist', availability: [{ day: 5, start: 20 * 60, end: 22 * 60 }] });
		addPlayer(db, 14, { guildId: OTHER_GUILD, bestRole: 'strategist' });
		const view = sky();
		expect(at(START, view)).toEqual({
			start: START, others: [1, 1, 0], me: true, filled: 0, confirmed: false, joined: false
		});
		expect(at(Date.parse('2026-11-28T20:00:00Z') / 1000, view)).toMatchObject({ others: [1, 1, 1] });
		expect(view.viewer).toBe('vanguard');
		expect(view.roster).toEqual({ vanguard: 2, duelist: 1, strategist: 1 });
	});

	test('agrees with the board about which times could field a full team', () => {
		myProfile();
		for (const [index, role] of ([
			'vanguard', 'duelist', 'duelist', 'strategist', 'strategist'
		] as const).entries()) {
			addPlayer(db, 11 + index, {
				bestRole: role,
				availability: [{ day: 5, start: (18 + (index % 2)) * 60, end: 22 * 60 }]
			});
		}
		const view = sky();
		const complete = view.slots.filter((slot) => {
			const counts = [...slot.others];
			if (slot.me) counts[SCRIM_ROLES.indexOf(view.viewer!)]++;
			return counts.every((count) => count >= 2);
		});
		const board = scrimBoard(db, {
			guildId: GUILD, discordId: ME, timeZone: 'UTC', now: NOW, available: new Set(),
			showAll: true, day: null, at: Number.NaN
		});
		expect(complete.length).toBeGreaterThan(0);
		expect(complete).toHaveLength(board.matchCount);
		expect(complete[0].start).toBe(board.times[0].start);
	});

	test('leaves out starts where nobody on the team could play', () => {
		addPlayer(db, 11, {});
		const view = sky();
		expect(view.viewer).toBeNull();
		expect(view.slots.length).toBeGreaterThan(0);
		expect(view.slots.every((slot) => slot.others.some(Boolean))).toBe(true);
		expect(sky(boss.discordId, OTHER_GUILD).slots).toEqual([]);
	});

	test('shows lineups filling, joining and confirmation', () => {
		myProfile();
		setVote(db, GUILD, ME, START, true, NOW);
		expect(at(START)).toMatchObject({ filled: 1, joined: true, confirmed: false });
		db.prepare('DELETE FROM host_votes').run();
		fullTime();
		expect(confirmBooking(db, GUILD, boss.discordId, START, currentKey(db, START), NOW)).toBe('ok');
		expect(at(START)).toMatchObject({ filled: 6, confirmed: true, joined: false });
	});

	test('does not count players booked into an overlapping scrim', () => {
		const ids = fullTime();
		expect(confirmBooking(db, GUILD, boss.discordId, START, currentKey(db, START), NOW)).toBe('ok');
		const later = at(START + SLOT_SECONDS, sky(ids[0]));
		expect(later ? [...later.others, later.me] : [0, 0, 0, false]).toEqual([0, 0, 0, false]);
	});

	test('names nobody', () => {
		myProfile();
		const ids = fullTime();
		const text = JSON.stringify(sky());
		for (const id of [...ids, ME]) expect(text).not.toContain(id);
		expect(text).not.toContain('Player');
		expect(text).not.toContain('Pat');
	});
});

describe('the sky endpoint', () => {
	const read = (path: string, discordId?: string) => {
		const headers = new Headers();
		if (discordId) headers.set('cookie', `esports_session=${createSession(db, discordId, NOW)}`);
		return createApi()(new Request(new URL(path, ORIGIN), { headers }));
	};

	test('is for the team’s own members, in their time zone', async () => {
		myProfile();
		expect((await read(`/api/v1/teams/${GUILD}/sky`)).status).toBe(401);
		expect((await read(`/api/v1/teams/${OTHER_GUILD}/sky`, ME)).status).toBe(404);
		const response = await read(`/api/v1/teams/${GUILD}/sky`, ME);
		expect(response.status).toBe(200);
		expect(await response.json()).toMatchObject({
			now: NOW, timeZone: 'UTC', viewer: 'vanguard', slots: expect.any(Array)
		});
	});

	test('works before the viewer has a profile', async () => {
		const response = await read(`/api/v1/teams/${GUILD}/sky`, ME);
		expect(await response.json()).toMatchObject({ timeZone: null, viewer: null });
	});
});

describe('a player who has not saved a profile', () => {
	const read = async (query: string) => {
		const headers = new Headers({ cookie: `esports_session=${createSession(db, ME, NOW)}` });
		const response = await createApi()(
			new Request(new URL(`/api/v1/teams/${GUILD}/scrims${query}`, ORIGIN), { headers })
		);
		return (await response.json()) as { timeZone: string };
	};

	test('reads the board in the zone their browser reports', async () => {
		expect((await read('')).timeZone).toBe('UTC');
		expect((await read('?zone=America%2FNew_York')).timeZone).toBe('America/New_York');
		expect((await read('?zone=%2B05%3A00')).timeZone).toBe('UTC');
		expect((await read('?zone=Mars%2FOlympus')).timeZone).toBe('UTC');
	});

	test('filters by that zone too when browsing', async () => {
		const ids = Array.from({ length: 6 }, (_, index) =>
			addPlayer(db, 31 + index, {
				bestRole: SCRIM_ROLES[Math.floor(index / 2)],
				availability: [{ day: 5, start: 0, end: 24 * 60 }]
			})
		);
		expect(ids).toHaveLength(6);
		const post = async (fields: Record<string, string>) => {
			const headers = new Headers({ cookie: `esports_session=${createSession(db, ME, NOW)}`, origin: ORIGIN });
			const response = await createApi()(new Request(new URL(`/api/v1/teams/${GUILD}/scrims`, ORIGIN), {
				method: 'POST', headers, body: new URLSearchParams({ intent: 'browse', view: 'all', ...fields })
			}));
			return (await response.json()) as { data: { board: { times: { localClock: string }[] } } };
		};
		// Everyone is free all day Saturday UTC: from Friday 7 PM in New York. Starts between 6 and
		// 9 PM therefore begin at 6:30 PM in UTC, but not before 7 PM in New York.
		const utc = await post({ from: '18', until: '21' });
		expect(utc.data.board.times[0].localClock).toBe('18:30');
		const eastern = await post({ zone: 'America/New_York', from: '18', until: '21' });
		expect(eastern.data.board.times[0].localClock).toBe('19:00');
	});

	test('keeps their saved zone once they have one', async () => {
		myProfile();
		expect((await read('?zone=Europe%2FLondon')).timeZone).toBe('UTC');
	});
});

describe('role and start-hour filters', () => {
	const form = (fields: Record<string, string>) => {
		const data = new FormData();
		for (const [name, value] of Object.entries(fields)) data.set(name, value);
		return data;
	};

	test('are read from the form, and refused when unknown', () => {
		expect(readFilters(form({}))).toEqual(EMPTY_FILTERS);
		expect(readFilters(form({ vacancy: 'duelist', from: '18', until: '2' }))).toMatchObject({
			vacancy: 'duelist', from: 18, until: 2
		});
		const bad: Record<string, string>[] = [
			{ vacancy: 'healer' }, { from: '24' }, { until: '-1' }, { from: '6pm' }
		];
		for (const fields of bad) expect(readFilters(form(fields)), JSON.stringify(fields)).toBeNull();
	});

	/** Everyone free Saturday 6 PM–midnight; two Strategists have already joined the first time. */
	function team() {
		const availability = [{ day: 5, start: 18 * 60, end: 24 * 60 }];
		const ids = Array.from({ length: 6 }, (_, index) =>
			addPlayer(db, 31 + index, { bestRole: SCRIM_ROLES[Math.floor(index / 2)], availability })
		);
		setVote(db, GUILD, ids[4], START, true, NOW);
		setVote(db, GUILD, ids[5], START, true, NOW);
	}
	const board = (filters: Partial<typeof EMPTY_FILTERS>) =>
		scrimBoard(db, {
			guildId: GUILD, discordId: ME, timeZone: 'UTC', now: NOW, available: new Set(),
			showAll: true, day: null, at: Number.NaN, filters: { ...EMPTY_FILTERS, ...filters }
		});

	test('keep times that still need the chosen role, across the whole fortnight', () => {
		team();
		const all = board({});
		const strategist = board({ vacancy: 'strategist' });
		expect(strategist.matchCount).toBe(all.matchCount - 1);
		expect(board({ vacancy: 'duelist' }).matchCount).toBe(all.matchCount);
	});

	test('keep starts within the chosen local hours, including over midnight', () => {
		team();
		const evening = board({ from: 20, until: 21 });
		expect(evening.times.map(({ localClock }) => localClock)).toEqual(['20:00', '20:30']);
		expect(board({ from: 21, until: null }).times.every(({ localClock }) => localClock >= '21:00')).toBe(true);
		expect(board({ from: null, until: 19 }).times.every(({ localClock }) => localClock < '19:00')).toBe(true);
		expect(board({ from: 22, until: 19 }).times.map(({ localClock }) => localClock.slice(0, 2)))
			.toEqual(['18', '22']);
	});
});
