/** The team scrims page and its actions, as SvelteKit calls them. */
import { render } from 'svelte/server';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { SCRIM_GAME, SCRIM_ROLES, SESSION_SECONDS, SLOT_SECONDS } from '../src/lib/scrims.ts';
import { confirmBooking, setVote } from '../src/lib/server/features/scrims/booking.ts';
import { saveProfile } from '../src/lib/server/profiles/store.ts';
import { actions as profileActions } from '../src/routes/profile/[game]/+page.server.ts';
import { actions as settingsActions } from '../src/routes/team/[guild]/settings/+page.server.ts';
import { actions, load } from '../src/routes/team/[guild]/scrims/+page.server.ts';
import ScrimsPage from '../src/routes/team/[guild]/scrims/+page.svelte';
import { GET as readBoard } from '../src/routes/api/v1/teams/[guild]/scrims/+server.ts';
import { addOffer, addPlayer, currentKey, joinTeam, NOW, playerId, START } from './scrim-fixtures.ts';
import {
	boss, BOSS, call, GUILD, ME, ORIGIN, OTHER_GUILD, outcome, signedIn, signedOut, startSite,
	type Site
} from './site-harness.ts';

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

const asBoss = { user: boss };
const stranger = { user: { ...boss, discordId: '100000000000000077' } };

const open = (locals: App.Locals = signedIn, guild = GUILD, query = '') =>
	outcome(() =>
		call(load, {
			locals,
			params: { guild },
			url: new URL(`${ORIGIN}/team/${guild}/scrims${query}`)
		})
	);
const data = async (locals: App.Locals = signedIn, guild = GUILD, query = '') =>
	(await open(locals, guild, query)).value as Awaited<ReturnType<typeof load>> & object;

function post(
	body: Record<string, string | string[]>,
	locals: App.Locals = signedIn,
	guild = GUILD,
	query = ''
) {
	const url = new URL(`${ORIGIN}/team/${guild}/scrims${query}`);
	const fields = new URLSearchParams();
	for (const [name, values] of Object.entries(body)) {
		for (const value of [values].flat()) fields.append(name, value);
	}
	const request = new Request(url, { method: 'POST', body: fields });
	return outcome(() => call(actions.default, { locals, url, request, params: { guild } }));
}

/** The page's data as SvelteKit hands it over: with the team from the layout. */
const rendered = (page: object) =>
	render(ScrimsPage, {
		props: {
			data: { ...page, team: { guildId: GUILD, name: 'Stars' } } as never,
			form: null,
			params: { guild: GUILD }
		}
	}).body;

const join = { intent: 'join', start: String(START) };
const votes = (guild = GUILD) =>
	db.prepare('SELECT discord_id FROM host_votes WHERE guild_id = ?').pluck().all(guild);
const lines = (guild = GUILD) =>
	db.prepare('SELECT text FROM team_log WHERE guild_id = ? ORDER BY id').pluck().all(guild) as string[];

/** Gives a person who is already a site member a profile with a game account. */
function profile(discordId: string) {
	saveProfile(
		db,
		{
			discordId,
			game: SCRIM_GAME,
			input: {
				account: { uid: `uid-${discordId}`, name: 'Account' },
				timeZone: 'UTC',
				bestRole: 'vanguard',
				secondRole: null,
				availability: [{ day: 5, start: 18 * 60, end: 22 * 60 }],
				answers: {}
			}
		},
		NOW
	);
}

/** Two mains of every role when combined with Pat's Vanguard profile. */
function addFiveMains(guildId = GUILD, firstIndex = 13) {
	return (['vanguard', 'duelist', 'duelist', 'strategist', 'strategist'] as const).map((bestRole, index) =>
		addPlayer(db, firstIndex + index, { bestRole, guildId })
	);
}

/** Pat and five others fill the first time on the first team, and a Manager confirms it. */
function confirmedWithMe() {
	profile(ME);
	const others = addFiveMains();
	for (const id of [ME, ...others]) setVote(db, GUILD, id, START, true, NOW);
	expect(confirmBooking(db, GUILD, BOSS, START, currentKey(db), NOW)).toBe('ok');
	return others;
}

describe('opening the page', () => {
	test('serves the same private board to API clients with team-scoped permissions', async () => {
		profile(ME);
		addFiveMains();
		addOffer(db, '1');
		const read = async (locals: App.Locals, guild = GUILD) => {
			const response = await call(readBoard, {
				locals,
				params: { guild },
				url: new URL(`${ORIGIN}/api/v1/teams/${guild}/scrims?view=all`)
			});
			if (!(response instanceof Response)) throw new Error('Expected an API response');
			return response;
		};
		expect((await read(signedOut)).status).toBe(401);
		expect((await read(stranger)).status).toBe(404);
		expect((await read(signedIn, OTHER_GUILD)).status).toBe(404);

		const response = await read(signedIn);
		expect(response.headers.get('cache-control')).toBe('private, no-store');
		expect(await response.json()).toEqual(await data(signedIn, GUILD, '?view=all'));
		expect(await (await read(asBoss)).json()).toMatchObject({ ready: [], sessions: [] });
	});

	test('is only for the team’s own members', async () => {
		expect(await open(signedOut)).toEqual({ redirect: '/' });
		expect(await open(stranger)).toEqual({ error: 404 });
		expect(await open(signedIn, OTHER_GUILD)).toEqual({ error: 404 });
		expect(await post(join, stranger)).toEqual({ error: 404 });
		expect(votes()).toEqual([]);
	});

	test('defaults to the times that fit and attaches opponent adverts', async () => {
		profile(ME);
		addFiveMains();
		addOffer(db, '1');
		expect(await data()).toMatchObject({
			canJoin: true,
			showAll: false,
			hasSchedule: true,
			sessions: null,
			bookings: [],
			selectedDay: '2026-11-28',
			times: [
				{ start: START, fits: true, opponents: [{ messageId: '1' }] },
				{ start: START + SLOT_SECONDS, fits: true, opponents: [] },
				{ start: START + 2 * SLOT_SECONDS, fits: true, opponents: [] },
				{ start: START + 3 * SLOT_SECONDS, fits: true, opponents: [] }
			]
		});
		expect(await data(signedIn, GUILD, '?view=all')).toMatchObject({ showAll: true });
		expect(await data(signedIn, GUILD, `?at=${START + 7 * 86400}`)).toMatchObject({
			selectedDay: '2026-12-05'
		});
	});

	test('asks someone without a game account to fill in their profile', async () => {
		expect(await data(signedIn, GUILD, '?view=all')).toMatchObject({
			canJoin: false,
			hasSchedule: false
		});
		expect(await post(join)).toMatchObject({ value: { status: 403 } });
		expect(votes()).toEqual([]);
	});

	test('renders the page with its times', async () => {
		profile(ME);
		addFiveMains();
		const body = rendered(await data());
		expect(body).toContain('Join Sat, Nov 28');
		expect(body).toContain(`id="slot-${START}"`);
		expect(body).toContain('Main roles available · 2 Vanguard · 2 Duelist · 2 Strategist');
		expect(body).toContain('0 of 6 lineup spots filled');
	});

	test('only lists two-hour starts with two eligible mains in each role', async () => {
		profile(ME);
		const viewAll = '?view=all';
		expect(await data(signedIn, GUILD, viewAll)).toMatchObject({ days: [], times: [], matchCount: 0 });
		for (const [index, bestRole] of (['vanguard', 'duelist', 'duelist', 'strategist'] as const).entries()) {
			addPlayer(db, 11 + index, { bestRole });
		}
		addPlayer(db, 15, { bestRole: 'vanguard', secondRole: 'strategist' });
		addPlayer(db, 16, { bestRole: 'strategist', guildId: OTHER_GUILD });
		addPlayer(db, 17, { bestRole: 'strategist', availability: [{ day: 5, start: 19 * 60, end: 20 * 60 }] });
		expect(await data(signedIn, GUILD, `${viewAll}&at=${START}`)).toMatchObject({ days: [], times: [], matchCount: 0 });
		expect(await post({ intent: 'browse', view: 'all' })).toMatchObject({
			value: { board: { times: [], matchCount: 0 } }
		});

		addPlayer(db, 18, { bestRole: 'strategist', availability: [{ day: 5, start: 19 * 60, end: 21 * 60 }] });
		const qualifying = START + SLOT_SECONDS;
		const result = await data(signedIn, GUILD, viewAll);
		expect(result.times).toMatchObject([{ start: qualifying, mainRoles: { vanguard: 3, duelist: 2, strategist: 2 }, filled: 0 }]);
		expect(result.matchCount).toBe(2);
		await post({ intent: 'join', start: String(qualifying) });
		expect((await data()).times).toMatchObject([{ start: qualifying, filled: 1, mainRoles: { vanguard: 3, duelist: 2, strategist: 2 } }]);
	});

	test('finds common hours for every selected teammate and restores the full scope when cleared', async () => {
		profile(ME);
		addFiveMains();
		addPlayer(db, 27, { availability: [{ day: 5, start: 19 * 60, end: 21 * 60 }] });
		addPlayer(db, 28, { availability: [{ day: 5, start: 18 * 60, end: 22 * 60 }] });
		const page = await data();
		const pick = (label: string) => page.teammates.find((member: { label: string }) => member.label === label)!.value;
		const first = pick('Player 27');
		const second = pick('Player 28');
		expect(await post({ intent: 'browse', teammate: second })).toMatchObject({
			value: { board: { matchCount: page.matchCount } }
		});
		expect(await post({ intent: 'browse', teammate: [first, second, first], player: 'any' })).toMatchObject({
			value: { board: {
				showAll: false,
				matchCount: 2,
				selected: { start: START + SLOT_SECONDS, filled: 0 },
				details: { available: expect.arrayContaining([
					expect.objectContaining({ name: 'Player 27' }),
					expect.objectContaining({ name: 'Player 28' })
				]) }
			} }
		});
		expect(await post({ intent: 'browse', teammate: '', player: 'any' })).toMatchObject({
			value: { board: { showAll: false, matchCount: page.matchCount } }
		});
		expect(votes()).toEqual([]);
	});

	test('intersects every selected teammate with the chosen status and lineup', async () => {
		profile(ME);
		const [one, two, three, four, five, waiter] = ([
			'vanguard', 'vanguard', 'duelist', 'duelist', 'strategist', 'vanguard'
		] as const).map((role, index) => addPlayer(db, index + 21, { bestRole: role }));
		for (const id of [one, two, three, four, five, waiter]) setVote(db, GUILD, id, START, true, NOW);
		const available = addPlayer(db, 27, { bestRole: 'strategist' });
		addPlayer(db, 28, { availability: [{ day: 5, start: 18 * 60, end: 19 * 60 }] });
		const foreign = addPlayer(db, 29, { guildId: OTHER_GUILD });
		const page = await data();
		expect(page.details?.seated).toHaveLength(5);
		expect(page.details?.waiting).toEqual([{ name: 'Player 26', self: false }]);
		expect(page.details?.available).toEqual([{ name: 'Player 27', self: false }]);
		const pick = (number: number) => page.teammates.find(({ label }: { label: string }) => label === `Player ${number}`)!.value;
		const exact = { intent: 'browse', lineup_state: 'last' };
		expect(await post({ ...exact, player: 'available', teammate: pick(27) })).toMatchObject({
			value: { board: { matchCount: 1, selected: { start: START, filled: 5 } } }
		});
		expect(await post({ ...exact, player: 'joined', teammate: pick(26) })).toMatchObject({
			value: { board: { matchCount: 1 } }
		});
		expect(await post({ ...exact, player: 'seated', teammate: pick(26) })).toMatchObject({
			value: { board: { matchCount: 0 } }
		});
		expect(await post({ ...exact, player: 'any', teammate: [pick(26), pick(27)] })).toMatchObject({
			value: { board: { matchCount: 1 } }
		});
		expect(await post({ ...exact, player: 'joined', teammate: [pick(26), pick(27)] })).toMatchObject({
			value: { board: { matchCount: 0 } }
		});
		expect(await post({ ...exact, teammate: [pick(26), foreign] })).toMatchObject({ value: { status: 400 } });
		expect(await post(exact, signedOut)).toEqual({ redirect: '/' });
		expect(await post(exact, signedIn, OTHER_GUILD)).toEqual({ error: 404 });
		expect(votes()).not.toContain(available);
		expect(votes()).toHaveLength(6);
	});

	test('suppresses availability during an overlapping booking without exposing the other team', async () => {
		profile(ME);
		const otherTeam = Array.from({ length: 6 }, (_, index) => addPlayer(db, index + 41, {
			guildId: OTHER_GUILD,
			bestRole: SCRIM_ROLES[Math.floor(index / 2)],
			availability: [{ day: 5, start: 18 * 60, end: 24 * 60 }]
		}));
		joinTeam(db, otherTeam[0], 'member', GUILD);
		for (const [index, bestRole] of (['duelist', 'duelist', 'strategist', 'strategist'] as const).entries()) {
			addPlayer(db, index + 21, { bestRole, availability: [{ day: 5, start: 18 * 60, end: 24 * 60 }] });
		}
		for (const id of otherTeam) setVote(db, OTHER_GUILD, id, START, true, NOW);
		expect(confirmBooking(db, OTHER_GUILD, BOSS, START, currentKey(db, START, OTHER_GUILD), NOW)).toBe('ok');
		const overlappingStart = START + SLOT_SECONDS;
		const overlapping = await data(signedIn, GUILD, `?view=all&at=${overlappingStart}`);
		expect(overlapping.times.some(({ start }: { start: number }) => start === overlappingStart)).toBe(false);
		expect(JSON.stringify(overlapping)).not.toContain('Player 42');
		const adjacent = await data(signedIn, GUILD, `?at=${START + SESSION_SECONDS}`);
		expect(adjacent.details?.available).toContainEqual({ name: 'Player 41', self: false });
		expect(adjacent.outsideHours).toBe(true);
	});
});

describe('joining a time', () => {
	test.each(['tryout', 'member', 'manager'] as const)('is open to a %s', async (tier) => {
		profile(ME);
		addFiveMains();
		await site.services.teams.sync.setTier(GUILD, ME, tier, BOSS);
		expect(await post(join)).toEqual({
			redirect: `/team/${GUILD}/scrims?at=${START}#slot-${START}`
		});
		expect(votes()).toEqual([ME]);
		expect(await data()).toMatchObject({
			times: expect.arrayContaining([
				expect.objectContaining({ start: START, joined: true, myRole: 'vanguard' })
			])
		});
		expect(await post({ ...join, intent: 'leave' }, signedIn, GUILD, '?view=all')).toEqual({
			redirect: `/team/${GUILD}/scrims?view=all&at=${START}#slot-${START}`
		});
		expect(votes()).toEqual([]);
	});

	test('keeps a member’s two teams apart', async () => {
		profile(ME);
		addFiveMains();
		addFiveMains(OTHER_GUILD, 31);
		site.discord.join(OTHER_GUILD, ME, 'Pat');
		await site.services.teams.sync.join(OTHER_GUILD, ME);
		await post(join);
		expect(votes(OTHER_GUILD)).toEqual([]);
		const slot = expect.objectContaining({ start: START, joined: false, filled: 0 });
		expect(await data(signedIn, OTHER_GUILD)).toMatchObject({
			times: expect.arrayContaining([slot])
		});
		expect(await data(signedIn, GUILD)).toMatchObject({
			times: expect.arrayContaining([expect.objectContaining({ start: START, filled: 1 })])
		});
	});

	test('refuses a time outside the schedule or an unknown action', async () => {
		profile(ME);
		expect(await post({ intent: 'join', start: String(NOW) })).toMatchObject({
			value: { status: 400 }
		});
		expect(await post({ intent: 'shout', start: String(START) })).toMatchObject({
			value: { status: 400 }
		});
		expect(votes()).toEqual([]);
	});
});

describe('a confirmed scrim', () => {
	test('shows current players to members and booking history to Managers', async () => {
		confirmedWithMe();
		expect(await data(signedIn, GUILD, `?at=${START}`)).toMatchObject({
			sessions: null,
			bookings: [{ id: 1, role: 'vanguard', playerStatus: 'playing' }],
			details: { seated: expect.arrayContaining([{ name: 'Pat', self: true, role: 'vanguard' }]), waiting: [], available: [] }
		});
		const roster = await data(asBoss);
		expect(roster).toMatchObject({
			sessions: [{ id: 1, startsAt: START, short: false }]
		});
		expect(JSON.stringify(roster)).toContain('Pat');
		expect(await post(join)).toMatchObject({ value: { status: 409 } });
	});

	test('lets a player withdraw and tells the Managers', async () => {
		confirmedWithMe();
		const withdraw = { intent: 'withdraw', session: '1' };
		expect(await post(withdraw, asBoss)).toMatchObject({ value: { status: 409 } });
		expect(await post(withdraw)).toEqual({ redirect: `/team/${GUILD}/scrims#my-scrims` });
		expect(lines().filter((line) => line.includes('can no longer play'))).toHaveLength(1);
		expect(await data()).toMatchObject({ bookings: [{ playerStatus: 'withdrawn' }] });
		const roster = await data(asBoss);
		expect(roster).toMatchObject({ sessions: [{ short: true }] });
		expect(rendered(roster)).toContain('short a player');
	});

	test('loses a player who is removed from the team on the settings page', async () => {
		const [other] = confirmedWithMe();
		await outcome(() =>
			call(settingsActions.remove, {
				locals: asBoss,
				params: { guild: GUILD },
				request: new Request(`${ORIGIN}/team/${GUILD}/settings`, {
					method: 'POST',
					body: new URLSearchParams({ member: other })
				})
			})
		);
		expect(
			db.prepare('SELECT status FROM session_players WHERE discord_id = ?').pluck().get(other)
		).toBe('withdrawn');
		expect(lines().some((line) => line.includes(`<@${other}> can no longer play`))).toBe(true);
	});

	test('loses a player who leaves the Discord server', async () => {
		confirmedWithMe();
		await site.services.teams.sync.memberLeft(GUILD, playerId(13));
		expect(lines().some((line) => line.includes('can no longer play'))).toBe(true);
	});
});

describe('Managers on the page', () => {
	const start = START + 4 * SLOT_SECONDS;
	/** Pat's team full for a later time, with Bo as its Manager. */
	function full() {
		profile(ME);
		const others = addFiveMains();
		for (const id of [ME, ...others]) setVote(db, GUILD, id, start, true, NOW);
		return others;
	}
	const ready = async () => (await data(asBoss)).ready!;

	test('see the full times and what is happening with each, which players do not', async () => {
		full();
		expect(await data()).toMatchObject({ ready: null });
		expect(await ready()).toMatchObject([
			{ start, advertNumber: null, asked: false, paused: false }
		]);
		await site.services.scrims.advance();
		expect(await ready()).toMatchObject([{ advertNumber: 1, asked: false }]);
		addOffer(db, '1', start, start + 7200);
		await site.services.scrims.advance();
		expect(await ready()).toMatchObject([{ advertNumber: null, asked: true }]);
		const body = rendered(await data(asBoss));
		expect(body).toContain('Confirm scrim');
		expect(body).toContain('asked an opponent');
		site.services.scrims.blockTeam(GUILD);
		expect(await ready()).toMatchObject([{ paused: true, asked: false }]);
	});

	test('confirm a full time, checking that the lineup is still the same', async () => {
		const [other] = full();
		const [{ lineupKey }] = await ready();
		const confirm = { intent: 'confirm', start: String(start), lineup: lineupKey };
		expect(await post(confirm)).toEqual({ error: 403 });
		expect(await post({ ...confirm, lineup: 'stale' }, asBoss)).toMatchObject({
			value: { status: 409 }
		});
		expect(await post(confirm, asBoss)).toEqual({
			redirect: `/team/${GUILD}/scrims#team-scrims`
		});
		expect(await post(confirm, asBoss)).toMatchObject({ value: { status: 409 } });
		expect(await data(asBoss)).toMatchObject({ ready: [], sessions: [{ startsAt: start }] });
		expect(lines()).toContain(`<@${BOSS}> confirmed the scrim at <t:${start}:F>.`);
		expect(other).toBeDefined();
		expect(rendered(await data(asBoss))).toContain('Cancel scrim');
	});

	test('cancel a confirmed scrim only after ticking the box', async () => {
		full();
		site.services.scrims.confirmScrim(GUILD, start, BOSS);
		const cancel = { intent: 'cancel', start: String(start), confirm: 'yes' };
		expect(await post(cancel)).toEqual({ error: 403 });
		expect(await post({ intent: 'cancel', start: String(start) }, asBoss)).toMatchObject({
			value: { status: 400 }
		});
		expect(await post(cancel, asBoss)).toEqual({
			redirect: `/team/${GUILD}/scrims#team-scrims`
		});
		expect(await post(cancel, asBoss)).toMatchObject({ value: { status: 409 } });
		expect(await data()).toMatchObject({ bookings: [{ status: 'cancelled' }] });
	});
});

describe('changes to a team', () => {
	const list = (guildId = GUILD) =>
		site.services.scrims.board.listItem(
			{
				guildId,
				startsAt: START,
				endsAt: START + 7200,
				rankMin: 'Gold I',
				rankMax: 'Diamond I'
			},
			NOW
		);

	test('reach its listed times when a Manager changes the rank range', async () => {
		list();
		await outcome(() =>
			call(settingsActions.range, {
				locals: asBoss,
				params: { guild: GUILD },
				request: new Request(`${ORIGIN}/team/${GUILD}/settings`, {
					method: 'POST',
					body: new URLSearchParams({ min: 'Silver I', max: 'Platinum I' })
				})
			})
		);
		expect(site.services.scrims.board.listed(NOW)).toMatchObject([
			{ rankMin: 'Silver I', rankMax: 'Platinum I' }
		]);
	});

	test('take its times off the advert when the bot is removed from the server', async () => {
		list();
		list(OTHER_GUILD);
		await site.services.teams.lifecycle.deactivate(GUILD);
		expect(site.services.scrims.board.listed(NOW)).toMatchObject([{ guildId: OTHER_GUILD }]);
		expect(
			db.prepare("SELECT status FROM advert_items WHERE guild_id = ?").pluck().get(GUILD)
		).toBe('removed');
	});
});

test('saving a profile makes the scrim round look again', async () => {
	const changed = vi.spyOn(site.services.scrims, 'changed');
	const form = new FormData();
	for (const [key, value] of [
		['account', site.services.picks.sign(ME, { uid: '555', name: 'Player' })],
		['time_zone', 'UTC'],
		['best_role', 'vanguard'],
		['second_role', ''],
		['slot', '13']
	]) {
		form.append(key, value);
	}
	await outcome(() =>
		call(profileActions.default, {
			locals: signedIn,
			params: { game: SCRIM_GAME },
			request: new Request(`${ORIGIN}/profile/${SCRIM_GAME}`, { method: 'POST', body: form })
		})
	);
	expect(changed).toHaveBeenCalled();
});
