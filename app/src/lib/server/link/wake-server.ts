/**
 * `POST /wake` from the sidecar: "look at the database now". Loopback only, with the secret the
 * supervisor gave both processes. The body names a topic and carries nothing else.
 */
import { createServer, type IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { sameValue } from '../web/security.ts';

export const WAKE_TOPICS = ['dm', 'advert', 'outbox', 'scrim'] as const;
export type WakeTopic = (typeof WAKE_TOPICS)[number];

const BODY_LIMIT = 1024;

export interface WakeServer {
	address: AddressInfo;
	close(): Promise<void>;
}

/** The body, or null once it is longer than any wake call. */
async function readBody(request: IncomingMessage): Promise<string | null> {
	const chunks: Buffer[] = [];
	let length = 0;
	for await (const chunk of request as AsyncIterable<Buffer>) {
		length += chunk.length;
		// Keep reading, so the caller gets the answer rather than a reset.
		if (length <= BODY_LIMIT) chunks.push(chunk);
	}
	return length > BODY_LIMIT ? null : Buffer.concat(chunks).toString('utf8');
}

function topicOf(body: string): WakeTopic | undefined {
	try {
		const data = JSON.parse(body) as { topic?: unknown } | null;
		return WAKE_TOPICS.find((topic) => topic === data?.topic);
	} catch {
		return undefined;
	}
}

export function startWakeServer(options: {
	port: number;
	secret: string;
	onWake(topic: WakeTopic): void;
}): Promise<WakeServer> {
	const expected = `Bearer ${options.secret}`;

	async function status(request: IncomingMessage): Promise<number> {
		if (request.method !== 'POST' || request.url !== '/wake') return 404;
		if (!sameValue(request.headers.authorization ?? '', expected)) return 401;
		const body = await readBody(request);
		if (body === null) return 413;
		const topic = topicOf(body);
		if (!topic) return 400;
		options.onWake(topic);
		return 204;
	}

	const server = createServer((request, response) => {
		status(request).then(
			(code) => {
				request.resume();
				response.writeHead(code, { connection: 'close' }).end();
			},
			() => response.destroy()
		);
	});
	server.requestTimeout = 5_000;
	server.headersTimeout = 5_000;

	return new Promise((resolve, reject) => {
		server.once('error', reject);
		server.listen(options.port, '127.0.0.1', () => {
			server.off('error', reject);
			server.on('error', () => {});
			server.unref();
			resolve({
				address: server.address() as AddressInfo,
				close: () =>
					new Promise<void>((done) => {
						server.close(() => done());
						server.closeAllConnections();
					})
			});
		});
	});
}
