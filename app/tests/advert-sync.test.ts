/**
 * Keeping the one advert message matching the board. The assistant account is stood in for by
 * finishing queued rows the way the sidecar does.
 */
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { SESSION_SECONDS } from '../src/lib/scrims.ts';
import { createBoard, renderAdvert, type Board } from '../src/lib/server/features/adverts/board.ts';
import { createAdvertSync, type AdvertSettings } from '../src/lib/server/features/adverts/sync.ts';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { outboxRow, type OutboxRow } from '../src/lib/server/link/outbox.ts';
import { addTeam, GUILD, NOW, OTHER_GUILD } from './scrim-fixtures.ts';

const CHANNEL = '300000000000000001';
const GAP = 900;
const HOUR = 3600;

let db: Db;
let board: Board;
let clock: number;

beforeEach(() => {
	db = openDatabase(':memory:');
	addTeam(db, GUILD);
	addTeam(db, OTHER_GUILD);
	board = createBoard(db);
	clock = NOW;
});
afterEach(() => db.close());

const make = (settings: Partial<AdvertSettings> = {}) =>
	createAdvertSync({ db, board, settings: { channelId: CHANNEL, ...settings } });
const sync = (settings: Partial<AdvertSettings> = {}) => make(settings).sync(clock);

const list = (hours: number, guildId = GUILD) =>
	board.listItem(
		{
			guildId,
			startsAt: NOW + hours * HOUR,
			endsAt: NOW + hours * HOUR + SESSION_SECONDS,
			rankMin: 'Diamond I',
			rankMax: 'Grandmaster III'
		},
		clock
	);
const unlist = (hours: number, guildId = GUILD) =>
	board.removeItem(guildId, NOW + hours * HOUR, clock);
const wanted = () => renderAdvert(board.listed(clock));

const rows = () =>
	(db.prepare('SELECT id FROM sidecar_outbox ORDER BY id').pluck().all() as number[]).map(
		(id) => outboxRow(db, id)!
	);
const open = () => rows().filter((row) => !['done', 'failed'].includes(row.status));
const only = () => {
	expect(open()).toHaveLength(1);
	return open()[0];
};
const post = () =>
	db.prepare('SELECT * FROM advert_post').get() as Record<string, unknown> | undefined;
const others = (count: number) =>
	db.prepare('UPDATE advert_post SET others_since_post = ?').run(count);

let sent = 0;
/** What the sidecar writes back when an action works. */
function done(row: OutboxRow = only()) {
	const result = row.kind === 'advert_post' ? { message_id: String(900 + ++sent) } : {};
	db.prepare(
		"UPDATE sidecar_outbox SET status = 'done', result = ?, updated_at = ? WHERE id = ?"
	).run(JSON.stringify(result), clock, row.id);
	return result.message_id;
}
const failed = (error: string, row: OutboxRow = only()) =>
	db.prepare(
		"UPDATE sidecar_outbox SET status = 'failed', error = ?, updated_at = ? WHERE id = ?"
	).run(error, clock, row.id);

/** One listed time, posted. Returns the message's ID. */
function posted(): string {
	list(24);
	expect(sync()).toBe(true);
	const id = done()!;
	sync();
	expect(open()).toEqual([]);
	return id;
}

describe('posting the advert', () => {
	test('does nothing until a channel is configured', () => {
		list(24);
		expect(sync({ channelId: null })).toBe(false);
		expect(post()).toBeUndefined();
		expect(rows()).toEqual([]);
	});

	test('keeps the channel’s row ready while nothing is listed', () => {
		expect(sync()).toBe(false);
		expect(post()).toMatchObject({ channel_id: CHANNEL, message_id: null });
		expect(rows()).toEqual([]);
	});

	test('posts the list once and remembers the message', () => {
		list(24);
		expect(sync()).toBe(true);
		expect(only()).toMatchObject({
			kind: 'advert_post',
			status: 'queued',
			payload: { channel_id: CHANNEL, content: wanted(), nonce: expect.stringMatching(/^.{1,25}$/) }
		});
		expect(sync()).toBe(false);
		expect(rows()).toHaveLength(1);
		// Others' messages from before our post do not count against it.
		others(9);
		clock += 5;
		const id = done();
		sync();
		expect(post()).toMatchObject({
			message_id: id,
			content: wanted(),
			posted_at: clock,
			others_since_post: 0
		});
		expect(open()).toEqual([]);
	});

	test('waits while the sidecar is working on it', () => {
		list(24);
		sync();
		for (const status of ['sending', 'uncertain']) {
			db.prepare('UPDATE sidecar_outbox SET status = ?').run(status);
			list(25);
			expect(sync(), status).toBe(false);
			expect(rows()).toHaveLength(1);
		}
	});

	test('replaces a post still queued when the list changes, and drops it when empty', () => {
		list(24);
		sync();
		const first = only();
		list(25);
		expect(sync()).toBe(true);
		expect(outboxRow(db, first.id)).toMatchObject({ status: 'failed', error: 'cancelled' });
		expect(only()).toMatchObject({ kind: 'advert_post', payload: { content: wanted() } });
		unlist(24);
		unlist(25);
		expect(sync()).toBe(false);
		expect(open()).toEqual([]);
		list(26);
		expect(sync()).toBe(true);
	});
});

describe('keeping it current', () => {
	test('edits the message in place when the list changes', () => {
		const id = posted();
		expect(sync()).toBe(false);
		list(30, OTHER_GUILD);
		sync();
		expect(only()).toMatchObject({
			kind: 'advert_edit',
			payload: { channel_id: CHANNEL, message_id: id, content: wanted() }
		});
		done();
		expect(sync()).toBe(false);
		expect(post()).toMatchObject({ message_id: id, content: wanted() });
	});

	test('edits it when a team’s rank range changes', () => {
		posted();
		db.prepare("UPDATE teams SET rank_min = 'Gold III' WHERE guild_id = ?").run(GUILD);
		board.refreshRanks();
		sync();
		expect(only().kind).toBe('advert_edit');
		expect(only().payload).toMatchObject({ content: expect.stringContaining('Gold III') });
	});

	test('edits it when a team is blocked', () => {
		posted();
		list(30, OTHER_GUILD);
		sync();
		done();
		sync();
		db.prepare("UPDATE teams SET status = 'blocked' WHERE guild_id = ?").run(OTHER_GUILD);
		sync();
		expect(only().payload).not.toMatchObject({ content: expect.stringContaining('\n2. ') });
	});

	test('deletes the message when nothing is listed', () => {
		const id = posted();
		unlist(24);
		sync();
		expect(only()).toMatchObject({
			kind: 'advert_delete',
			payload: { channel_id: CHANNEL, message_id: id }
		});
		done();
		sync();
		expect(post()).toMatchObject({ message_id: null, content: null });
		expect(open()).toEqual([]);
	});

	test('waits out the minimum gap before posting again after the list was empty', () => {
		posted();
		unlist(24);
		sync();
		done();
		list(25);
		clock = NOW + GAP - 1;
		expect(sync()).toBe(false);
		clock = NOW + GAP;
		sync();
		expect(only().kind).toBe('advert_post');
	});

	test('replaces a queued edit, or deletes instead when the list has emptied', () => {
		posted();
		list(25);
		sync();
		list(26);
		sync();
		expect(only()).toMatchObject({ kind: 'advert_edit', payload: { content: wanted() } });
		for (const hours of [24, 25, 26]) unlist(hours);
		sync();
		expect(only().kind).toBe('advert_delete');
	});
});

describe('bumping', () => {
	test('deletes and posts again after five messages from others, and starts counting anew', () => {
		const first = posted();
		clock = NOW + GAP;
		others(4);
		expect(sync()).toBe(false);
		others(5);
		sync();
		expect(only()).toMatchObject({ kind: 'advert_delete', payload: { message_id: first } });
		done();
		sync();
		expect(only()).toMatchObject({ kind: 'advert_post', payload: { content: wanted() } });
		const second = done();
		sync();
		expect(post()).toMatchObject({
			message_id: second,
			posted_at: clock,
			others_since_post: 0
		});
		expect(open()).toEqual([]);
	});

	test('is never more often than every 15 minutes', () => {
		posted();
		others(5);
		clock = NOW + GAP - 1;
		expect(sync()).toBe(false);
		clock = NOW + GAP;
		sync();
		expect(only().kind).toBe('advert_delete');
	});

	test('is never faster than the channel’s slowmode', () => {
		posted();
		others(50);
		clock = NOW + GAP;
		expect(sync({ slowmodeSeconds: 2 * GAP })).toBe(false);
		clock = NOW + 2 * GAP;
		expect(sync({ slowmodeSeconds: 2 * GAP })).toBe(true);
	});

	test('follows its configured limits', () => {
		posted();
		others(2);
		clock = NOW + 60;
		expect(sync({ bumpAfterMessages: 2, minGapSeconds: 60 })).toBe(true);
	});

	test('wins over an edit that is due at the same time', () => {
		posted();
		list(25);
		others(5);
		clock = NOW + GAP;
		sync();
		expect(only().kind).toBe('advert_delete');
	});

	test('does not post again while the delete is not confirmed', () => {
		posted();
		others(5);
		clock = NOW + GAP;
		sync();
		failed('unavailable');
		expect(sync()).toBe(false);
		expect(post()!.message_id).not.toBeNull();
		clock += GAP;
		sync();
		expect(only().kind).toBe('advert_delete');
	});
});

describe('when an action fails', () => {
	test('a refused post is tried again only after the gap', () => {
		list(24);
		sync();
		failed('captcha_required');
		expect(sync()).toBe(false);
		clock = NOW + GAP - 1;
		expect(sync()).toBe(false);
		clock = NOW + GAP;
		sync();
		expect(only().kind).toBe('advert_post');
		expect(rows()[1].payload).not.toMatchObject({
			nonce: (rows()[0].payload as { nonce: string }).nonce
		});
	});

	test.each(['advert_edit', 'advert_delete'])(
		'a message that is gone (%s) is forgotten',
		(kind) => {
			posted();
			if (kind === 'advert_edit') list(25);
			else unlist(24);
			clock = NOW + GAP;
			sync();
			expect(only().kind).toBe(kind);
			failed('not_found');
			sync();
			expect(post()!.message_id).toBeNull();
			if (kind === 'advert_edit') expect(only().kind).toBe('advert_post');
			else expect(open()).toEqual([]);
		}
	);

	test('another failed edit is tried again after the gap', () => {
		const id = posted();
		list(25);
		sync();
		failed('http_500');
		expect(sync()).toBe(false);
		clock += GAP;
		sync();
		expect(only()).toMatchObject({ kind: 'advert_edit', payload: { message_id: id } });
	});

	test('starts over when the channel is changed, without touching the old one', () => {
		posted();
		list(25);
		sync();
		const other = '300000000000000002';
		clock += 1;
		sync({ channelId: other });
		expect(post()).toMatchObject({ channel_id: other, message_id: null, others_since_post: 0 });
		expect(only()).toMatchObject({ kind: 'advert_post', payload: { channel_id: other } });
	});
});
