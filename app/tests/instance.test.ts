import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { acquireLock, legacyServiceActive } from '../src/lib/server/instance.ts';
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
