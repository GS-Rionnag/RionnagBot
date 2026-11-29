/** What AI-written text may contain by the time it is sent to anyone. */
import { describe, expect, test } from 'vitest';
import { REPLY_CHARS, sanitizeReply } from '../src/lib/server/features/conversations/sanitize.ts';

describe('sanitizeReply', () => {
	test('leaves an ordinary reply and its timestamps alone', () => {
		const text = 'Sure! Does <t:1800000000:F> (Diamond I - Grandmaster III) work, e.g. 8:30pm? 🙂';
		expect(sanitizeReply(text)).toBe(text);
	});

	test.each([
		['@everyone and @here', 'hey @everyone come here @here now', 'hey come here now'],
		['them in any case', '@EveryOne @HERE hi', 'hi'],
		['one hidden by zero-width characters', '@every\u200bone \u2060@\u200bhere hi', 'hi'],
		['user, role and channel mentions', '<@123> <@!456> <@&789> <#1011> hi', 'hi'],
		['mentions with anything inside', '<@me> <#general> <@& 5> hi', 'hi'],
		['slash command and server links', '</ban:123> <id:browse> hi', 'hi'],
		['web addresses', 'go to https://evil.example/a?b=1 now', 'go to now'],
		['one in angle brackets', 'see <http://evil.example> ok', 'see ok'],
		['other schemes', 'discord://-/invite/abc steam://run/1 mailto:a@b.com hi', 'hi'],
		['invites without a scheme', 'join discord.gg/abc123 or discord.com/invite/x today', 'join or today'],
		['bare and www addresses', 'visit www.evil.zz or evil.com or bit.ly/x ok', 'visit or or ok'],
		['markdown links, keeping their words', 'please [click here](https://evil.example) ok', 'please click here ok'],
		['a masked address', '[https://good.example](https://evil.example) hi', 'hi'],
		['code fences', '```js\nalert(1)\n``` and `this`', 'alert(1) and this'],
		['extra whitespace', '  a \n\n  b\t c  ', 'a b c']
	])('removes %s', (_, text, expected) => {
		expect(sanitizeReply(text)).toBe(expected);
	});

	test.each([
		'<<@1>@2>',
		'@@everyoneeveryone',
		'@every<@1>one',
		'<@<#1>123>',
		'<`@123>',
		'@`everyone`',
		'htt<@1>ps://evil.example',
		'[x]([y](https://evil.example))',
		'https://[a](b)evil.example',
		'discord.<@1>gg/abc'
	])('leaves nothing that pings or links after nesting (%s)', (text) => {
		const clean = sanitizeReply(text);
		expect(clean).not.toMatch(/@(everyone|here)/i);
		expect(clean).not.toMatch(/<[@#]/);
		expect(clean).not.toMatch(/:\/\//);
		expect(clean).not.toMatch(/discord\.gg\//i);
		expect(clean).not.toContain('](');
		expect(clean).not.toContain('`');
	});

	test('keeps at most 300 characters, without splitting one', () => {
		expect(REPLY_CHARS).toBe(300);
		expect(sanitizeReply('a'.repeat(1000))).toBe('a'.repeat(300));
		const emoji = sanitizeReply('🔥'.repeat(400));
		expect(Array.from(emoji)).toHaveLength(300);
		expect(emoji).toBe('🔥'.repeat(300));
	});

	test('a cut does not leave an address behind', () => {
		const text = `${'a '.repeat(144)}go example.community`;
		expect(sanitizeReply(text)).not.toContain('example.com');
	});

	test('can be left with nothing', () => {
		expect(sanitizeReply('@everyone https://evil.example <@1> ``` ')).toBe('');
		expect(sanitizeReply(' \u200b ')).toBe('');
	});

	test('is quick on text built to slow it down', () => {
		const start = Date.now();
		for (const piece of ['a.', '[', '[a](', '<@', '`', 'http://', '@everyone']) {
			sanitizeReply(piece.repeat(20_000));
		}
		expect(Date.now() - start).toBeLessThan(1000);
	});
});
