/**
 * The control channel is a local named pipe. Holding it also makes the supervisor
 * single-instance, with nothing stale left behind if it dies.
 */
import { createConnection, createServer, type Server } from 'node:net';
import { pipePath } from '../src/lib/server/instance.ts';

export const ACTIONS = ['status', 'restart', 'stop'] as const;
export type Action = (typeof ACTIONS)[number];

/** Resolves to null when another process already serves this name. */
export function serveControl(
	name: string,
	handle: (action: Action) => Promise<unknown>,
	afterReply: (action: Action) => void = () => {}
): Promise<Server | null> {
	return new Promise((resolve, reject) => {
		const server = createServer((socket) => {
			let text = '';
			socket.on('error', () => {});
			socket.setEncoding('utf8').on('data', async (chunk) => {
				text += chunk;
				if (!text.includes('\n')) return;
				const action = text.trim() as Action;
				text = '';
				if (!ACTIONS.includes(action)) return void socket.destroy();
				try {
					const reply = await handle(action);
					socket.end(`${JSON.stringify(reply)}\n`, () => afterReply(action));
				} catch {
					socket.destroy();
				}
			});
		});
		server.once('error', (error: NodeJS.ErrnoException) =>
			error.code === 'EADDRINUSE' ? resolve(null) : reject(error)
		);
		server.listen(pipePath(name), () => resolve(server));
	});
}

/** Resolves to null when no supervisor is listening. */
export function sendControl(name: string, action: Action, timeoutMs: number): Promise<unknown> {
	return new Promise((resolve, reject) => {
		let reply = '';
		const socket = createConnection(pipePath(name));
		const timer = setTimeout(() => {
			socket.destroy();
			reject(new Error('The supervisor did not answer in time.'));
		}, timeoutMs);
		const finish = (settle: () => void) => {
			clearTimeout(timer);
			socket.destroy();
			settle();
		};
		socket.on('error', (error: NodeJS.ErrnoException) => {
			const absent = error.code === 'ENOENT' || error.code === 'ECONNREFUSED';
			finish(() => (absent ? resolve(null) : reject(error)));
		});
		socket.on('connect', () => socket.write(`${action}\n`));
		socket.setEncoding('utf8').on('data', (chunk) => {
			reply += chunk;
		});
		socket.on('end', () =>
			finish(() => {
				try {
					resolve(JSON.parse(reply));
				} catch {
					reject(new Error('The supervisor sent an unreadable answer.'));
				}
			})
		);
	});
}
