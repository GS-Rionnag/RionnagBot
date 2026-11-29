/**
 * The default way of reaching Codex: one `codex app-server` kept running and spoken to in
 * JSON-RPC over its stdin and stdout, so a classification pays no start-up. Each one is a new
 * throwaway thread, so nothing carries from one person to the next. A process that fails in any
 * way is replaced, after a pause that doubles while it keeps failing.
 */
import { spawn as spawnProcess } from 'node:child_process';
import { mkdtempSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import type { Readable, Writable } from 'node:stream';
import type { Logger } from '../../log.ts';
import {
	abortable,
	codexCommand,
	codexEnv,
	CodexError,
	lockdownArgs,
	type CodexBackend,
	type CodexRequest
} from './codex-cli.ts';

export interface AppServerProcess {
	stdin: Writable;
	stdout: Readable;
	/** The empty folder it works in. */
	cwd: string;
	/** Settles once the process is gone, however it ended. */
	exited: Promise<void>;
	/** Ends this process, which this program started. */
	kill(): void;
}

const CLOSE_GRACE_MS = 2000;
const MAX_PAUSE_MS = 60_000;

export function spawnAppServer(executable: string): () => AppServerProcess {
	return () => {
		const env = codexEnv();
		const [program, ...leading] = codexCommand(executable, env);
		const cwd = mkdtempSync(join(tmpdir(), 'rionnag-dm-'));
		const child = spawnProcess(program, [...leading, 'app-server', ...lockdownArgs()], {
			cwd,
			env,
			stdio: ['pipe', 'pipe', 'ignore'],
			windowsHide: true
		});
		// Without a listener a failed start would crash the app; `close` follows it.
		child.on('error', () => {});
		const exited = new Promise<void>((done) => child.once('close', () => done()))
			.then(() => rm(cwd, { recursive: true, force: true, maxRetries: 3 }))
			.catch(() => {});
		return {
			stdin: child.stdin,
			stdout: child.stdout,
			cwd,
			exited,
			kill: () => void child.kill()
		};
	};
}

/** The parts of the server's messages that are read. */
interface Params {
	threadId?: string;
	name?: string;
	status?: string;
	item?: { type?: string; text?: unknown };
	turn?: { status?: string };
}

interface Result {
	account?: { type?: string } | null;
	config?: { mcp_servers?: Record<string, unknown> | null };
	thread?: { id?: string };
}

interface Message {
	id?: number | string;
	method?: string;
	params?: Params;
	result?: Result;
	error?: { code?: number };
}

/** A null method says the process is gone. */
type Listener = (method: string | null, params: Params) => void;

const stopped = () => new CodexError('Codex app-server stopped');

function connect(child: AppServerProcess) {
	let lastId = 0;
	let gone = false;
	const waiting = new Map<number | string, (reply: Message | null) => void>();
	const listeners = new Set<Listener>();
	let end!: () => void;
	const ended = new Promise<void>((done) => (end = done));

	const stop = () => {
		if (gone) return;
		gone = true;
		for (const settle of [...waiting.values()]) settle(null);
		for (const listener of [...listeners]) listener(null, {});
		end();
	};
	const send = (message: object) => {
		if (!gone) child.stdin.write(JSON.stringify(message) + '\n');
	};

	child.stdin.on('error', stop);
	void child.exited.then(stop);
	createInterface({ input: child.stdout }).on('line', (line) => {
		let message: Message;
		try {
			message = JSON.parse(line) ?? {};
		} catch {
			return;
		}
		const { id, method } = message;
		if (method === undefined) {
			if (id !== undefined) waiting.get(id)?.(message);
		} else if (id !== undefined) {
			// Whatever it asks of the app, such as approving a command, is refused.
			send({ id, error: { code: -32601, message: 'Not supported' } });
		} else {
			for (const listener of [...listeners]) listener(method, message.params ?? {});
		}
	});

	return {
		ended,
		notify: (method: string) => send({ method }),
		subscribe(listener: Listener): () => void {
			listeners.add(listener);
			return () => void listeners.delete(listener);
		},
		request(method: string, params: object, signal?: AbortSignal): Promise<Result> {
			const reply = new Promise<Result>((resolve, reject) => {
				if (gone) return reject(stopped());
				const id = ++lastId;
				waiting.set(id, (message) => {
					waiting.delete(id);
					if (!message) return reject(stopped());
					// Its error text may quote the request, so only the code is kept.
					if (message.error) {
						return reject(
							new CodexError(`Codex app-server refused ${method} (${message.error.code})`)
						);
					}
					resolve(message.result ?? {});
				});
				send({ id, method, params });
			});
			return signal ? abortable(reply, signal) : reply;
		}
	};
}

type Connection = ReturnType<typeof connect>;

async function handshake(rpc: Connection): Promise<void> {
	await rpc.request('initialize', {
		clientInfo: {
			name: 'rionnag_dm_classifier',
			title: 'Rionnag DM classifier',
			version: '1.0.0'
		},
		// Needed to start a thread with no environment and no tools of its own.
		capabilities: { experimentalApi: true }
	});
	rpc.notify('initialized');
	const { account } = await rpc.request('account/read', { refreshToken: false });
	if (account?.type !== 'chatgpt') {
		throw new CodexError('Codex is not signed in with a ChatGPT account; run `codex login`');
	}
}

interface Session {
	child: AppServerProcess;
	rpc: Connection;
	ready: Promise<void>;
	running: number;
	/** It takes no new work, and is ended once what it is doing is done. */
	retired: boolean;
	ending?: Promise<void>;
}

/** Whether the promise settled within the time. */
function within(promise: Promise<void>, ms: number): Promise<boolean> {
	return new Promise((resolve) => {
		const timer = setTimeout(() => resolve(false), ms);
		void promise.then(() => {
			clearTimeout(timer);
			resolve(true);
		});
	});
}

export function createAppServerBackend(options: {
	spawn: () => AppServerProcess;
	model: string;
	effort: string;
	log: Logger;
	/** Milliseconds. */
	now?: () => number;
	closeGraceMs?: number;
}): CodexBackend {
	const { spawn, model, effort, log, now = Date.now, closeGraceMs = CLOSE_GRACE_MS } = options;
	const sessions = new Set<Session>();
	let current: Session | null = null;
	let failures = 0;
	let startAfter = 0;
	let closed = false;

	const pause = () => {
		startAfter = now() + Math.min(1000 * 2 ** failures++, MAX_PAUSE_MS);
	};

	/** Closing its input asks the process to leave; one that stays is killed. */
	function end(session: Session): Promise<void> {
		session.ending ??= (async () => {
			session.child.stdin.end();
			if (!(await within(session.child.exited, closeGraceMs))) {
				session.child.kill();
				await within(session.child.exited, closeGraceMs);
			}
			sessions.delete(session);
		})();
		return session.ending;
	}

	function retire(session: Session): void {
		if (session.retired) return;
		session.retired = true;
		if (current === session) current = null;
		pause();
		if (!session.running) void end(session);
	}

	function start(): Session {
		if (now() < startAfter) {
			throw new CodexError('Codex app-server failed and is started again shortly');
		}
		let child: AppServerProcess;
		try {
			child = spawn();
		} catch (error) {
			pause();
			throw error;
		}
		const rpc = connect(child);
		const session = { child, rpc, ready: handshake(rpc), running: 0, retired: false };
		// Awaited by whoever asks; this covers one that gave up first.
		session.ready.catch(() => {});
		void rpc.ended.then(() => retire(session));
		rpc.subscribe((method, { status, name }) => {
			if (method !== 'mcpServer/startupStatus/updated') return;
			if (status !== 'starting' && status !== 'ready') return;
			log.warn(`Codex started the MCP server "${name}" despite the settings, so it was stopped`);
			child.kill();
		});
		sessions.add(session);
		return (current = session);
	}

	async function turn(
		{ rpc, child }: Session,
		request: CodexRequest,
		signal: AbortSignal
	): Promise<string> {
		// Read every time: the owner's configuration may change while this runs.
		const { config } = await rpc.request('config/read', { cwd: child.cwd }, signal);
		const servers = Object.keys(config?.mcp_servers ?? {});
		const off = Object.fromEntries(servers.map((name) => [name, { enabled: false }]));
		const { thread } = await rpc.request(
			'thread/start',
			{
				model,
				cwd: child.cwd,
				ephemeral: true,
				sandbox: 'read-only',
				approvalPolicy: 'never',
				environments: [],
				dynamicTools: [],
				selectedCapabilityRoots: [],
				baseInstructions: request.instructions,
				...(servers.length ? { config: { mcp_servers: off } } : {})
			},
			signal
		);
		const threadId = thread?.id;
		let unsubscribe = () => {};
		const completed = new Promise<string>((resolve, reject) => {
			let answer: string | null = null;
			unsubscribe = rpc.subscribe((method, params) => {
				if (method === null) return reject(stopped());
				if (params.threadId !== threadId) return;
				if (method === 'item/completed' && params.item?.type === 'agentMessage') {
					answer = String(params.item.text);
				}
				if (method !== 'turn/completed') return;
				if (params.turn?.status === 'completed' && answer !== null) resolve(answer);
				else reject(new CodexError(`The Codex turn failed (${params.turn?.status})`));
			});
		});
		completed.catch(() => {});
		try {
			await rpc.request(
				'turn/start',
				{
					threadId,
					input: [{ type: 'text', text: request.input }],
					effort,
					outputSchema: request.schema
				},
				signal
			);
			return await abortable(completed, signal);
		} finally {
			unsubscribe();
			rpc.request('thread/unsubscribe', { threadId }).catch(() => {});
		}
	}

	return {
		async ask(request, signal) {
			if (closed) throw new CodexError('The Codex backend is closed');
			const session = current ?? start();
			session.running++;
			try {
				await abortable(session.ready, signal);
				const answer = await turn(session, request, signal);
				failures = 0;
				return answer;
			} catch (error) {
				retire(session);
				throw error;
			} finally {
				session.running--;
				if (session.retired && !session.running) void end(session);
			}
		},

		async close() {
			closed = true;
			current = null;
			await Promise.all([...sessions].map(end));
		}
	};
}
