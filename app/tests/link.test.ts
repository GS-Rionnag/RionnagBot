/**
 * The link with the sidecar: queued assistant actions, authenticated loopback wake calls in both
 * directions and the sweep behind them. Only loopback sockets and temporary databases.
 */
import { createServer, type IncomingHttpHeaders } from 'node:http';
import { connect } from 'node:net';
import { networkInterfaces } from 'node:os';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { openDatabase, type Db } from '../src/lib/server/db/index.ts';
import { createLink, type Link } from '../src/lib/server/link/index.ts';
import {
	cancelQueued, enqueue, expireQueued, newNonce, outboxRow, updateQueued
} from '../src/lib/server/link/outbox.ts';
import { silentLogger } from './helpers.ts';

const SECRET = 'a'.repeat(64);
const NOW = 1_800_000_000;

let db: Db;
const links: Link[] = [];
const closers: (() => unknown)[] = [];

beforeEach(() => {
	db = openDatabase(':memory:');
});
afterEach(async () => {
	vi.useRealTimers();
	for (const link of links.splice(0)) await link.stop();
	for (const close of closers.splice(0)) await close();
	db.close();
});

function make(options: Partial<Parameters<typeof createLink>[0]> = {}): Link {
	const link = createLink({
		db,
		secret: SECRET,
		sidecarPort: 1,
		log: silentLogger,
		now: () => NOW,
		...options
	});
	links.push(link);
	return link;
}

async function listening(options: Partial<Parameters<typeof createLink>[0]> = {}) {
	const link = make(options);
	const address = (await link.start(0))!;
	return { link, address };
}

function wake(
	port: number,
	{
		topic = 'dm' as unknown,
		secret = SECRET as string | null,
		path = '/wake',
		method = 'POST',
		body = undefined as string | undefined
	} = {}
) {
	return fetch(`http://127.0.0.1:${port}${path}`, {
		method,
		headers: {
			'content-type': 'application/json',
			...(secret === null ? {} : { authorization: `Bearer ${secret}` })
		},
		body: method === 'POST' ? (body ?? JSON.stringify({ topic })) : undefined
	}).then((response) => response.status);
}

const row = (id: number) => outboxRow(db, id)!;
const dm = (content = 'hi') =>
	enqueue(db, 'dm_send', { user_id: '1', content, nonce: newNonce() }, NOW);

describe('the outbox', () => {
	test('queues an action for the sidecar', () => {
		const id = enqueue(db, 'advert_edit', { channel_id: '1', message_id: '2', content: 'x' }, NOW);
		expect(row(id)).toEqual({
			id,
			kind: 'advert_edit',
			payload: { channel_id: '1', message_id: '2', content: 'x' },
			status: 'queued',
			result: null,
			error: null,
			createdAt: NOW,
			updatedAt: NOW
		});
		expect(outboxRow(db, id + 1)).toBeUndefined();
	});

	test('makes nonces the sidecar accepts, never twice', () => {
		const nonces = Array.from({ length: 200 }, newNonce);
		expect(new Set(nonces).size).toBe(200);
		for (const nonce of nonces) expect(nonce).toMatch(/^[\w-]{1,25}$/);
	});

	test('changes or cancels only what the sidecar has not taken', () => {
		const queued = dm();
		const taken = dm();
		db.prepare("UPDATE sidecar_outbox SET status = 'sending' WHERE id = ?").run(taken);

		const payload = { user_id: '1', content: 'new', nonce: 'n' };
		expect(updateQueued(db, queued, payload, NOW + 1)).toBe(true);
		expect(updateQueued(db, taken, payload, NOW + 1)).toBe(false);
		expect(row(queued).payload).toEqual(payload);
		expect(cancelQueued(db, queued, NOW + 2)).toBe(true);
		expect(cancelQueued(db, queued, NOW + 3)).toBe(false);
		expect(cancelQueued(db, taken, NOW + 2)).toBe(false);
		expect(row(queued)).toMatchObject({ status: 'failed', error: 'cancelled', updatedAt: NOW + 2 });
		expect(row(taken).status).toBe('sending');
	});

	test('gives up on messages that waited too long to be worth sending', () => {
		const old = dm();
		const reaction = enqueue(db, 'react', { channel_id: '1', message_id: '2', emoji: 'x' }, NOW);
		const advert = enqueue(db, 'advert_delete', { channel_id: '1', message_id: '2' }, NOW);
		const recent = enqueue(db, 'dm_send', { user_id: '1', content: 'x', nonce: 'r' }, NOW + 60);
		expect(expireQueued(db, NOW + 3600)).toBe(0);
		expect(expireQueued(db, NOW + 3601)).toBe(2);
		expect([old, reaction, advert, recent].map((id) => [row(id).status, row(id).error])).toEqual([
			['failed', 'expired'],
			['failed', 'expired'],
			['queued', null],
			['queued', null]
		]);
	});
});

describe('wake calls from the sidecar', () => {
	test('are accepted on the loopback address only', async () => {
		const { address } = await listening();
		expect(address.address).toBe('127.0.0.1');
		expect(await wake(address.port)).toBe(204);
		const outside = Object.values(networkInterfaces())
			.flat()
			.find((entry) => entry?.family === 'IPv4' && !entry.internal)?.address;
		if (!outside) return;
		const reached = await new Promise<boolean>((resolve) => {
			const socket = connect({ host: outside, port: address.port, timeout: 1000 });
			socket.once('connect', () => resolve(true));
			socket.once('error', () => resolve(false));
			socket.once('timeout', () => resolve(false));
			closers.push(() => socket.destroy());
		});
		expect(reached).toBe(false);
	});

	test('reach the handlers of their topic', async () => {
		const { link, address } = await listening();
		const seen: string[] = [];
		for (const topic of ['dm', 'advert', 'outbox'] as const) {
			link.onWake(topic, () => void seen.push(topic));
		}
		const removed = vi.fn();
		link.onWake('advert', removed)();
		for (const topic of ['advert', 'outbox', 'dm']) {
			expect(await wake(address.port, { topic })).toBe(204);
		}
		expect(seen).toEqual(['advert', 'outbox', 'dm']);
		expect(removed).not.toHaveBeenCalled();
	});

	test.each([
		['no secret', { secret: null }, 401],
		['a wrong secret', { secret: 'b'.repeat(64) }, 401],
		['a longer secret', { secret: SECRET + 'a' }, 401],
		['another path', { path: '/search' }, 404],
		['another method', { method: 'GET' }, 404],
		['an unknown topic', { topic: 'shutdown' }, 400],
		['a body that is not JSON', { body: 'topic=dm' }, 400],
		['a body without a topic', { body: 'null' }, 400],
		['a huge body', { body: `{"topic":"dm","padding":"${'x'.repeat(5000)}"}` }, 413]
	])('are refused with %s', async (_name, request, status) => {
		const { link, address } = await listening();
		const handler = vi.fn();
		link.onWake('dm', handler);
		expect(await wake(address.port, request)).toBe(status);
		expect(handler).not.toHaveBeenCalled();
	});

	test('run a handler once more when they arrive while it is busy', async () => {
		const { link, address } = await listening();
		let release!: () => void;
		const handler = vi.fn(() => new Promise<void>((done) => (release = done)));
		link.onWake('dm', handler);
		for (let i = 0; i < 3; i++) await wake(address.port);
		expect(handler).toHaveBeenCalledTimes(1);
		release();
		await vi.waitFor(() => expect(handler).toHaveBeenCalledTimes(2));
		release();
		await new Promise((done) => setTimeout(done, 10));
		expect(handler).toHaveBeenCalledTimes(2);
	});

	test('survive a handler that fails', async () => {
		const warn = vi.fn();
		const { link, address } = await listening({ log: { ...silentLogger, error: warn } });
		const after = vi.fn();
		link.onWake('dm', () => Promise.reject(new Error('boom')));
		link.onWake('dm', after);
		expect(await wake(address.port)).toBe(204);
		expect(after).toHaveBeenCalled();
		await vi.waitFor(() => expect(warn).toHaveBeenCalled());
	});

	test('are not listened for without a secret', async () => {
		const link = make({ secret: undefined });
		expect(await link.start(0)).toBeNull();
	});

	test('end with the link', async () => {
		const { link, address } = await listening();
		await link.stop();
		await expect(wake(address.port)).rejects.toThrow();
	});

	test('are backed by a sweep every 30 seconds', async () => {
		vi.useFakeTimers();
		const link = make({ secret: undefined });
		const dmHandler = vi.fn();
		const outboxHandler = vi.fn();
		link.onWake('dm', dmHandler);
		link.onWake('outbox', outboxHandler);
		await link.start(0);
		await vi.advanceTimersByTimeAsync(29_999);
		expect(dmHandler).not.toHaveBeenCalled();
		await vi.advanceTimersByTimeAsync(1);
		expect(dmHandler).toHaveBeenCalledTimes(1);
		expect(outboxHandler).toHaveBeenCalledTimes(1);
		await vi.advanceTimersByTimeAsync(30_000);
		expect(dmHandler).toHaveBeenCalledTimes(2);
		await link.stop();
		await vi.advanceTimersByTimeAsync(90_000);
		expect(dmHandler).toHaveBeenCalledTimes(2);
	});

	test('still sweep when the port is taken', async () => {
		const { address } = await listening();
		const error = vi.fn();
		const second = make({ log: { ...silentLogger, error } });
		expect(await second.start(address.port)).toBeNull();
		expect(error).toHaveBeenCalled();
	});
});

describe('waking the sidecar', () => {
	async function sidecar(status = 204) {
		const requests: { url?: string; method?: string; headers: IncomingHttpHeaders; body: string }[] =
			[];
		const server = createServer((request, response) => {
			let body = '';
			request.on('data', (chunk) => (body += chunk));
			request.on('end', () => {
				requests.push({
					url: request.url,
					method: request.method,
					headers: request.headers,
					body
				});
				response.writeHead(status).end();
			});
		});
		await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
		closers.push(() => new Promise((done) => server.close(done)));
		return { port: (server.address() as { port: number }).port, requests };
	}

	test('posts the outbox topic with the secret and nothing a browser would send', async () => {
		const { port, requests } = await sidecar();
		expect(await make({ sidecarPort: port }).wakeSidecar()).toBe(true);
		expect(requests).toHaveLength(1);
		expect(requests[0]).toMatchObject({
			url: '/wake',
			method: 'POST',
			body: '{"topic":"outbox"}',
			headers: { authorization: `Bearer ${SECRET}`, 'content-type': 'application/json' }
		});
		expect(requests[0].headers.origin).toBeUndefined();
		expect(requests[0].headers.host).toBe(`127.0.0.1:${port}`);
	});

	test('only reports a sidecar that refuses or is not there', async () => {
		const { port } = await sidecar(401);
		const warn = vi.fn();
		const log = { ...silentLogger, warn };
		expect(await make({ sidecarPort: port, log }).wakeSidecar()).toBe(false);
		expect(await make({ sidecarPort: 1, log }).wakeSidecar()).toBe(false);
		expect(warn).toHaveBeenCalled();
		expect(JSON.stringify(warn.mock.calls)).not.toContain(SECRET);
	});

	test('does nothing without a secret', async () => {
		const { port, requests } = await sidecar();
		expect(await make({ secret: undefined, sidecarPort: port }).wakeSidecar()).toBe(false);
		expect(requests).toEqual([]);
	});
});

describe('waiting for a result', () => {
	const finish = (id: number) =>
		db
			.prepare(
				`UPDATE sidecar_outbox SET status = 'done', result = '{"message_id":"9"}' WHERE id = ?`
			)
			.run(id);

	test('returns the row once the sidecar says it is finished', async () => {
		const { link, address } = await listening({ pollMs: 60_000 });
		const id = dm();
		const waiting = link.awaitResult(id, 60_000);
		finish(id);
		await wake(address.port, { topic: 'outbox' });
		await expect(waiting).resolves.toMatchObject({ status: 'done', result: { message_id: '9' } });
	});

	test('also notices without a wake', async () => {
		const link = make({ pollMs: 5 });
		const id = dm();
		const waiting = link.awaitResult(id, 60_000);
		finish(id);
		await expect(waiting).resolves.toMatchObject({ status: 'done' });
		await expect(link.awaitResult(id, 60_000)).resolves.toMatchObject({ status: 'done' });
	});

	test('returns the unfinished row when time runs out or the link stops', async () => {
		const link = make({ pollMs: 5 });
		const id = dm();
		await expect(link.awaitResult(id, 20)).resolves.toMatchObject({ status: 'queued' });
		const waiting = link.awaitResult(id, 60_000);
		await link.stop();
		await expect(waiting).resolves.toMatchObject({ status: 'queued' });
	});

	test('refuses a row that does not exist', async () => {
		await expect(make().awaitResult(5, 20)).rejects.toThrow(/outbox/i);
	});
});
