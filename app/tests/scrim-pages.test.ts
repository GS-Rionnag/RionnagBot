import { isHttpError, isRedirect } from '@sveltejs/kit';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { SLOT_SECONDS } from '../src/lib/scrims.ts';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { createGuildOwner, restFetchOwner } from '../src/lib/server/servers/rionnag/owner.ts';
import { getServices, type Services } from '../src/lib/server/services.ts';
import { load as dashboard } from '../src/routes/dashboard/+page.server.ts';
import { actions as ownerActions, load as ownerPage } from '../src/routes/owner/scrims/+page.server.ts';
import { actions as scrimActions, load as scrims } from '../src/routes/scrims/+page.server.ts';
import { silentLogger } from './helpers.ts';
import { addOffer, addPlayer, currentKey, NOW, OWNER, readyTeam, START } from './scrim-fixtures.ts';

vi.mock('../src/lib/server/services.ts', () => ({ getServices: vi.fn() }));

let db: Db;
const guildOwner = vi.fn();
const membership = vi.fn();
const changed = vi.fn();
beforeEach(() => {
	db = openDatabase(':memory:');
	vi.useFakeTimers({ toFake: ['Date'] });
	vi.setSystemTime(new Date(NOW * 1000));
	guildOwner.mockReset().mockResolvedValue(OWNER);
	membership.mockReset().mockResolvedValue('member');
	changed.mockReset();
	vi.mocked(getServices).mockReturnValue({ db, guildOwner, membership, changed } as unknown as Services);
});
afterEach(() => {
	vi.useRealTimers();
	db.close();
});

const local = (discordId: string | null): App.Locals => ({
	unverified: false,
	user: discordId ? { discordId, displayName: 'Player', username: 'player', avatarHash: null } : null
});
const origin = 'http://localhost:8100';
const resource = (path: string) => new URL(path, origin);
const handle = async (handler: unknown, event: object) => {
	try {
		return await (handler as (event: object) => unknown)(event);
	} catch (error) {
		if (isRedirect(error)) return { redirect: error.location };
		if (isHttpError(error)) return { error: error.status };
		throw error;
	}
};
const open = (handler: unknown, id: string | null, path: string) =>
	handle(handler, { locals: local(id), url: resource(path) });
const post = (handler: unknown, id: string | null, path: string, body: Record<string, string>) => {
	const url = resource(path);
	const request = new Request(url, { method: 'POST', body: new URLSearchParams(body) });
	return handle(handler, { locals: local(id), url, request });
};

test('the member page defaults to fits me and attaches adverts only to covered times', async () => {
	const id = addPlayer(db, 1);
	addOffer(db, '1');
	expect(await open(scrims, null, '/scrims')).toEqual({ redirect: '/' });
	const data = await open(scrims, id, '/scrims');
	expect(data).toMatchObject({
		canJoin: true, showAll: false, selectedDay: '2026-11-28',
		times: [
			{ start: START, fits: true, opponents: [{ messageId: '1', rankMinimum: 'Diamond' }] },
			{ start: START + SLOT_SECONDS, fits: true, opponents: [] },
			{ start: START + 2 * SLOT_SECONDS, fits: true, opponents: [] },
			{ start: START + 3 * SLOT_SECONDS, fits: true, opponents: [] }
		]
	});
	expect(await open(scrims, id, '/scrims?view=all')).toMatchObject({
		showAll: true,
		times: expect.arrayContaining([expect.objectContaining({ start: START, fits: true }),
			expect.objectContaining({ fits: false })])
	});
	expect(await open(scrims, id, `/scrims?at=${START + 7 * 86400}`)).toMatchObject({
		selectedDay: '2026-12-05'
	});
});

test('joining and leaving act on the current member with a fresh membership check', async () => {
	const id = addPlayer(db, 1);
	const pending = addPlayer(db, 2, { status: 'pending' });
	const args = { intent: 'join', start: String(START) };
	expect(await post(scrimActions.default, pending, '/scrims', args)).toMatchObject({ status: 403 });
	membership.mockResolvedValueOnce('not_member');
	expect(await post(scrimActions.default, id, '/scrims', args)).toMatchObject({ status: 403 });
	expect(await post(scrimActions.default, id, '/scrims?view=all', args))
		.toEqual({ redirect: `/scrims?view=all&at=${START}#slot-${START}` });
	expect(membership).toHaveBeenLastCalledWith(id, true);
	expect(await open(scrims, id, '/scrims')).toMatchObject({
		times: expect.arrayContaining([expect.objectContaining({
			start: START, myRole: 'vanguard', joined: true,
			counts: { vanguard: 1, duelist: 0, strategist: 0 }
		})])
	});
	await post(scrimActions.default, id, '/scrims', { ...args, intent: 'leave' });
	expect(db.prepare('SELECT count(*) FROM host_votes').pluck().get()).toBe(0);
	// Only the two changes that were saved wake the bot.
	expect(changed).toHaveBeenCalledTimes(2);
});

test('an owner lookup is scoped to the current RIONNAG guild and fresh checks fail closed', async () => {
	const guildId = '100000000000000088';
	const otherGuild = '100000000000000077';
	const rest = { get: vi.fn().mockResolvedValue({ id: guildId, owner_id: OWNER }) };
	const check = createGuildOwner(restFetchOwner(rest, guildId), silentLogger);
	expect(await check()).toBe(OWNER);
	expect(rest.get).toHaveBeenCalledWith(`/guilds/${guildId}`);
	rest.get.mockResolvedValue({ id: otherGuild, owner_id: OWNER });
	expect(await check()).toBe(OWNER);
	expect(await check(true)).toBeNull();
});

test('owner actions reject non-owners, stale owners and missing cancellation consent', async () => {
	const [player] = readyTeam(db);
	const args = { intent: 'advert', start: String(START), lineup: currentKey(db), minimum: '', maximum: '' };
	expect(await open(ownerPage, player, '/owner/scrims')).toEqual({ error: 403 });
	expect(await post(ownerActions.default, player, '/owner/scrims', args)).toEqual({ error: 403 });
	expect(await open(ownerPage, OWNER, '/owner/scrims')).toMatchObject({ ready: [{ start: START }] });
	guildOwner.mockResolvedValueOnce(player);
	expect(await post(ownerActions.default, OWNER, '/owner/scrims', args)).toEqual({ error: 403 });
	expect(guildOwner).toHaveBeenLastCalledWith(true);
	guildOwner.mockResolvedValueOnce(null);
	expect(await post(ownerActions.default, OWNER, '/owner/scrims', args)).toEqual({ error: 503 });
	expect(db.prepare('SELECT count(*) FROM scrim_sessions').pluck().get()).toBe(0);
	expect(await post(ownerActions.default, OWNER, '/owner/scrims', args))
		.toEqual({ redirect: '/owner/scrims#bookings' });
	expect(await post(ownerActions.default, OWNER, '/owner/scrims', { intent: 'cancel', session: '1' }))
		.toMatchObject({ status: 400 });
	expect(await open(ownerPage, OWNER, '/owner/scrims')).toMatchObject({
		bookings: [{ id: 1, status: 'confirmed', advertStatus: 'queued' }]
	});
	expect(await post(ownerActions.default, OWNER, '/owner/scrims', {
		intent: 'cancel', session: '1', confirm: 'cancel'
	})).toEqual({ redirect: '/owner/scrims#bookings' });
	expect(await open(ownerPage, OWNER, '/owner/scrims')).toMatchObject({
		bookings: [{ id: 1, status: 'cancelled', advertStatus: 'cancelled' }]
	});
	// The confirmation and the cancellation.
	expect(changed).toHaveBeenCalledTimes(2);
});

test('manual confirmation appears on the dashboard and the member can withdraw', async () => {
	const [player] = readyTeam(db);
	const link = addOffer(db, '1');
	expect(await post(ownerActions.default, OWNER, '/owner/scrims', {
		intent: 'confirm', start: String(START), opponent: '1', lineup: currentKey(db)
	})).toEqual({ redirect: '/owner/scrims#bookings' });
	expect(await open(ownerPage, OWNER, '/owner/scrims')).toMatchObject({
		bookings: [{ id: 1, opponentUrl: link, advertStatus: null }]
	});
	expect(await open(dashboard, player, '/dashboard')).toMatchObject({
		bookings: [{ id: 1, role: 'vanguard', playerStatus: 'playing' }]
	});
	changed.mockClear();
	expect(await post(scrimActions.default, player, '/scrims', { intent: 'withdraw', session: '1' }))
		.toEqual({ redirect: '/scrims#my-scrims' });
	expect(changed).toHaveBeenCalledTimes(1);
	expect(await open(dashboard, player, '/dashboard')).toMatchObject({
		bookings: [{ id: 1, playerStatus: 'withdrawn' }]
	});
	expect(await open(ownerPage, OWNER, '/owner/scrims')).toMatchObject({
		bookings: [{ players: expect.arrayContaining([{ displayName: 'Player 1', role: 'vanguard', status: 'withdrawn' }]) }]
	});
});

test('a claim after the cancellation form opened requires consent and the owner can find the posted advert', async () => {
	const [player] = readyTeam(db);
	await post(ownerActions.default, OWNER, '/owner/scrims', {
		intent: 'advert', start: String(START), lineup: currentKey(db), minimum: '', maximum: ''
	});
	const cancel = { intent: 'cancel', session: '1', confirm: 'cancel' };
	expect(await open(ownerPage, OWNER, '/owner/scrims')).toMatchObject({
		bookings: [{ advertStatus: 'queued', advertMayBePosted: false }]
	});
	db.prepare(`UPDATE advert_queue SET status = 'sending', destination_guild_id = '200000000000000001',
		destination_channel_id = '200000000000000002'`).run();
	expect(await post(ownerActions.default, OWNER, '/owner/scrims', cancel))
		.toMatchObject({ status: 409, data: { advertClaimed: true } });
	expect(await open(ownerPage, OWNER, '/owner/scrims')).toMatchObject({
		bookings: [{ status: 'confirmed', advertMayBePosted: true }]
	});
	expect(await post(ownerActions.default, OWNER, '/owner/scrims', { ...cancel, advert: 'acknowledged' }))
		.toEqual({ redirect: '/owner/scrims#bookings' });
	db.prepare("UPDATE advert_queue SET status = 'sent', message_id = '200000000000000003'").run();
	vi.setSystemTime(new Date((START + 7201) * 1000));
	expect(await open(ownerPage, OWNER, '/owner/scrims')).toMatchObject({
		bookings: [{
			status: 'cancelled', advertStatus: 'sent',
			advertUrl: 'https://discord.com/channels/200000000000000001/200000000000000002/200000000000000003'
		}]
	});
	expect(await open(ownerPage, player, '/owner/scrims')).toEqual({ error: 403 });
	expect(db.prepare('SELECT COUNT(*) FROM discord_trash').pluck().get()).toBe(0);
});
