import { createServer, type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { createPickSigner } from '../src/lib/server/rivals/picks.ts';
import { createRivalsSearch } from '../src/lib/server/rivals/search.ts';
import { silentLogger } from './helpers.ts';

const ME = '100000000000000001';

interface Seen {
	method?: string;
	path?: string;
	headers: IncomingHttpHeaders;
	body: string;
}
type Reply = { status: number; body: string; delayMs?: number };

/** A stand-in for the Python sidecar on a real loopback socket. */
let server: Server;
let port: number;
let seen: Seen[] = [];
let reply: (request: Seen) => Reply;
const players = (...rows: [string, string][]) => ({
	status: 200,
	body: JSON.stringify({ players: rows.map(([uid, name]) => ({ uid, name })) })
});

beforeAll(async () => {
	server = createServer((request, response) => {
		let body = '';
		request.on('data', (chunk) => (body += chunk));
		request.on('end', () => {
			const record = { method: request.method, path: request.url, headers: request.headers, body };
			seen.push(record);
			const answer = reply(record);
			setTimeout(() => {
				response.writeHead(answer.status, { 'content-type': 'application/json' });
				response.end(answer.body);
			}, answer.delayMs ?? 0);
		});
	});
	await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
	port = (server.address() as AddressInfo).port;
});
afterAll(() => new Promise((done) => server.close(done)));
beforeEach(() => {
	seen = [];
	reply = () => players(['1234567', 'Example']);
});

const searcher = (options: Partial<Parameters<typeof createRivalsSearch>[0]> = {}) =>
	createRivalsSearch({ port, log: silentLogger, ...options });
const found = { ok: true, players: [{ uid: '1234567', name: 'Example' }] };

describe('account search', () => {
	test('asks the sidecar the way it expects', async () => {
		expect(await searcher()(ME, '  Example  ')).toEqual(found);
		expect(seen).toHaveLength(1);
		expect(seen[0]).toMatchObject({ method: 'POST', path: '/search' });
		expect(seen[0].headers.host).toBe(`127.0.0.1:${port}`);
		expect(seen[0].headers.origin).toBeUndefined();
		expect(seen[0].headers['content-type']).toBe('application/json');
		expect(JSON.parse(seen[0].body)).toEqual({ username: 'Example' });
	});

	test('does not send names the sidecar would refuse', async () => {
		const search = searcher();
		for (const bad of ['', '   ', 'x'.repeat(65), 'a\nb', 'a b', 'a​b']) {
			expect(await search(ME, bad), JSON.stringify(bad)).toEqual({ ok: false, reason: 'invalid' });
		}
		expect(seen).toHaveLength(0);
		expect((await search(ME, 'two words 名前 😀')).ok).toBe(true);
	});

	test('remembers a result for five minutes, but never an empty one', async () => {
		let now = 0;
		const search = searcher({ now: () => now });
		await search(ME, 'Example');
		expect(await search('100000000000000002', 'Example')).toEqual(found);
		expect(seen).toHaveLength(1);
		now = 5 * 60_000 + 1;
		await search(ME, 'Example');
		expect(seen).toHaveLength(2);

		reply = () => players();
		expect(await search(ME, 'Nobody')).toEqual({ ok: true, players: [] });
		await search(ME, 'Nobody');
		expect(seen).toHaveLength(4);
	});

	test('tells a busy sidecar from a broken one, and recovers', async () => {
		const search = searcher();
		const failures: [Reply, string][] = [
			[{ status: 503, body: '{"error":"search_busy"}' }, 'busy'],
			[{ status: 503, body: '{"error":"search_unavailable"}' }, 'unavailable'],
			[{ status: 500, body: 'oops' }, 'unavailable'],
			[{ status: 200, body: 'not json' }, 'unavailable'],
			[{ status: 200, body: '{"players":"none"}' }, 'unavailable'],
			[{ status: 200, body: '{"players":[{"uid":"abc","name":"X"}]}' }, 'unavailable']
		];
		for (const [answer, reason] of failures) {
			reply = () => answer;
			expect(await search(ME, 'Example'), answer.body).toEqual({ ok: false, reason });
		}
		reply = () => players(['1234567', 'Example']);
		expect(await search(ME, 'Example')).toEqual(found);
	});

	test('reports an unreachable or hanging sidecar as unavailable', async () => {
		const warn = vi.fn();
		const closed = createRivalsSearch({ port: 1, log: { ...silentLogger, warn } });
		expect(await closed(ME, 'Example')).toEqual({ ok: false, reason: 'unavailable' });
		expect(warn).toHaveBeenCalled();
		reply = () => ({ ...players(), delayMs: 300 });
		expect(await searcher({ timeoutMs: 50 })(ME, 'Slow')).toEqual({
			ok: false,
			reason: 'unavailable'
		});
	});

	test('sends one search at a time and limits the queue', async () => {
		let open = 0;
		let most = 0;
		const fetchFn: typeof fetch = async () => {
			most = Math.max(most, ++open);
			await new Promise((done) => setTimeout(done, 5));
			open--;
			return Response.json({ players: [] });
		};
		const search = searcher({ fetchFn });
		const results = await Promise.all(
			Array.from({ length: 8 }, (_, i) => search(`10000000000000000${i}`, `name${i}`))
		);
		expect(most).toBe(1);
		// One running and five waiting.
		expect(results.filter((r) => r.ok)).toHaveLength(6);
		expect(results.filter((r) => !r.ok && r.reason === 'busy')).toHaveLength(2);
		expect((await search(ME, 'later')).ok).toBe(true);
	});

	test('allows each member one search at a time', async () => {
		reply = () => ({ ...players(['1', 'A']), delayMs: 20 });
		const search = searcher();
		const [first, second] = await Promise.all([search(ME, 'one'), search(ME, 'two')]);
		expect(first.ok).toBe(true);
		expect(second).toEqual({ ok: false, reason: 'busy' });
		expect((await search(ME, 'two')).ok).toBe(true);
	});
});

describe('picked accounts', () => {
	const account = { uid: '1234567', name: 'Näme "quoted"' };

	test('can be read back only by the member who searched', () => {
		const picks = createPickSigner();
		const token = picks.sign(ME, account);
		expect(picks.read(ME, token)).toEqual(account);
		expect(picks.read('100000000000000002', token)).toBeNull();
		expect(createPickSigner().read(ME, token)).toBeNull();
	});

	test('cannot be edited or invented', () => {
		const picks = createPickSigner();
		const [, signature] = picks.sign(ME, account).split('.');
		const forged = Buffer.from(JSON.stringify(['999', 'Someone'])).toString('base64url');
		for (const token of [`${forged}.${signature}`, forged, '', '.', 'a.b.c', `${forged}.`]) {
			expect(picks.read(ME, token), token).toBeNull();
		}
	});
});
