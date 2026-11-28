import { describe, expect, test } from 'vitest';
import config from '../config/games.json' with { type: 'json' };
import { games, getGame, parseGames } from '../src/lib/server/forms/games.ts';
import { missingFields, parseSignup } from '../src/lib/server/forms/signup.ts';

const rivals = getGame('marvel-rivals')!;
const account = { uid: '555', name: 'Player' };
const resolve = (value: string) => (value === 'picked' ? account : null);

/** A valid submission; each test changes what it is about. */
function form(changes: Record<string, string | string[] | null> = {}) {
	const values: Record<string, string | string[] | null> = {
		account: 'picked',
		time_zone: 'America/New_York',
		best_role: 'vanguard',
		second_role: '',
		slot: ['13', '14'],
		...changes
	};
	const data = new FormData();
	for (const [key, value] of Object.entries(values)) {
		for (const item of value === null ? [] : [value].flat()) data.append(key, item);
	}
	return data;
}
const errorsFor = (changes: Parameters<typeof form>[0], game = rivals) => {
	const result = parseSignup(game, form(changes), resolve);
	return result.ok ? {} : result.errors;
};

describe('game config', () => {
	test('ships Marvel Rivals with the role keys the scrim sender expects', () => {
		expect(games.map((g) => g.key)).toEqual(['marvel-rivals']);
		expect(rivals.roles.map((r) => r.key)).toEqual(['vanguard', 'duelist', 'strategist']);
		expect(rivals.account.search).toBe('rivals');
		expect(getGame('overwatch')).toBeNull();
		expect(getGame('toString')).toBeNull();
	});

	test('keeps the roster role IDs of the existing server', () => {
		expect(rivals.discord).toEqual({
			teamRole: '1554272432309797015',
			tryoutRole: '1554275227901632512',
			managerRole: '1554281222023421992'
		});
	});

	test('refuses a broken definition at startup', () => {
		const base = config['marvel-rivals'];
		const question = { key: 'extra', label: 'Extra', help: '', type: 'text' };
		const broken: object[] = [
			{ ...base, name: '' },
			{ ...base, roles: [] },
			{ ...base, roles: [base.roles[0], base.roles[0]] },
			{ ...base, account: { ...base.account, search: 'other' } },
			{ ...base, fields: { ...base.fields, best_role: undefined } },
			{ ...base, questions: [{ ...question, key: 'best_role' }] },
			{ ...base, questions: [question, question] },
			{ ...base, questions: [{ ...question, type: 'choice' }] },
			{ ...base, questions: [{ ...question, type: 'number' }] },
			{ ...base, discord: undefined },
			{ ...base, discord: { ...base.discord, team_role: 'team' } },
			{ ...base, discord: { ...base.discord, manager_role: base.discord?.team_role } }
		];
		for (const game of broken) {
			expect(() => parseGames({ 'marvel-rivals': game }), JSON.stringify(game)).toThrow();
		}
		expect(() => parseGames({})).toThrow();
		expect(() => parseGames({ 'Bad Key': base })).toThrow();
	});
});

describe('sign-up form', () => {
	test('reads a complete submission with no second role', () => {
		expect(parseSignup(rivals, form(), resolve)).toEqual({
			ok: true,
			input: {
				account,
				timeZone: 'America/New_York',
				bestRole: 'vanguard',
				secondRole: null,
				availability: [{ day: 0, start: 1140, end: 1260 }],
				answers: {}
			}
		});
	});

	test('keeps an optional second role', () => {
		const result = parseSignup(rivals, form({ second_role: 'duelist' }), resolve);
		expect(result.ok && result.input.secondRole).toBe('duelist');
		const absent = parseSignup(rivals, form({ second_role: null }), resolve);
		expect(absent.ok && absent.input.secondRole).toBeNull();
	});

	test('requires one main role and a different second role', () => {
		expect(errorsFor({ best_role: null })).toHaveProperty('best_role');
		expect(errorsFor({ best_role: 'tank' })).toHaveProperty('best_role');
		expect(errorsFor({ best_role: ['vanguard', 'duelist'] })).toHaveProperty('best_role');
		expect(errorsFor({ second_role: 'vanguard' }).second_role).toMatch(/different/i);
		expect(errorsFor({ second_role: 'tank' })).toHaveProperty('second_role');
	});

	test('explains every missing answer at once', () => {
		const errors = errorsFor({ account: null, time_zone: null, best_role: null, slot: null });
		expect(Object.keys(errors).sort()).toEqual([
			'account',
			'availability',
			'best_role',
			'time_zone'
		]);
	});

	test('rejects an account that was not picked from a search', () => {
		expect(errorsFor({ account: 'forged' })).toHaveProperty('account');
	});

	test('rejects bad time zones and grid values', () => {
		expect(errorsFor({ time_zone: '+05:00' })).toHaveProperty('time_zone');
		for (const slot of ['168', '-1', '1.5', 'x', '']) {
			expect(errorsFor({ slot: ['1', slot] }), slot).toHaveProperty('availability');
		}
	});
});

describe('extra questions from config', () => {
	const base = config['marvel-rivals'];
	const [game] = parseGames({
		'marvel-rivals': {
			...base,
			questions: [
				{ key: 'mic', label: 'Microphone', help: '', type: 'choice', required: true, options: ['Yes', 'No'] },
				{ key: 'note', label: 'Note', help: '', type: 'text', maxLength: 5 }
			]
		}
	});

	test('are validated and stored by their stable key', () => {
		const result = parseSignup(game, form({ q_mic: 'Yes', q_note: ' hi ' }), resolve);
		expect(result.ok && result.input.answers).toEqual({ mic: 'Yes', note: 'hi' });
		expect(errorsFor({}, game)).toHaveProperty('q_mic');
		expect(errorsFor({ q_mic: 'Maybe' }, game)).toHaveProperty('q_mic');
		expect(errorsFor({ q_mic: 'No', q_note: 'too long' }, game)).toHaveProperty('q_note');
	});

	test('a changed form asks only for what is now missing', () => {
		const saved = {
			accountUid: '555',
			accountName: 'Player',
			timeZone: 'UTC',
			bestRole: 'vanguard',
			secondRole: null,
			answers: {},
			availability: [{ day: 0, start: 600, end: 660 }]
		};
		expect(missingFields(rivals, saved)).toEqual([]);
		expect(missingFields(rivals, null)).toEqual([]);
		expect(missingFields(game, saved)).toEqual(['Microphone']);
		expect(missingFields(game, { ...saved, answers: { mic: 'Perhaps' } })).toEqual(['Microphone']);
		expect(
			missingFields(rivals, { ...saved, accountUid: null, bestRole: 'tank', availability: [] })
		).toEqual([base.account.label, base.fields.best_role.label, base.fields.availability.label]);
	});
});
