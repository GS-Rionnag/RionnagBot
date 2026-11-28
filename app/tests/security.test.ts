import { describe, expect, test } from 'vitest';
import {
	cookieOptions,
	isSameOriginRequest,
	newState
} from '../src/lib/server/web/security.ts';

const origin = 'https://esports.rionnag.net';

describe('request origin check', () => {
	test('lets reads through from anywhere', () => {
		for (const method of ['GET', 'HEAD', 'OPTIONS']) {
			expect(isSameOriginRequest(method, null, origin)).toBe(true);
		}
	});

	test('requires the exact site origin for anything that can change data', () => {
		for (const method of ['POST', 'PUT', 'PATCH', 'DELETE', 'PROPFIND']) {
			expect(isSameOriginRequest(method, origin, origin)).toBe(true);
			for (const bad of [
				null,
				'null',
				'https://evil.example',
				'http://esports.rionnag.net',
				'https://rionnag.net',
				`${origin}.evil.example`
			]) {
				expect(isSameOriginRequest(method, bad, origin), `${method} ${bad}`).toBe(false);
			}
		}
	});
});

describe('cookies', () => {
	test('are private to the server and secure on https', () => {
		expect(cookieOptions(origin, 60)).toEqual({
			path: '/',
			httpOnly: true,
			sameSite: 'lax',
			secure: true,
			maxAge: 60
		});
		expect(cookieOptions('http://localhost:8100', 60, '/auth')).toMatchObject({
			path: '/auth',
			secure: false
		});
	});

	test('state values are unpredictable', () => {
		const values = new Set(Array.from({ length: 50 }, newState));
		expect(values.size).toBe(50);
		expect([...values][0].length).toBeGreaterThanOrEqual(32);
	});
});
