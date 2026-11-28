/** DMs: one per member per scrim time, edited as it changes, removed after the session. */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { SESSION_SECONDS, SLOT_SECONDS } from '../src/lib/scrims.ts';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import type { DmRecipients } from '../src/lib/server/config.ts';
import {
	deliverNotifications,
	emptyTrash,
	removeExpiredNotifications
} from '../src/lib/server/servers/rionnag/notify/deliver.ts';
import { planNotifications } from '../src/lib/server/servers/rionnag/notify/plan.ts';
import { decide } from '../src/lib/server/servers/rionnag/review/store.ts';
import {
	cancelBooking,
	confirmBooking,
	setVote,
	withdraw
} from '../src/lib/server/servers/rionnag/scrims/booking.ts';
import { createWarnOnce } from '../src/lib/server/servers/rionnag/warn.ts';
import { fakeDiscord, textOf, type FakeDiscord } from './discord-fake.ts';
import { silentLogger } from './helpers.ts';
import { addOffer, addPlayer, currentKey, NOW, OWNER, readyTeam, START } from './scrim-fixtures.ts';

const SITE = 'https://esports.example';
const MANAGER = '100000000000000050';
const EVENING = [{ day: 5, start: 18 * 60, end: 24 * 60 }];

let db: Db;
let discord: FakeDiscord;
beforeEach(() => {
	db = openDatabase(':memory:');
	discord = fakeDiscord();
});
afterEach(() => db.close());

async function pass(options: { now?: number; recipients?: DmRecipients } = {}) {
	const { now = NOW, recipients = 'all' } = options;
	planNotifications(db, { now, ownerId: OWNER });
	const warn = createWarnOnce(silentLogger);
	await deliverNotifications({
		db, discord, recipients, publicOrigin: SITE, ownerId: OWNER, now, warn
	});
	await emptyTrash(db, discord, warn);
}
const dm = (userId: string) => textOf(discord.dms(userId)[0]);
const rows = (discordId: string) =>
	db.prepare('SELECT subject, status FROM notifications WHERE discord_id=? ORDER BY subject')
		.all(discordId) as { subject: string; status: string }[];
const sends = () => discord.sendDm.mock.calls.length;
const booking = () => db.prepare('SELECT id FROM scrim_sessions').pluck().get() as number;
const confirm = () =>
	expect(confirmBooking(db, OWNER, START, { minimum: '', maximum: '' }, currentKey(db), NOW)).toBe('ok');

describe('opponent found', () => {
	test('includes an advert that gives only a start time', async () => {
		const id = addPlayer(db, 1);
		addOffer(db, '1', START, null);
		await pass();
		expect(dm(id)).toContain('A scrim fits you');
	});

	test('tells a member who fits, with a link to join on the site', async () => {
		const id = addPlayer(db, 1);
		addPlayer(db, 2, { bestRole: 'duelist' });
		setVote(db, '100000000000000002', START, true, NOW);
		addOffer(db, '1');
		await pass();
		expect(discord.dms(id)).toHaveLength(1);
		for (const part of ['A scrim fits you', `<t:${START}:F>`, '1/6', 'Diamond',
			`${SITE}/scrims?at=${START}#slot-${START}`]) {
			expect(dm(id), part).toContain(part);
		}
		expect(discord.dms(id)[0].components).toBeUndefined();
	});

	test('sends one DM for each two-hour window of a long advert, once', async () => {
		const id = addPlayer(db, 1, { availability: EVENING });
		addOffer(db, '1', START, START + 6 * 3600);
		await pass();
		await pass();
		await pass({ now: NOW + 60 });
		expect(rows(id).map((r) => r.subject))
			.toEqual([`scrim:${START}`, `scrim:${START + SESSION_SECONDS}`]);
		expect(sends()).toBe(2);
	});

	test('edits the same DM when another advert or player arrives', async () => {
		const id = addPlayer(db, 1);
		addOffer(db, '1');
		await pass();
		addOffer(db, '2', START, START + SESSION_SECONDS);
		setVote(db, addPlayer(db, 2, { bestRole: 'duelist', availability: [] }), START, true, NOW);
		await pass();
		expect(sends()).toBe(1);
		expect(discord.dms(id)).toHaveLength(1);
		expect(dm(id)).toContain('2 opponent adverts');
		expect(dm(id)).toContain('1/6');
	});

	test('says so when the advert disappears, and may then offer an overlapping time', async () => {
		const id = addPlayer(db, 1);
		addOffer(db, '1');
		await pass();
		db.prepare('DELETE FROM feed_messages').run();
		await pass();
		expect(dm(id)).toContain('No opponent advert');
		addOffer(db, '2', START + SLOT_SECONDS);
		await pass();
		expect(sends()).toBe(2);
	});

	test('skips members already in that time or busy at an overlapping one', async () => {
		const joined = addPlayer(db, 1, { availability: EVENING });
		setVote(db, joined, START + SLOT_SECONDS, true, NOW);
		addOffer(db, '1');
		await pass();
		expect(sends()).toBe(0);
		expect(rows(joined)).toEqual([]);
	});

	test('stays quiet for a full team, a past time and members who cannot join', async () => {
		readyTeam(db);
		const free = addPlayer(db, 7);
		const community = addPlayer(db, 8, { status: 'pending' });
		const away = addPlayer(db, 9, { availability: [{ day: 0, start: 600, end: 900 }] });
		addOffer(db, '1');
		await pass();
		for (const id of [free, community, away]) expect(discord.dms(id)).toEqual([]);
		addOffer(db, '2', START + 4 * SLOT_SECONDS);
		db.prepare('DELETE FROM host_votes').run();
		await pass({ now: START + 5 * SLOT_SECONDS });
		expect(discord.dms(free)).toEqual([]);
	});

	test('does not alert someone for an advert that was already there before them', async () => {
		addOffer(db, '1');
		await pass();
		const late = addPlayer(db, 1);
		await pass();
		expect(discord.dms(late)).toEqual([]);
	});
});

describe('booked scrims', () => {
	test('tell the owner a team is ready, then keep one DM per person through every change', async () => {
		const ids = readyTeam(db);
		await pass();
		expect(sends()).toBe(1);
		expect(dm(OWNER)).toContain('ready to confirm');
		expect(dm(OWNER)).toContain(`${SITE}/owner/scrims`);
		expect(db.prepare('SELECT username FROM members WHERE discord_id=?').pluck().get(OWNER)).toBe('owner');

		const ownerDm = () => [...discord.messages].find(([, m]) => m.channelId === `dm-${OWNER}`)![0];
		const readyId = ownerDm();
		confirm();
		await pass();
		// The owner confirmed it themselves, so their DM is only edited.
		expect(sends()).toBe(7);
		expect(ownerDm()).toBe(readyId);
		expect(dm(OWNER)).toContain('Scrim confirmed');
		expect(dm(ids[0])).toContain('Scrim confirmed');
		expect(dm(ids[0])).toContain('Vanguard');
		expect(dm(ids[0])).toContain(`${SITE}/scrims#my-scrims`);

		expect(withdraw(db, ids[0], booking(), NOW)).toBe('ok');
		await pass();
		await pass();
		// A new DM, so Discord notifies the owner; the player's own change is only an edit.
		expect(sends()).toBe(8);
		expect(ownerDm()).not.toBe(readyId);
		expect(dm(OWNER)).toContain('cannot make it');
		expect(dm(ids[0])).toContain('You cannot make it');
		expect(dm(ids[1])).toContain('Scrim confirmed');

		expect(cancelBooking(db, booking(), NOW)).toBe('ok');
		await pass();
		// Everyone on that roster is told, including the owner and the player who had withdrawn.
		for (const id of [OWNER, ...ids]) expect(dm(id), id).toContain('Scrim cancelled');
		// A new DM for each of the five still playing, replacing the old one.
		await pass();
		expect(sends()).toBe(13);
		expect(discord.sendDm.mock.calls.slice(8).map(([id]) => id).sort()).toEqual(ids.slice(1).sort());
		for (const id of [OWNER, ...ids]) expect(discord.dms(id)).toHaveLength(1);
		expect(discord.messages.size).toBe(7);
	});

	test('notify the owner once about a broken team, however many drop out', async () => {
		const ids = readyTeam(db);
		await pass();
		confirm();
		withdraw(db, ids[0], booking(), NOW);
		await pass();
		const after = sends();
		withdraw(db, ids[1], booking(), NOW);
		await pass();
		expect(sends()).toBe(after);
		expect(dm(OWNER)).toContain('Player 2');
	});

	test('do not notify the owner again when a team becomes ready a second time', async () => {
		const ids = readyTeam(db);
		await pass();
		setVote(db, ids[0], START, false, NOW);
		await pass();
		setVote(db, ids[0], START, true, NOW);
		await pass();
		expect(sends()).toBe(1);
		expect(dm(OWNER)).toContain('ready to confirm');
	});

	describe('after an earlier DM about the same time', () => {
		/** A player who was alerted, then joined the team that gets confirmed. */
		async function alerted() {
			addOffer(db, '1');
			const [first] = readyTeam(db);
			db.prepare('DELETE FROM host_votes WHERE discord_id = ?').run(first);
			await pass();
			expect(dm(first)).toContain('A scrim fits you');
			setVote(db, first, START, true, NOW);
			await pass();
			const booked = () =>
				expect(confirmBooking(db, OWNER, START, { messageId: '1' }, currentKey(db), NOW)).toBe('ok');
			const calls = () => discord.sendDm.mock.calls.filter(([id]) => id === first);
			return { first, booked, calls };
		}

		test('send the confirmation as a new DM and remove the old one', async () => {
			const { first, booked, calls } = await alerted();
			expect(calls()).toHaveLength(1);
			booked();
			await pass();
			await pass();
			expect(calls()).toHaveLength(2);
			// Otherwise Discord would answer with the first message instead of making a new one.
			expect(calls()[1][2]).not.toBe(calls()[0][2]);
			expect(discord.dms(first)).toHaveLength(1);
			expect(dm(first)).toContain('Scrim confirmed');
		});

		test('keep the old DM until the new one has been sent', async () => {
			const { first, booked } = await alerted();
			booked();
			discord.sendDm.mockRejectedValue(new Error('timeout'));
			await pass();
			expect(discord.dms(first)).toHaveLength(1);
			expect(dm(first)).not.toContain('Scrim confirmed');
			discord.sendDm.mockReset();
			discord.sendDm.mockImplementation(async () => ({ channelId: 'new', messageId: '1' }));
			await pass();
			expect(discord.dms(first)).toEqual([]);
		});

		test('edit the old DM when a new one is refused, without trying again', async () => {
			const { first, booked, calls } = await alerted();
			booked();
			discord.sendDm.mockResolvedValue(null);
			await pass();
			await pass();
			expect(calls()).toHaveLength(2);
			expect(discord.dms(first)).toHaveLength(1);
			expect(dm(first)).toContain('Scrim confirmed');
		});

		test('leave nothing behind if the member leaves while it is being replaced', async () => {
			const { first, booked } = await alerted();
			booked();
			const original = discord.sendDm.getMockImplementation()!;
			discord.sendDm.mockImplementation(async (...args) => {
				const sent = await original(...args);
				if (args[0] === first) db.prepare('DELETE FROM members WHERE discord_id=?').run(first);
				return sent;
			});
			await pass();
			expect(discord.dms(first)).toEqual([]);
		});
	});

	test('send the owner a new DM when their earlier one was only an alert', async () => {
		const owner = addPlayer(db, 99);
		addOffer(db, '1');
		await pass();
		expect(dm(owner)).toContain('A scrim fits you');
		readyTeam(db);
		await pass();
		expect(discord.sendDm.mock.calls.filter(([id]) => id === owner)).toHaveLength(2);
		expect(discord.dms(owner)).toHaveLength(1);
		expect(dm(owner)).toContain('ready to confirm');
	});

	test('turn an earlier alert into the confirmation for a player and "booked" for others', async () => {
		const bystander = addPlayer(db, 7);
		addOffer(db, '1');
		await pass();
		readyTeam(db);
		expect(confirmBooking(db, OWNER, START, { messageId: '1' }, currentKey(db), NOW)).toBe('ok');
		await pass();
		expect(discord.sendDm.mock.calls.filter(([id]) => id === bystander)).toHaveLength(1);
		expect(discord.dms(bystander)).toHaveLength(1);
		expect(dm(bystander)).toContain('booked');
	});

	test('ignore a team that stopped being ready before anyone was told', async () => {
		const ids = readyTeam(db);
		setVote(db, ids[0], START, false, NOW);
		await pass();
		expect(sends()).toBe(0);
		setVote(db, ids[0], START, true, NOW);
		await pass();
		expect(dm(OWNER)).toContain('ready to confirm');
	});

	test('escape player names in the owner roster', async () => {
		readyTeam(db);
		db.prepare("UPDATE members SET display_name='[click](https://evil.example) <@1>'").run();
		await pass();
		expect(dm(OWNER)).not.toContain('[click](https://evil.example)');
		expect(dm(OWNER)).not.toContain(' <@1>');
	});
});

describe('delivery', () => {
	function alert() {
		const id = addPlayer(db, 1);
		addOffer(db, '1');
		return id;
	}

	test('sends nothing while DMs are off and the current state once allowed', async () => {
		const ids = readyTeam(db);
		await pass({ recipients: [] });
		expect(sends()).toBe(0);
		confirm();
		await pass({ recipients: [ids[1]] });
		expect(sends()).toBe(1);
		expect(dm(ids[1])).toContain('Scrim confirmed');
		await pass();
		// The owner never heard it was ready and has nothing left to do.
		expect(sends()).toBe(6);
		expect(discord.dms(OWNER)).toEqual([]);
	});

	test('gives up on someone who does not accept DMs', async () => {
		const id = alert();
		discord.sendDm.mockResolvedValue(null);
		await pass();
		await pass();
		expect(sends()).toBe(1);
		expect(rows(id)).toEqual([{ subject: `scrim:${START}`, status: 'undeliverable' }]);
	});

	test('tries again after a temporary failure without blocking others', async () => {
		const id = alert();
		const other = addPlayer(db, 2);
		discord.sendDm.mockRejectedValueOnce(new Error('timeout'));
		await pass();
		expect(discord.dms(other).length + discord.dms(id).length).toBe(1);
		await pass();
		expect(discord.dms(id)).toHaveLength(1);
		expect(discord.dms(other)).toHaveLength(1);
		const [first, second] = discord.sendDm.mock.calls.filter((c) => c[0] === discord.sendDm.mock.calls[0][0]);
		expect(second[2]).toBe(first[2]);
	});

	test('does not send again a DM that was deleted', async () => {
		const id = alert();
		await pass();
		discord.messages.clear();
		setVote(db, addPlayer(db, 2, { bestRole: 'duelist', availability: [] }), START, true, NOW);
		await pass();
		await pass();
		expect(sends()).toBe(1);
		expect(rows(id)).toEqual([{ subject: `scrim:${START}`, status: 'deleted' }]);
	});

	test('removes scrim DMs once the session is over, whatever the DM setting', async () => {
		const id = alert();
		await pass();
		const later = START + SESSION_SECONDS;
		await removeExpiredNotifications(db, discord, later - 1, createWarnOnce(silentLogger));
		expect(discord.dms(id)).toHaveLength(1);
		discord.remove.mockRejectedValueOnce(new Error('timeout'));
		await removeExpiredNotifications(db, discord, later, createWarnOnce(silentLogger));
		expect(rows(id)).toHaveLength(1);
		await removeExpiredNotifications(db, discord, later, createWarnOnce(silentLogger));
		expect(discord.dms(id)).toEqual([]);
		expect(rows(id)).toEqual([]);
		expect(db.prepare('SELECT count(*) FROM discord_trash').pluck().get()).toBe(0);
	});

	test('deletes a DM whose member left while it was being sent', async () => {
		const id = alert();
		const original = discord.sendDm.getMockImplementation()!;
		discord.sendDm.mockImplementationOnce(async (...args) => {
			const sent = await original(...args);
			db.prepare('DELETE FROM members WHERE discord_id=?').run(id);
			return sent;
		});
		await pass();
		await emptyTrash(db, discord, createWarnOnce(silentLogger));
		expect(discord.messages.size).toBe(0);
	});

	test('empties the deletion queue, keeping what could not be removed', async () => {
		const add = db.prepare("INSERT INTO discord_trash(channel_id, message_id) VALUES ('5', ?)");
		add.run('6');
		add.run('7');
		discord.remove.mockRejectedValueOnce(new Error('Missing Access'));
		const warn = vi.fn();
		await emptyTrash(db, discord, warn);
		expect(db.prepare('SELECT message_id FROM discord_trash').pluck().all()).toEqual(['6']);
		expect(warn).toHaveBeenCalled();
	});
});

describe('application decisions', () => {
	const appId = (id: string) =>
		db.prepare('SELECT id FROM applications WHERE discord_id=?').pluck().get(id) as number;
	const choose = (id: string, accept: boolean) =>
		decide(db, { applicationId: appId(id), revision: 1, accept, reviewerId: MANAGER }, NOW);

	test.each([[true, 'was accepted'], [false, 'was not accepted']])(
		'send one short DM linking to the dashboard (accepted: %s)',
		async (accept, words) => {
			const id = addPlayer(db, 1, { status: 'pending' });
			choose(id, accept);
			await pass();
			await pass();
			expect(sends()).toBe(1);
			expect(discord.edit).not.toHaveBeenCalled();
			expect(dm(id)).toContain(words);
			expect(dm(id)).toContain(`${SITE}/dashboard`);
		}
	);

	test('drop a decision DM that is out of date before it could be sent', async () => {
		const id = addPlayer(db, 1, { status: 'pending' });
		choose(id, false);
		db.prepare("UPDATE applications SET status='pending'").run();
		await pass();
		expect(sends()).toBe(0);
		expect(rows(id)[0].status).toBe('deleted');
	});
});
