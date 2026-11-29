/**
 * The long-lived `codex app-server` backend, against a stand-in that speaks its JSON-RPC
 * over streams. No Codex process runs, apart from a script standing in for one.
 */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, test, vi } from 'vitest';
import {
	createAppServerBackend,
	spawnAppServer,
	type AppServerProcess
} from '../src/lib/server/features/conversations/codex-app-server.ts';
import type { CodexBackend } from '../src/lib/server/features/conversations/codex-cli.ts';
import { silentLogger } from './helpers.ts';

interface Message {
	id?: number | string;
	method?: string;
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	params?: any;
	result?: unknown;
	error?: unknown;
}

const ANSWER = '{"kind":"item","item":2}';

interface FakeOptions {
	account?: object | null;
	mcp?: string[];
	/** What happens after a turn starts. By default it answers at once. */
	onTurn?: (peer: Peer, threadId: string, text: string) => void;
	/** Whether it stays running when its input ends. */
	stubborn?: boolean;
}

function fakePeer(options: FakeOptions) {
	const stdin = new PassThrough();
	const stdout = new PassThrough();
	let exit!: () => void;
	const exited = new Promise<void>((done) => (exit = done));
	const received: Message[] = [];
	let threads = 0;
	const state = { gone: false };
	const send = (message: object) => {
		if (!state.gone) stdout.write(JSON.stringify(message) + '\n');
	};
	const die = () => {
		state.gone = true;
		stdout.end();
		exit();
	};
	const peer = {
		state,
		received,
		send,
		die,
		kill: vi.fn(die),
		calls: (method: string) => received.filter((m) => m.method === method),
		complete(threadId: string, text: string | null = ANSWER, status = 'completed') {
			if (text !== null) {
				const item = { type: 'agentMessage', id: 'message', text };
				send({ method: 'item/completed', params: { threadId, item } });
			}
			send({ method: 'turn/completed', params: { threadId, turn: { status } } });
		},
		process: undefined as unknown as AppServerProcess
	};
	peer.process = { stdin, stdout, cwd: 'C:/fixture', exited, kill: peer.kill };
	createInterface({ input: stdin }).on('line', (line) => {
		const message = JSON.parse(line) as Message;
		received.push(message);
		if (message.id === undefined || !message.method) return;
		const reply = (result: object) => send({ id: message.id, result });
		switch (message.method) {
			case 'account/read':
				return reply({
					account:
						options.account === undefined
							? { type: 'chatgpt', email: null, planType: 'plus' }
							: options.account,
					requiresOpenaiAuth: true
				});
			case 'config/read':
				return reply({
					config: {
						mcp_servers: Object.fromEntries(
							(options.mcp ?? []).map((name) => [name, { command: 'x' }])
						)
					}
				});
			case 'thread/start':
				return reply({ thread: { id: `thread-${++threads}` } });
			case 'turn/start': {
				reply({ turn: { id: 'turn', status: 'inProgress' } });
				const { threadId, input } = message.params;
				const onTurn = options.onTurn ?? ((p: Peer, id: string) => p.complete(id));
				return void setImmediate(() => onTurn(peer, threadId, input[0].text));
			}
			default:
				return reply({});
		}
	});
	stdin.on('finish', () => {
		if (!options.stubborn) die();
	});
	return peer;
}
type Peer = ReturnType<typeof fakePeer>;

const open: CodexBackend[] = [];
afterEach(async () => {
	await Promise.all(open.splice(0).map((backend) => backend.close()));
});

/** A backend whose processes behave as `behaviour` says, the last entry repeating. */
function setup(...behaviour: FakeOptions[]) {
	const peers: Peer[] = [];
	const clock = { now: 1_000_000 };
	const spawn = vi.fn(() => {
		const peer = fakePeer(behaviour[Math.min(peers.length, behaviour.length - 1)] ?? {});
		peers.push(peer);
		return peer.process;
	});
	const warn = vi.fn();
	const backend = createAppServerBackend({
		spawn,
		model: 'test-model',
		effort: 'low',
		log: { ...silentLogger, warn },
		now: () => clock.now,
		closeGraceMs: 20
	});
	open.push(backend);
	return { backend, peers, spawn, clock, warn };
}

const ask = (backend: CodexBackend, input = 'the input', timeoutMs = 2000) =>
	backend.ask(
		{ instructions: 'the instructions', input, schema: { type: 'object' } },
		AbortSignal.timeout(timeoutMs)
	);

const until = (check: () => boolean) => vi.waitFor(() => expect(check()).toBe(true));

describe('a classification', () => {
	test('shakes hands, then runs a bare, read-only, throwaway thread', async () => {
		const { backend, peers } = setup();
		expect(await ask(backend)).toBe(ANSWER);
		const [peer] = peers;
		expect(peer.received.map((m) => m.method).slice(0, 6)).toEqual([
			'initialize',
			'initialized',
			'account/read',
			'config/read',
			'thread/start',
			'turn/start'
		]);
		expect(peer.calls('initialize')[0].params.capabilities).toMatchObject({
			experimentalApi: true
		});
		expect(peer.calls('account/read')[0].params).toEqual({ refreshToken: false });
		expect(peer.calls('thread/start')[0].params).toEqual({
			model: 'test-model',
			cwd: 'C:/fixture',
			ephemeral: true,
			sandbox: 'read-only',
			approvalPolicy: 'never',
			environments: [],
			dynamicTools: [],
			selectedCapabilityRoots: [],
			baseInstructions: 'the instructions'
		});
		expect(peer.calls('turn/start')[0].params).toEqual({
			threadId: 'thread-1',
			input: [{ type: 'text', text: 'the input' }],
			effort: 'low',
			outputSchema: { type: 'object' }
		});
		await until(() => peer.calls('thread/unsubscribe').length === 1);
	});

	test('reuses the warm process with a new thread each time', async () => {
		const { backend, peers, spawn } = setup();
		await ask(backend, 'first person');
		await ask(backend, 'second person');
		expect(spawn).toHaveBeenCalledTimes(1);
		const turns = peers[0].calls('turn/start').map((m) => m.params);
		expect(turns.map((t) => t.threadId)).toEqual(['thread-1', 'thread-2']);
		expect(turns[1].input).toEqual([{ type: 'text', text: 'second person' }]);
		expect(peers[0].calls('initialize')).toHaveLength(1);
	});

	test('gives each of two running turns its own answer', async () => {
		const waiting: [string, string][] = [];
		const { backend, peers } = setup({
			onTurn: (_peer, threadId, text) => void waiting.push([threadId, text])
		});
		const one = ask(backend, 'one');
		const two = ask(backend, 'two');
		await until(() => waiting.length === 2);
		for (const [threadId, text] of [...waiting].reverse()) peers[0].complete(threadId, text);
		expect(await Promise.all([one, two])).toEqual(['one', 'two']);
	});

	test('turns off every MCP server in the owner’s configuration', async () => {
		const { backend, peers } = setup({ mcp: ['blender', 'windows-mcp'] });
		await ask(backend);
		expect(peers[0].calls('thread/start')[0].params.config).toEqual({
			mcp_servers: { blender: { enabled: false }, 'windows-mcp': { enabled: false } }
		});
	});

	test('stops the process if an MCP server starts anyway', async () => {
		const { backend, peers, warn } = setup({
			onTurn: (peer) =>
				peer.send({
					method: 'mcpServer/startupStatus/updated',
					params: { name: 'surprise', status: 'starting' }
				})
		});
		await expect(ask(backend)).rejects.toThrow();
		expect(peers[0].kill).toHaveBeenCalled();
		expect(String(warn.mock.calls[0]?.[0])).toContain('surprise');
	});

	test.each([
		['an API key', { type: 'apiKey' }],
		['nobody', null]
	])('is refused when Codex is signed in as %s', async (_, account) => {
		const { backend, peers } = setup({ account });
		await expect(ask(backend)).rejects.toThrow(/ChatGPT/);
		expect(peers[0].calls('thread/start')).toEqual([]);
	});

	test('refuses anything the server asks of the app', async () => {
		const { backend, peers } = setup({
			onTurn: (peer, threadId) => {
				peer.send({
					id: 'approval-1',
					method: 'item/commandExecution/requestApproval',
					params: { threadId }
				});
				setImmediate(() => peer.complete(threadId));
			}
		});
		expect(await ask(backend)).toBe(ANSWER);
		const reply = peers[0].received.find((m) => m.id === 'approval-1');
		expect(reply).toMatchObject({ error: { code: -32601 } });
		expect(reply).not.toHaveProperty('result');
	});
});

describe('failures', () => {
	test.each([
		['a failed turn', (peer: Peer, id: string) => peer.complete(id, null, 'failed')],
		['a turn with no answer', (peer: Peer, id: string) => peer.complete(id, null)],
		['the process dying', (peer: Peer) => peer.die()]
	])('%s rejects, and a new process starts after a pause', async (_, onTurn) => {
		const { backend, peers, spawn, clock } = setup({ onTurn }, {});
		await expect(ask(backend)).rejects.toThrow();
		await expect(ask(backend)).rejects.toThrow(/again/);
		expect(spawn).toHaveBeenCalledTimes(1);
		clock.now += 1000;
		expect(await ask(backend)).toBe(ANSWER);
		expect(spawn).toHaveBeenCalledTimes(2);
		expect(peers[0].state.gone).toBe(true);
	});

	test('the pause doubles while it keeps failing, up to a minute, and resets', async () => {
		const failing = { onTurn: (peer: Peer, id: string) => peer.complete(id, null, 'failed') };
		const { backend, peers, spawn, clock } = setup(...Array(9).fill(failing), {});
		for (const wait of [1, 2, 4, 8, 16, 32, 60, 60, 60]) {
			await expect(ask(backend)).rejects.toThrow(/failed/);
			clock.now += wait * 1000 - 1;
			await expect(ask(backend)).rejects.toThrow(/again/);
			clock.now += 1;
		}
		expect(spawn).toHaveBeenCalledTimes(9);
		expect(await ask(backend)).toBe(ANSWER);
		peers[9].die();
		await new Promise((done) => setImmediate(done));
		clock.now += 1000;
		expect(await ask(backend)).toBe(ANSWER);
	});

	test('an idle process that dies is replaced', async () => {
		const { backend, peers, spawn, clock } = setup();
		await ask(backend);
		peers[0].die();
		await new Promise((done) => setImmediate(done));
		clock.now += 1000;
		expect(await ask(backend)).toBe(ANSWER);
		expect(spawn).toHaveBeenCalledTimes(2);
	});

	test('a program that cannot start rejects and is tried again later', async () => {
		const { backend, spawn, clock } = setup();
		spawn.mockImplementationOnce(() => {
			throw new Error('not found');
		});
		await expect(ask(backend)).rejects.toThrow('not found');
		await expect(ask(backend)).rejects.toThrow(/again/);
		clock.now += 1000;
		expect(await ask(backend)).toBe(ANSWER);
	});

	test('a turn that takes too long is given up and the process replaced', async () => {
		const { backend, peers } = setup({ onTurn: () => {} });
		await expect(ask(backend, 'slow', 50)).rejects.toThrow(/time/);
		await until(() => peers[0].state.gone);
	});

	test('one failure lets the other running turn finish first', async () => {
		const waiting: string[] = [];
		const { backend, peers, spawn } = setup({
			onTurn: (_peer, threadId) => void waiting.push(threadId)
		});
		const one = ask(backend);
		const two = ask(backend);
		await until(() => waiting.length === 2);
		peers[0].complete(waiting[0], null, 'failed');
		await expect(one).rejects.toThrow();
		expect(peers[0].state.gone).toBe(false);
		// The faulty process takes no new work, and the new one waits out the pause.
		await expect(ask(backend)).rejects.toThrow(/again/);
		peers[0].complete(waiting[1]);
		expect(await two).toBe(ANSWER);
		await until(() => peers[0].state.gone);
		expect(spawn).toHaveBeenCalledTimes(1);
	});
});

describe('close', () => {
	test('ends the process by closing its input, and takes no more work', async () => {
		const { backend, peers, spawn } = setup();
		await ask(backend);
		await backend.close();
		expect(peers[0].state.gone).toBe(true);
		expect(peers[0].kill).not.toHaveBeenCalled();
		await expect(ask(backend)).rejects.toThrow(/closed/);
		expect(spawn).toHaveBeenCalledTimes(1);
	});

	test('kills a process that does not leave, failing what was running', async () => {
		const { backend, peers } = setup({ onTurn: () => {}, stubborn: true });
		const pending = ask(backend);
		const rejected = expect(pending).rejects.toThrow();
		await until(() => peers[0]?.calls('turn/start').length === 1);
		await backend.close();
		await rejected;
		expect(peers[0].kill).toHaveBeenCalledTimes(1);
	});

	test('starts nothing when nothing was ever asked', async () => {
		const { backend, spawn } = setup();
		await backend.close();
		expect(spawn).not.toHaveBeenCalled();
	});
});

describe('spawnAppServer', () => {
	let folder: string | undefined;
	afterEach(() => {
		vi.unstubAllEnvs();
		if (folder) rmSync(folder, { recursive: true, force: true });
	});

	test('starts the app-server with no tools and no secrets, in a folder it removes', async () => {
		folder = mkdtempSync(join(tmpdir(), 'codex-stand-in-'));
		const script = join(folder, 'codex.js');
		writeFileSync(
			script,
			`process.stdout.write(JSON.stringify({ args: process.argv.slice(2), cwd: process.cwd(),
				env: Object.keys(process.env) }) + '\\n');
			process.stdin.resume();`
		);
		vi.stubEnv('DISCORD_TOKEN', 'secret');
		vi.stubEnv('CODEX_API_KEY', 'secret');
		const child = spawnAppServer(script)();
		const line = await new Promise<string>((done) =>
			createInterface({ input: child.stdout }).once('line', done)
		);
		const seen = JSON.parse(line) as { args: string[]; cwd: string; env: string[] };
		expect(seen.args[0]).toBe('app-server');
		expect(seen.args).toContain('shell_tool');
		expect(seen.args).toContain('agents.enabled=false');
		expect(seen.env).not.toContain('DISCORD_TOKEN');
		expect(seen.env).not.toContain('CODEX_API_KEY');
		expect(existsSync(child.cwd)).toBe(true);
		child.kill();
		await child.exited;
		expect(existsSync(child.cwd)).toBe(false);
	});
});
