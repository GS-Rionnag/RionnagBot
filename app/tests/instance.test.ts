import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { acquireLock, GATEWAY_LOCK, legacyServiceActive } from '../src/lib/server/instance.ts';
import { createLogger } from '../src/lib/server/log.ts';

let root: string;
beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), 'esports-instance-'));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe('acquireLock', () => {
	test('allows one holder at a time', async () => {
		const name = `esports-test-lock-${process.pid}-${Date.now()}`;
		const first = await acquireLock(name);
		expect(first).not.toBeNull();
		expect(await acquireLock(name)).toBeNull();
		await first!.release();
		const again = await acquireLock(name);
		expect(again).not.toBeNull();
		await again!.release();
	});

	test('the Python and Node gateway guards exclude each other', async () => {
		const repo = new URL('../../', import.meta.url);
		const executable = process.platform === 'win32' ? 'python' : 'python3';
		const options = { cwd: repo, windowsHide: true };
		const name = `esports-cross-runtime-${process.pid}-${Date.now()}`;
		const script = [
			'import sys',
			'from rionnag.instance import GATEWAY_LOCK, gateway_lock',
			'assert GATEWAY_LOCK == sys.argv[1]',
			'try:',
			'    with gateway_lock(sys.argv[2]):',
			'        print("held", flush=True)',
			'        sys.stdin.read()',
			'except RuntimeError:',
			'    print("busy", flush=True)'
		].join('\n');
		const args = ['-c', script, GATEWAY_LOCK, name];
		const child = spawn(executable, args, options);
		const exited = once(child, 'close');
		try {
			const [ready] = await Promise.race([once(child.stdout, 'data'), exited]);
			expect(String(ready).trim()).toBe('held');
			expect(await acquireLock(name)).toBeNull();
		} finally {
			child.stdin.end();
			await exited;
		}
		const held = await acquireLock(name);
		expect(held).not.toBeNull();
		try {
			expect(execFileSync(executable, args, { ...options, input: '', encoding: 'utf8' }).trim())
				.toBe('busy');
		} finally {
			await held?.release();
		}
	});
});

describe('legacyServiceActive', () => {
	const now = 1_800_000_000_000;
	const write = (value: unknown) => {
		mkdirSync(join(root, 'data', 'service'), { recursive: true });
		writeFileSync(
			join(root, 'data', 'service', 'status.json'),
			typeof value === 'string' ? value : JSON.stringify(value)
		);
	};

	test('is true while the old supervisor reports a fresh heartbeat', () => {
		for (const state of ['running', 'retrying']) {
			write({ state, heartbeat: now / 1000 - 3 });
			expect(legacyServiceActive(root, now)).toBe(true);
		}
	});

	test('is false when it is stopped, stale, missing or unreadable', () => {
		expect(legacyServiceActive(root, now)).toBe(false);
		write({ state: 'stopped', heartbeat: now / 1000 });
		expect(legacyServiceActive(root, now)).toBe(false);
		write({ state: 'running', heartbeat: now / 1000 - 60 });
		expect(legacyServiceActive(root, now)).toBe(false);
		write('{not json');
		expect(legacyServiceActive(root, now)).toBe(false);
	});
});

describe('createLogger', () => {
	test('describes errors without dumping request data or secrets', () => {
		const lines: string[] = [];
		const log = createLogger('bot', (line) => lines.push(line));
		const token = `${'A'.repeat(26)}.${'b'.repeat(6)}.${'c'.repeat(30)}`;
		const error = Object.assign(
			new Error(
				`failed https://discord.com/api/webhooks/123456789012345678/secretpart and ${token}`
			),
			{ code: 50013, status: 403, requestBody: { json: 'private answers' } }
		);
		log.error('Could not send', error);
		log.info('Ready');
		const text = lines.join('\n');
		expect(text).toContain('Could not send');
		expect(text).toContain('50013');
		expect(text).toContain('403');
		expect(text).toContain('Ready');
		expect(text).not.toContain('private answers');
		expect(text).not.toContain('secretpart');
		expect(text).not.toContain(token);
	});
});
