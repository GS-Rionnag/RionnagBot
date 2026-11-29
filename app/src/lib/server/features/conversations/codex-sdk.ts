/**
 * The other way of reaching Codex (`CODEX_BACKEND=sdk`): OpenAI's `@openai/codex-sdk`, which
 * starts one Codex run for each classification, each in a new thread.
 *
 * The SDK cannot pass `--ignore-user-config` or `--ephemeral`, so the restrictions are given as
 * overrides, the owner's MCP servers are turned off by name, and Codex keeps each thread, with
 * the DM in it, under its own `sessions` folder.
 */
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import {
	Codex,
	type CodexOptions,
	type ModelReasoningEffort,
	type ThreadOptions,
	type TurnOptions
} from '@openai/codex-sdk';
import {
	CODEX_SETTINGS,
	codexCommand,
	codexEnv,
	CodexError,
	FEATURE_SETTINGS,
	lockdownArgs,
	type CodexBackend,
	type CodexRequest
} from './codex-cli.ts';

/** The part of the SDK this uses, so tests can stand in for it. */
export interface SdkClient {
	startThread(options: ThreadOptions): {
		run(input: string, options: TurnOptions): Promise<{ finalResponse: string }>;
	};
}

/** The names of the MCP servers in the owner's Codex configuration. */
export const listMcpServers =
	(executable: string) =>
	async (signal: AbortSignal): Promise<string[]> => {
		const env = codexEnv();
		const [program, ...leading] = codexCommand(executable, env);
		try {
			const { stdout } = await promisify(execFile)(
				program,
				[...leading, ...lockdownArgs(), 'mcp', 'list', '--json'],
				{ env, cwd: tmpdir(), signal, windowsHide: true, maxBuffer: 1_000_000 }
			);
			return (JSON.parse(stdout) as { name: unknown }[]).map((server) => String(server.name));
		} catch {
			// The output holds the servers' settings, secrets among them, so none of it goes on.
			throw new CodexError('Codex could not list its MCP servers');
		}
	};

export function createSdkBackend(options: {
	executable: string;
	model: string;
	effort: ModelReasoningEffort;
	createClient?: (options: CodexOptions) => SdkClient;
	mcpServers?: (signal: AbortSignal) => Promise<string[]>;
}): CodexBackend {
	const {
		executable,
		model,
		effort,
		createClient = (client: CodexOptions): SdkClient => new Codex(client),
		mcpServers = listMcpServers(executable)
	} = options;
	const closing = new AbortController();
	const running = new Set<Promise<unknown>>();

	/** The SDK's own pinned Codex, unless a program is configured. It runs it with no shell. */
	function program(env: Record<string, string>): string | undefined {
		if (executable === 'codex') return undefined;
		const [path, ...leading] = codexCommand(executable, env);
		if (leading.length) {
			throw new CodexError(
				'CODEX_BACKEND=sdk needs CODEX_EXECUTABLE to be `codex` or a native Codex program'
			);
		}
		return path;
	}

	async function run(request: CodexRequest, signal: AbortSignal): Promise<string> {
		const servers = await mcpServers(signal);
		if (!servers.every((name) => /^[A-Za-z0-9_-]+$/.test(name))) {
			throw new CodexError('An MCP server in the Codex configuration cannot be turned off by name');
		}
		const env = codexEnv();
		const codexPathOverride = program(env);
		const workingDirectory = await mkdtemp(join(tmpdir(), 'rionnag-dm-'));
		try {
			// No API key and no base URL: the owner's `codex login` is what signs in.
			const client = createClient({
				env,
				codexPathOverride,
				configOverrides: [
					...CODEX_SETTINGS,
					...FEATURE_SETTINGS,
					...servers.map((name) => `mcp_servers.${name}.enabled=false`)
				]
			});
			const thread = client.startThread({
				model,
				modelReasoningEffort: effort,
				sandboxMode: 'read-only',
				approvalPolicy: 'never',
				webSearchMode: 'disabled',
				networkAccessEnabled: false,
				skipGitRepoCheck: true,
				workingDirectory
			});
			const turn = await thread.run(`${request.instructions}\n\nINPUT:\n${request.input}`, {
				outputSchema: request.schema,
				signal
			});
			return turn.finalResponse;
		} finally {
			await rm(workingDirectory, { recursive: true, force: true, maxRetries: 3 }).catch(() => {});
		}
	}

	return {
		async ask(request, signal) {
			if (closing.signal.aborted) throw new CodexError('The Codex backend is closed');
			const answer = run(request, AbortSignal.any([signal, closing.signal]));
			running.add(answer);
			try {
				return await answer;
			} finally {
				running.delete(answer);
			}
		},

		async close() {
			closing.abort();
			await Promise.allSettled([...running]);
		}
	};
}
