/** Node's HTTP server in front of the request handler. */
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';

const MAX_BODY_BYTES = 512 * 1024;

async function readBody(request: IncomingMessage): Promise<Buffer | null> {
	if (Number(request.headers['content-length'] ?? 0) > MAX_BODY_BYTES) return null;
	const chunks: Buffer[] = [];
	let size = 0;
	for await (const chunk of request as AsyncIterable<Buffer>) {
		size += chunk.length;
		if (size > MAX_BODY_BYTES) return null;
		chunks.push(chunk);
	}
	return Buffer.concat(chunks);
}

export function createApiServer(handle: (request: Request) => Promise<Response>, origin: string) {
	async function serve(incoming: IncomingMessage, outgoing: ServerResponse) {
		const path = incoming.url ?? '';
		if (!path.startsWith('/')) {
			outgoing.writeHead(400).end();
			return;
		}
		const method = incoming.method ?? 'GET';
		const body = method === 'GET' || method === 'HEAD' ? undefined : await readBody(incoming);
		if (body === null) {
			outgoing.writeHead(413, { 'content-type': 'application/json', connection: 'close' });
			outgoing.end(JSON.stringify({ error: 'That is too much to send at once.' }));
			incoming.resume();
			return;
		}
		const headers = new Headers();
		for (const [name, value] of Object.entries(incoming.headers)) {
			for (const item of [value ?? []].flat()) headers.append(name, item);
		}
		// The configured origin, never the Host header, says where this request was sent.
		const request = new Request(origin + path, {
			method,
			headers,
			body: body?.length ? new Uint8Array(body) : undefined
		});
		const response = await handle(request);
		const sent: Record<string, string | string[]> = Object.fromEntries(response.headers);
		const cookies = response.headers.getSetCookie();
		if (cookies.length) sent['set-cookie'] = cookies;
		outgoing.writeHead(response.status, sent);
		outgoing.end(method === 'HEAD' ? undefined : Buffer.from(await response.arrayBuffer()));
	}

	return createServer((incoming, outgoing) => {
		// A request the handler never saw, such as one the client abandoned.
		void serve(incoming, outgoing).catch(() => {
			if (!outgoing.headersSent) outgoing.writeHead(400);
			outgoing.end();
		});
	});
}
