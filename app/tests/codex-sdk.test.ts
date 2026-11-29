/** The `@openai/codex-sdk` backend, with the SDK stood in for. No Codex process runs. */
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { CodexOptions, ThreadOptions, TurnOptions } from '@openai/codex-sdk';
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import {
	createSdkBackend,
	listMcpServers
} from '../src/lib/server/features/conversations/codex-sdk.ts';

const ANSWER = '{"kind":"item","item":2}';
const request = {
	instructions: 'the instructions',
	input: 'the input',
	schema: { type: 'object' }
};

type Run = (input: string, options: TurnOptions) => Promise<{ finalResponse: string }>;

function fakeSdk(run: Run = async () => ({ finalResponse: ANSWER })) {
	const seen: {
		client: CodexOptions;
		thread: ThreadOptions;
		folderExisted: boolean;
		input?: string;
		turn?: TurnOptions;
	}[] = [];
	const createClient = vi.fn((client: CodexOptions) => ({
		startThread(thread: ThreadOptions) {
			const call: (typeof seen)[number] = {
				client,
				thread,
				folderExisted: existsSync(thread.workingDirectory!)
			};
			seen.push(call);
			return {
				run(input: string, turn: TurnOptions) {
					Object.assign(call, { input, turn });
					return run(input, turn);
				}
			};
		}
	}));
	return { createClient, seen };
}

const setup = (options: { run?: Run; servers?: string[]; executable?: string } = {}) => {
	const sdk = fakeSdk(options.run);
	const mcpServers = vi.fn(async () => options.servers ?? []);
	const backend = createSdkBackend({
		executable: options.executable ?? 'codex',
		model: 'test-model',
		effort: 'low',
		createClient: sdk.createClient,
		mcpServers
	});
	return { backend, mcpServers, ...sdk };
};

const soon = () => AbortSignal.timeout(2000);

afterEach(() => vi.unstubAllEnvs());

describe('createSdkBackend', () => {
	test('runs one bare, read-only turn with the strict schema', async () => {
		vi.stubEnv('DISCORD_TOKEN', 'secret-1');
		vi.stubEnv('CODEX_API_KEY', 'secret-2');
		const { backend, seen } = setup({ servers: ['blender', 'windows-mcp'] });
		expect(await backend.ask(request, soon())).toBe(ANSWER);
		const [{ client, thread, input, turn, folderExisted }] = seen;

		expect(client.apiKey).toBeUndefined();
		expect(client.baseUrl).toBeUndefined();
		// Without one the SDK would hand Codex everything the app has in its environment.
		expect(Object.keys(client.env!).length).toBeGreaterThan(0);
		expect(JSON.stringify(client.env)).not.toContain('secret-');
		// The SDK's own pinned Codex.
		expect(client.codexPathOverride).toBeUndefined();
		for (const setting of [
			'features.shell_tool=false',
			'features.apps=false',
			'features.hooks=false',
			'agents.enabled=false',
			'notify=[]',
			'history.persistence="none"',
			'model_provider=openai',
			'mcp_servers.blender.enabled=false',
			'mcp_servers.windows-mcp.enabled=false'
		]) {
			expect(client.configOverrides).toContain(setting);
		}

		expect(thread).toMatchObject({
			model: 'test-model',
			modelReasoningEffort: 'low',
			sandboxMode: 'read-only',
			approvalPolicy: 'never',
			webSearchMode: 'disabled',
			networkAccessEnabled: false,
			skipGitRepoCheck: true
		});
		expect(folderExisted).toBe(true);
		expect(existsSync(thread.workingDirectory!)).toBe(false);
		expect(input).toBe('the instructions\n\nINPUT:\nthe input');
		expect(turn!.outputSchema).toEqual({ type: 'object' });
		expect(turn!.signal).toBeInstanceOf(AbortSignal);
	});

	test('starts a new client and thread for every classification', async () => {
		const { backend, createClient, seen, mcpServers } = setup();
		await backend.ask({ ...request, input: 'first person' }, soon());
		await backend.ask({ ...request, input: 'second person' }, soon());
		expect(createClient).toHaveBeenCalledTimes(2);
		expect(mcpServers).toHaveBeenCalledTimes(2);
		expect(seen[1].input).not.toContain('first person');
	});

	test('a failed turn rejects and leaves no folder', async () => {
		const { backend, seen } = setup({
			run: async () => {
				throw new Error('turn failed');
			}
		});
		await expect(backend.ask(request, soon())).rejects.toThrow('turn failed');
		expect(existsSync(seen[0].thread.workingDirectory!)).toBe(false);
	});

	test('an MCP server it cannot turn off by name means no run', async () => {
		const { backend, createClient } = setup({ servers: ['odd.name'] });
		await expect(backend.ask(request, soon())).rejects.toThrow(/MCP server/);
		expect(createClient).not.toHaveBeenCalled();
	});

	test('the time given reaches the SDK', async () => {
		const { backend } = setup({
			run: (_, { signal }) =>
				new Promise((_resolve, reject) => {
					signal!.addEventListener('abort', () => reject(new Error('aborted')));
				})
		});
		await expect(backend.ask(request, AbortSignal.timeout(20))).rejects.toThrow('aborted');
	});

	test('close stops what is running and takes no more work', async () => {
		const run = vi.fn<Run>(
			(_, { signal }) =>
				new Promise((_resolve, reject) => {
					signal!.addEventListener('abort', () => reject(new Error('aborted')));
				})
		);
		const { backend, createClient } = setup({ run });
		const pending = expect(backend.ask(request, soon())).rejects.toThrow('aborted');
		await vi.waitFor(() => expect(run).toHaveBeenCalled());
		await backend.close();
		await pending;
		await expect(backend.ask(request, soon())).rejects.toThrow(/closed/);
		expect(createClient).toHaveBeenCalledTimes(1);
	});
});

describe('a configured CODEX_EXECUTABLE', () => {
	let folder: string;
	beforeEach(() => {
		folder = mkdtempSync(join(tmpdir(), 'codex-sdk-'));
	});
	afterEach(() => rmSync(folder, { recursive: true, force: true }));

	test('that is a native program is the one the SDK runs', async () => {
		const native = join(folder, 'codex.exe');
		writeFileSync(native, '');
		const { backend, seen } = setup({ executable: native });
		await backend.ask(request, soon());
		expect(seen[0].client.codexPathOverride).toBe(native);
	});

	test('that needs node or a shell is refused, since the SDK runs one program', async () => {
		const script = join(folder, 'codex.js');
		writeFileSync(script, '');
		const { backend, createClient } = setup({ executable: script });
		await expect(backend.ask(request, soon())).rejects.toThrow(/native/);
		expect(createClient).not.toHaveBeenCalled();
	});

	test('is asked which MCP servers the owner has, keeping only their names', async () => {
		const script = join(folder, 'codex.js');
		writeFileSync(
			script,
			`const args = process.argv.slice(2);
			if (!args.join(' ').endsWith('mcp list --json') || !args.includes('plugins')) process.exit(2);
			if (process.env.DISCORD_TOKEN) process.exit(3);
			console.log(JSON.stringify([{ name: 'blender', transport: { env: { KEY: 'x' } } }, { name: 'rea' }]));`
		);
		vi.stubEnv('DISCORD_TOKEN', 'secret');
		expect(await listMcpServers(script)(soon())).toEqual(['blender', 'rea']);
	});

	test.each([
		['a failure', `console.error('private text'); process.exit(1);`],
		['an answer that is no list', `console.log('private text');`]
	])('reports %s without repeating its output', async (_, body) => {
		const script = join(folder, 'codex.js');
		writeFileSync(script, body);
		const error = await listMcpServers(script)(soon()).catch((e: Error) => e);
		expect(String(error)).toMatch(/MCP server/);
		expect(String(error)).not.toContain('private');
	});
});
