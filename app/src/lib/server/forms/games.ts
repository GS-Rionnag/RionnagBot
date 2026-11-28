/**
 * Game sign-up forms, defined in app/config/games.json so another game is a config change.
 * Question keys are stable: saved answers are found by them.
 */
import definitions from '../../../../config/games.json' with { type: 'json' };

export const CORE_FIELDS = ['time_zone', 'best_role', 'second_role', 'availability'] as const;
export type CoreField = (typeof CORE_FIELDS)[number];

export interface Field {
	label: string;
	help: string;
}

export interface Role {
	/** Stored in profiles; the scrim sender knows vanguard, duelist and strategist. */
	key: string;
	label: string;
	hint: string;
}

/** An extra question beyond the built-in ones. Answers are stored by `key`. */
export interface Question extends Field {
	key: string;
	type: 'text' | 'choice';
	required: boolean;
	maxLength: number;
	options: string[];
}

/** The roster ladder in the Rionnag server: tryout, then team; managers also keep team. */
export interface GameRoles {
	tryoutRole: string;
	teamRole: string;
	managerRole: string;
}

export interface Game {
	key: string;
	name: string;
	discord: GameRoles;
	/** How a member proves which game account is theirs. */
	account: Field & { search: 'rivals' };
	roles: Role[];
	fields: Record<CoreField, Field>;
	questions: Question[];
}

type Json = Record<string, unknown>;

function fail(where: string): never {
	throw new Error(`config/games.json: invalid ${where}`);
}

const object = (value: unknown, where: string): Json =>
	value && typeof value === 'object' && !Array.isArray(value) ? (value as Json) : fail(where);

const list = (value: unknown, where: string): unknown[] =>
	Array.isArray(value) ? value : fail(where);

const text = (value: unknown, where: string): string =>
	typeof value === 'string' && value.trim() ? value : fail(where);

function field(value: unknown, where: string): Field {
	const { label, help = '' } = object(value, where);
	return {
		label: text(label, `${where}.label`),
		help: typeof help === 'string' ? help : fail(`${where}.help`)
	};
}

function keyed<T extends { key: string }>(items: T[], where: string): T[] {
	const unique = new Set(items.map((item) => item.key)).size === items.length;
	const valid = items.every((item) => /^[a-z][a-z0-9_]*$/.test(item.key));
	return unique && valid ? items : fail(`${where} keys`);
}

function parseQuestion(value: unknown, game: string): Question {
	const question = object(value, `${game}.questions`);
	const key = text(question.key, `${game} question key`);
	const where = `${game} question ${key}`;
	if (['account', ...CORE_FIELDS].includes(key)) fail(`${where}: reserved key`);
	const type = question.type;
	if (type !== 'text' && type !== 'choice') return fail(`${where}.type`);
	const options =
		type === 'choice'
			? list(question.options, `${where}.options`).map((o) => text(o, `${where}.options`))
			: [];
	if (type === 'choice' && !options.length) fail(`${where}.options`);
	const maxLength = question.maxLength ?? 100;
	return {
		...field(question, where),
		key,
		type,
		required: question.required === true,
		maxLength:
			typeof maxLength === 'number' && maxLength > 0 ? maxLength : fail(`${where}.maxLength`),
		options
	};
}

function parseRoles(value: unknown, game: string): GameRoles {
	const roles = object(value, `${game}.discord`);
	const id = (name: string) => {
		const role = roles[name];
		return typeof role === 'string' && /^\d{17,20}$/.test(role)
			? role
			: fail(`${game}.discord.${name}`);
	};
	const parsed = {
		tryoutRole: id('tryout_role'),
		teamRole: id('team_role'),
		managerRole: id('manager_role')
	};
	if (new Set(Object.values(parsed)).size !== 3) fail(`${game}.discord: roles must differ`);
	return parsed;
}

function parseGame(key: string, value: unknown): Game {
	if (!/^[a-z][a-z0-9-]*$/.test(key)) fail(`game key ${key}`);
	const game = object(value, key);
	const account = object(game.account, `${key}.account`);
	if (account.search !== 'rivals') fail(`${key}.account.search`);
	const roles = list(game.roles, `${key}.roles`).map((item) => {
		const role = object(item, `${key}.roles`);
		return {
			key: text(role.key, `${key} role key`),
			label: text(role.label, `${key} role label`),
			hint: text(role.hint, `${key} role hint`)
		};
	});
	if (!roles.length) fail(`${key}.roles`);
	const fields = object(game.fields, `${key}.fields`);
	return {
		key,
		name: text(game.name, `${key}.name`),
		discord: parseRoles(game.discord, key),
		account: { ...field(account, `${key}.account`), search: 'rivals' },
		roles: keyed(roles, `${key} role`),
		fields: Object.fromEntries(
			CORE_FIELDS.map((name) => [name, field(fields[name], `${key}.fields.${name}`)])
		) as Record<CoreField, Field>,
		questions: keyed(
			list(game.questions, `${key}.questions`).map((item) => parseQuestion(item, key)),
			`${key} question`
		)
	};
}

export function parseGames(raw: unknown): Game[] {
	const parsed = Object.entries(object(raw, 'file')).map(([key, value]) => parseGame(key, value));
	return parsed.length ? parsed : fail('file: no games');
}

export const games = parseGames(definitions);

export const getGame = (key: string): Game | null => games.find((g) => g.key === key) ?? null;
