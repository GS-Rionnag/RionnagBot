/** What every Codex run gets: a bare environment, no shell and no tools. */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import {
	codexCommand,
	codexEnv,
	lockdownArgs
} from '../src/lib/server/features/conversations/codex-cli.ts';

describe('codexEnv', () => {
	test('passes on only what finding programs and the ChatGPT sign-in needs', () => {
		const env = codexEnv({
			Path: 'C:/bin',
			SystemRoot: 'C:/Windows',
			CODEX_HOME: 'C:/codex',
			USERPROFILE: 'C:/Users/me',
			DISCORD_TOKEN: 'secret-1',
			DISCORD_CLIENT_SECRET: 'secret-2',
			LINK_SECRET: 'secret-3',
			CODEX_API_KEY: 'secret-4',
			ANY_API_KEY: 'secret-5',
			EMPTY: undefined
		});
		expect(env).toEqual({
			Path: 'C:/bin',
			SystemRoot: 'C:/Windows',
			CODEX_HOME: 'C:/codex',
			USERPROFILE: 'C:/Users/me'
		});
	});
});

describe('codexCommand', () => {
	let folder: string;
	const file = (...parts: string[]) => {
		const path = join(folder, ...parts);
		mkdirSync(join(path, '..'), { recursive: true });
		writeFileSync(path, '');
		return path;
	};
	const windows = () => ({ Path: `${join(folder, 'missing')};${folder}`, PATHEXT: '.EXE;.CMD' });

	beforeEach(() => {
		folder = mkdtempSync(join(tmpdir(), 'codex-cli-'));
	});
	afterEach(() => rmSync(folder, { recursive: true, force: true }));

	test('runs the npm shim through node, without a shell', () => {
		file('codex');
		file('codex.CMD');
		const entry = file('node_modules', '@openai', 'codex', 'bin', 'codex.js');
		expect(codexCommand('codex', windows(), 'win32')).toEqual([process.execPath, entry]);
	});

	test('runs a project-local node_modules/.bin shim through node', () => {
		const bin = join(folder, 'node_modules', '.bin');
		file('node_modules', '.bin', 'codex.cmd');
		const entry = file('node_modules', '@openai', 'codex', 'bin', 'codex.js');
		const env = { Path: bin, PATHEXT: '.EXE;.CMD' };
		expect(codexCommand('codex', env, 'win32')).toEqual([process.execPath, entry]);
	});

	test('a shim without its entry point is not run', () => {
		file('codex.CMD');
		expect(() => codexCommand('codex', windows(), 'win32')).toThrow(/entry point/);
	});

	test('a missing program names the setting', () => {
		expect(() => codexCommand('codex', windows(), 'win32')).toThrow(/CODEX_EXECUTABLE/);
	});

	test('a native program or a script given by path is run directly', () => {
		const native = file('tools', 'codex.EXE');
		expect(codexCommand(native, windows(), 'win32')).toEqual([resolve(native)]);
		const script = file('tools', 'other.js');
		expect(codexCommand(script, windows(), 'win32')).toEqual([process.execPath, resolve(script)]);
	});
});

describe('lockdownArgs', () => {
	test('turns off every way to act, and the owner’s extras', () => {
		const args = lockdownArgs();
		const pairs = args.map((arg, i) => `${arg} ${args[i + 1]}`);
		for (const feature of [
			'shell_tool',
			'unified_exec',
			'code_mode_host',
			'apps',
			'plugins',
			'hooks',
			'browser_use',
			'computer_use'
		]) {
			expect(pairs).toContain(`--disable ${feature}`);
		}
		for (const setting of [
			'web_search="disabled"',
			'agents.enabled=false',
			'notify=[]',
			'history.persistence="none"',
			'model_provider=openai'
		]) {
			expect(pairs).toContain(`-c ${setting}`);
		}
	});
});
