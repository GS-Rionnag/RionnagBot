import { describe, expect, it } from 'vitest';
import { createLogger } from '../src/lib/server/log.ts';

const logged = (message: string) => {
	const lines: string[] = [];
	createLogger('test', (line) => lines.push(line)).info(message);
	return lines[0];
};

describe('log redaction', () => {
	it('hides authorization tokens', () => {
		expect(logged('header Bot abcdefghijklmnopqrstuvwxyz0123456789')).toContain('Bot [redacted]');
		expect(logged('header Bearer abcdefghijklmnopqrstuvwxyz')).toContain('Bearer [redacted]');
		expect(logged('https://discord.com/api/webhooks/123/secret-part')).toContain('webhooks/123/[redacted]');
	});

	it('keeps ordinary words after "Bot"', () => {
		expect(logged('rename to "Bot Testing"')).toContain('"Bot Testing"');
	});
});
