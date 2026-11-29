/** DMs: one per member per scrim time, edited as it changes, removed after the session. */
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { SESSION_SECONDS, SLOT_SECONDS } from '../src/lib/scrims.ts';
import type { DmRecipients } from '../src/lib/server/config.ts';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import {
	cancelBooking, confirmBooking, setVote, withdraw
} from '../src/lib/server/features/scrims/booking.ts';
import {
	deliverNotifications, emptyTrash, removeExpiredNotifications
} from '../src/lib/server/features/scrims/notify/deliver.ts';
import { planNotifications } from '../src/lib/server/features/scrims/notify/plan.ts';
import { createWarnOnce } from '../src/lib/server/warn.ts';
import { fakeDiscord, textOf, type FakeDiscord } from './discord-fake.ts';
import { silentLogger } from './helpers.ts';
import {
	addOffer, addPlayer, currentKey, GUILD, joinTeam, MANAGER, NOW, OTHER_GUILD, readyTeam, START
} from './scrim-fixtures.ts';

const SITE = 'https://esports.example';
const EVENING = [{ day: 5, start: 18 * 60, end: 24 * 60 }];

let db: Db;
let discord: FakeDiscord;
beforeEach(() => {
	db = openDatabase(':memory:');
	discord = fakeDiscord();
});
afterEach(() => db.close());

async function pass(
	options: { now?: number; recipients?: DmRecipients; opponentAlerts?: boolean } = {}
) {
	const { now = NOW, recipients = 'all', opponentAlerts = true } = options;
	planNotifications(db, { now, opponentAlerts });
	const warn = createWarnOnce(silentLogger);
	await deliverNotifications({ db, discord, recipients, publicOrigin: SITE, now, warn });
	await emptyTrash(db, discord, warn);
}
const dm = (userId: string) => textOf(discord.dms(userId)[0]);
const rows = (discordId: string) =>
	db.prepare('SELECT subject, status FROM notifications WHERE discord_id=? ORDER BY subject')
		.all(discordId) as { subject: string; status: string }[];
const sends = () => discord.sendDm.mock.calls.length;
const subject = (start = START, guild = GUILD) => `scrim:${guild}:${start}`;
const booking = () => db.prepare('SELECT id FROM scrim_sessions').pluck().get() as number;
const join = (id: string, join = true) => setVote(db, GUILD, id, START, join, NOW);
const confirm = (opponentId: string | null = null) =>
	expect(confirmBooking(db, GUILD, MANAGER, START, currentKey(db), NOW, opponentId)).toBe('ok');

describe('opponent found', () => {
	test('includes an advert that gives only a start time', async () => {
		const id = addPlayer(db, 1);
		addOffer(db, '1', START, null);
		await pass();
		expect(dm(id)).toContain('A scrim fits you');
	});

	test('tells a member who fits, with a link to join on their team’s page', async () => {
		const id = addPlayer(db, 1);
		join(addPlayer(db, 2, { bestRole: 'duelist' }));
		addOffer(db, '1');
		await pass();
		expect(discord.dms(id)).toHaveLength(1);
		for (const part of ['A scrim fits you', `<t:${START}:F>`, '1/6', 'Diamond',
			`${SITE}/team/${GUILD}/scrims?at=${START}#slot-${START}`]) {
			expect(dm(id), part).toContain(part);
		}
		expect(discord.dms(id)[0].components).toBeUndefined();
	});

	test('links each member to their own team, and says nothing for an inactive one', async () => {
		const here = addPlayer(db, 1);
		const there = addPlayer(db, 2, { guildId: OTHER_GUILD });
		addOffer(db, '1');
		db.prepare("UPDATE teams SET status = 'inactive', inactive_since = ? WHERE guild_id = ?")
			.run(NOW, GUILD);
		await pass();
		expect(discord.dms(here)).toEqual([]);
		expect(dm(there)).toContain(`${SITE}/team/${OTHER_GUILD}/scrims`);
	});

	test('says nothing for a team the bot has left, even a blocked one', async () => {
		const id = addPlayer(db, 1);
		addOffer(db, '1');
		db.prepare("UPDATE teams SET status = 'blocked', inactive_since = ? WHERE guild_id = ?")
			.run(NOW, GUILD);
		await pass();
		expect(discord.dms(id)).toEqual([]);
	});

	test('can be switched off without touching the DMs about booked scrims', async () => {
		const ids = readyTeam(db);
		const free = addPlayer(db, 7);
		addOffer(db, '1', START + 4 * SLOT_SECONDS);
		await pass({ opponentAlerts: false });
		expect(sends()).toBe(0);
		confirm();
		await pass({ opponentAlerts: false });
		expect(sends()).toBe(6);
		expect(discord.dms(free)).toEqual([]);
		expect(dm(ids[0])).toContain('Scrim confirmed');
	});

	test('tells a member of two teams about one window only once', async () => {
		const id = addPlayer(db, 1);
		joinTeam(db, id, 'member', OTHER_GUILD);
		addOffer(db, '1');
		await pass();
		await pass();
		expect(sends()).toBe(1);
		expect(rows(id)).toHaveLength(1);
	});

	test('sends one DM for each two-hour window of a long advert, once', async () => {
		const id = addPlayer(db, 1, { availability: EVENING });
		addOffer(db, '1', START, START + 6 * 3600);
		await pass();
		await pass();
		await pass({ now: NOW + 60 });
		expect(rows(id).map((r) => r.subject))
			.toEqual([subject(), subject(START + SESSION_SECONDS)]);
		expect(sends()).toBe(2);
	});

	test('edits the same DM when another advert or player arrives', async () => {
		const id = addPlayer(db, 1);
		addOffer(db, '1');
		await pass();
		addOffer(db, '2', START, START + SESSION_SECONDS);
		join(addPlayer(db, 2, { bestRole: 'duelist', availability: [] }));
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

	test('escapes text taken from an advert', async () => {
		const id = addPlayer(db, 1);
		addOffer(db, '1');
		db.prepare("UPDATE feed_offers SET rank_minimum = '[click](https://evil.example) <@1>'").run();
		await pass();
		expect(dm(id)).not.toContain('[click](https://evil.example)');
		expect(dm(id)).not.toContain(' <@1>');
	});

	test('skips members already in that time or busy at an overlapping one', async () => {
		const joined = addPlayer(db, 1, { availability: EVENING });
		setVote(db, GUILD, joined, START + SLOT_SECONDS, true, NOW);
		addOffer(db, '1');
		await pass();
		expect(sends()).toBe(0);
		expect(rows(joined)).toEqual([]);
	});

	test('stays quiet for a full team, a past time and people who cannot join', async () => {
		readyTeam(db);
		const free = addPlayer(db, 7);
		const outsider = addPlayer(db, 8, { tier: null });
		const away = addPlayer(db, 9, { availability: [{ day: 0, start: 600, end: 900 }] });
		addOffer(db, '1');
		await pass();
		for (const id of [free, outsider, away]) expect(discord.dms(id)).toEqual([]);
		addOffer(db, '2', START + 4 * SLOT_SECONDS);
		db.prepare('DELETE FROM host_votes').run();
		await pass({ now: START + 5 * SLOT_SECONDS });
		expect(discord.dms(free)).toEqual([]);
	});

	test('does not alert someone for an advert that was already there before them', async () => {
		addPlayer(db, 2, { availability: [] });
		addOffer(db, '1');
		await pass();
		const late = addPlayer(db, 1);
		await pass();
		expect(discord.dms(late)).toEqual([]);
	});
});

describe('booked scrims', () => {
	test('keep one DM per player through every change', async () => {
		const ids = readyTeam(db);
		await pass();
		expect(sends()).toBe(0);
		confirm();
		await pass();
		expect(sends()).toBe(6);
		expect(dm(ids[0])).toContain('Scrim confirmed');
		expect(dm(ids[0])).toContain('Vanguard');
		expect(dm(ids[0])).toContain(`${SITE}/team/${GUILD}/scrims#my-scrims`);

		expect(withdraw(db, GUILD, ids[0], booking(), NOW)).toBe('ok');
		await pass();
		await pass();
		// The player's own change is only an edit.
		expect(sends()).toBe(6);
		expect(dm(ids[0])).toContain('You cannot make it');
		expect(dm(ids[1])).toContain('Scrim confirmed');

		expect(cancelBooking(db, GUILD, booking(), NOW)).toBe('ok');
		await pass();
		await pass();
		// Everyone on that roster is told, including the player who had withdrawn.
		for (const id of ids) expect(dm(id), id).toContain('Scrim cancelled');
		// A new DM for each of the five still playing, replacing the old one.
		expect(sends()).toBe(11);
		expect(discord.sendDm.mock.calls.slice(6).map(([id]) => id).sort()).toEqual(ids.slice(1).sort());
		for (const id of ids) expect(discord.dms(id)).toHaveLength(1);
		expect(discord.messages.size).toBe(6);
	});

	describe('after an earlier DM about the same time', () => {
		/** A player who was alerted, then joined the team that gets confirmed. */
		async function alerted() {
			addOffer(db, '1');
			const [first] = readyTeam(db);
			db.prepare('DELETE FROM host_votes WHERE discord_id = ?').run(first);
			await pass();
			expect(dm(first)).toContain('A scrim fits you');
			join(first);
			await pass();
			const calls = () => discord.sendDm.mock.calls.filter(([id]) => id === first);
			return { first, calls };
		}

		test('send the confirmation as a new DM and remove the old one', async () => {
			const { first, calls } = await alerted();
			expect(calls()).toHaveLength(1);
			confirm();
			await pass();
			await pass();
			expect(calls()).toHaveLength(2);
			// Otherwise Discord would answer with the first message instead of making a new one.
			expect(calls()[1][2]).not.toBe(calls()[0][2]);
			expect(discord.dms(first)).toHaveLength(1);
			expect(dm(first)).toContain('Scrim confirmed');
		});

		test('keep the old DM until the new one has been sent', async () => {
			const { first } = await alerted();
			confirm();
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
			const { first, calls } = await alerted();
			confirm();
			discord.sendDm.mockResolvedValue(null);
			await pass();
			await pass();
			expect(calls()).toHaveLength(2);
			expect(discord.dms(first)).toHaveLength(1);
			expect(dm(first)).toContain('Scrim confirmed');
		});

		test('leave nothing behind if the member leaves while it is being replaced', async () => {
			const { first } = await alerted();
			confirm();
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

	test('turn an earlier alert into "booked" for those not playing', async () => {
		const bystander = addPlayer(db, 7);
		addOffer(db, '1');
		await pass();
		readyTeam(db);
		confirm();
		await pass();
		expect(discord.sendDm.mock.calls.filter(([id]) => id === bystander)).toHaveLength(1);
		expect(discord.dms(bystander)).toHaveLength(1);
		expect(dm(bystander)).toContain('booked');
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
		confirm();
		await pass({ recipients: [] });
		expect(sends()).toBe(0);
		await pass({ recipients: [ids[1]] });
		expect(sends()).toBe(1);
		expect(dm(ids[1])).toContain('Scrim confirmed');
		await pass();
		expect(sends()).toBe(6);
	});

	test('gives up on someone who does not accept DMs', async () => {
		const id = alert();
		discord.sendDm.mockResolvedValue(null);
		await pass();
		await pass();
		expect(sends()).toBe(1);
		expect(rows(id)).toEqual([{ subject: subject(), status: 'undeliverable' }]);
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
		join(addPlayer(db, 2, { bestRole: 'duelist', availability: [] }));
		await pass();
		await pass();
		expect(sends()).toBe(1);
		expect(rows(id)).toEqual([{ subject: subject(), status: 'deleted' }]);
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
