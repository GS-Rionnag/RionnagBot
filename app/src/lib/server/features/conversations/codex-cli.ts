/**
 * How the Codex CLI is run, by either backend. It uses the owner's stored `codex login`
 * (their ChatGPT subscription), never an API key, and it reads strangers' DMs, so it gets a
 * bare environment and no tool that could act on this PC or on an account.
 */
import { statSync } from 'node:fs';
import { dirname, extname, join, resolve } from 'node:path';

/** A failure described in our own words, so it is safe to log. */
export class CodexError extends Error {
	override name = 'CodexError';
}

export interface CodexRequest {
	instructions: string;
	input: string;
	/** The JSON schema the answer must follow. */
	schema: Record<string, unknown>;
}

/** Either way of reaching Codex. */
export interface CodexBackend {
	/** The text of the model's final answer. Rejects when there is none by the time given. */
	ask(request: CodexRequest, signal: AbortSignal): Promise<string>;
	/** Ends whatever this started. Nothing more can be asked afterwards. */
	close(): Promise<void>;
}

/** The promise, given up when the signal fires. */
export function abortable<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
	return new Promise<T>((resolve, reject) => {
		const abort = () => reject(new CodexError('Codex ran out of time'));
		if (signal.aborted) abort();
		else signal.addEventListener('abort', abort, { once: true });
		promise.then(resolve, reject).finally(() => signal.removeEventListener('abort', abort));
	});
}

type Environment = Record<string, string | undefined>;

/** All that is passed on: where programs and the Codex sign-in are. No bot token, no secret. */
const ENVIRONMENT = new Set([
	'PATH',
	'PATHEXT',
	'SYSTEMROOT',
	'WINDIR',
	'COMSPEC',
	'TEMP',
	'TMP',
	'USERPROFILE',
	'APPDATA',
	'LOCALAPPDATA',
	'HOME',
	'CODEX_HOME',
	'LANG',
	'LC_ALL'
]);

export function codexEnv(source: Environment = process.env): Record<string, string> {
	const env: Record<string, string> = {};
	for (const [key, value] of Object.entries(source)) {
		if (value !== undefined && ENVIRONMENT.has(key.toUpperCase())) env[key] = value;
	}
	return env;
}

const DISABLED_FEATURES = [
	'shell_tool',
	'unified_exec',
	'code_mode_host',
	'apps',
	'plugins',
	'remote_plugin',
	'hooks',
	'browser_use',
	'browser_use_external',
	'computer_use',
	'in_app_browser',
	'image_generation',
	'view_image',
	'multi_agent',
	'goals',
	'sleep_tool',
	'tool_suggest',
	'skill_search'
];

/** `key=value` configuration overrides, as `-c` takes them. */
export const CODEX_SETTINGS = [
	'web_search="disabled"',
	// No sub-agents.
	'agents.enabled=false',
	'skills.include_instructions=false',
	'project_doc_max_bytes=0',
	// The owner's notify program must not be handed strangers' messages.
	'notify=[]',
	'history.persistence="none"',
	// The ChatGPT subscription's provider, whatever the owner's own config says.
	'model_provider=openai'
];

/** The features off, written as configuration overrides. */
export const FEATURE_SETTINGS = DISABLED_FEATURES.map((feature) => `features.${feature}=false`);

/** The same restrictions as command line arguments. */
export const lockdownArgs = (): string[] => [
	...DISABLED_FEATURES.flatMap((feature) => ['--disable', feature]),
	...CODEX_SETTINGS.flatMap((setting) => ['-c', setting])
];

const isFile = (path: string) => {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
};

const lookUp = (env: Environment, name: string) =>
	Object.entries(env).find(([key]) => key.toUpperCase() === name)?.[1];

function find(executable: string, env: Environment, platform: NodeJS.Platform): string | null {
	const windows = platform === 'win32';
	const hasFolder = executable.includes('/') || (windows && executable.includes('\\'));
	const folders = hasFolder
		? ['']
		: (lookUp(env, 'PATH') ?? '').split(windows ? ';' : ':').filter(Boolean);
	const endings = (lookUp(env, 'PATHEXT') || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
	// Windows runs a bare name only with one of its program endings.
	const names = !windows
		? [executable]
		: [
				...(extname(executable) ? [executable] : []),
				...endings.map((ending) => executable + ending)
			];
	for (const folder of folders) {
		for (const name of names) {
			const path = folder ? join(folder, name) : name;
			if (isFile(path)) return resolve(path);
		}
	}
	return null;
}

/** The program and leading arguments that run Codex, with no shell in between. */
export function codexCommand(
	executable: string,
	env: Environment,
	platform: NodeJS.Platform = process.platform
): string[] {
	const path = find(executable, env, platform);
	if (!path) throw new CodexError('The Codex executable (CODEX_EXECUTABLE) was not found');
	const ending = extname(path).toLowerCase();
	// npm installs a cmd shim on Windows. Its JS entry point is run directly instead.
	if (platform === 'win32' && (ending === '.cmd' || ending === '.bat')) {
		// A global install keeps the package beside the shim; a project's node_modules/.bin
		// shim sits one folder below it.
		const entry = [
			join(dirname(path), 'node_modules', '@openai', 'codex', 'bin', 'codex.js'),
			join(dirname(path), '..', '@openai', 'codex', 'bin', 'codex.js')
		].find(isFile);
		if (!entry) throw new CodexError('The Codex npm entry point was not found');
		return [process.execPath, entry];
	}
	return ending === '.js' ? [process.execPath, path] : [path];
}
