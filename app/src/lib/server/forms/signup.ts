/** Reads and checks a submitted sign-up form. Error messages are shown to members. */
import { SLOT_COUNT, slotsToBlocks, type Block } from '../../availability.ts';
import { isTimeZone } from '../../time.ts';
import type { Game, Question } from './games.ts';

export interface Account {
	uid: string;
	name: string;
}

export interface SignupInput {
	account: Account;
	timeZone: string;
	bestRole: string;
	secondRole: string | null;
	availability: Block[];
	/** Extra config questions, by key. */
	answers: Record<string, string>;
}

/** Keyed by form field: a core field name, or `q_<question key>`. */
export type SignupErrors = Record<string, string>;

/** What is saved for a member, as far as completeness goes. */
export interface SavedAnswers {
	accountUid: string | null;
	accountName: string | null;
	timeZone: string;
	bestRole: string;
	secondRole: string | null;
	answers: Record<string, string>;
	availability: Block[];
}

const hasRole = (game: Game, key: string) => game.roles.some((role) => role.key === key);

function questionProblem(question: Question, value: string): string | null {
	if (!value) return question.required ? `Answer "${question.label}".` : null;
	if (question.type === 'choice') {
		return question.options.includes(value) ? null : `Choose an option for "${question.label}".`;
	}
	return value.length <= question.maxLength
		? null
		: `"${question.label}" is too long (up to ${question.maxLength} characters).`;
}

export function parseSignup(
	game: Game,
	form: FormData,
	resolveAccount: (value: string) => Account | null
): { ok: true; input: SignupInput } | { ok: false; errors: SignupErrors } {
	const errors: SignupErrors = {};
	/** Exactly one text value, or nothing. */
	const one = (name: string) => {
		const values = form.getAll(name);
		return values.length === 1 && typeof values[0] === 'string' ? values[0].trim() : '';
	};

	const account = one('account') ? resolveAccount(one('account')) : null;
	if (!account) errors.account = 'Search for your account and pick it from the list.';

	const timeZone = one('time_zone');
	if (!isTimeZone(timeZone)) errors.time_zone = 'Choose your time zone.';

	const bestRole = one('best_role');
	if (!hasRole(game, bestRole)) errors.best_role = 'Choose your main role.';

	const secondRole = one('second_role');
	if (form.getAll('second_role').length > 1 || (secondRole && !hasRole(game, secondRole))) {
		errors.second_role = 'Choose one second role from the list, or None.';
	} else if (secondRole && secondRole === bestRole) {
		errors.second_role = 'Your second role must be different from your main role.';
	}

	const slots = form
		.getAll('slot')
		.map((value) => (typeof value === 'string' && /^\d{1,3}$/.test(value) ? Number(value) : -1));
	if (slots.some((slot) => slot < 0 || slot >= SLOT_COUNT)) {
		errors.availability = 'Some of the times could not be read. Reload the page and try again.';
	} else if (!slots.length) {
		errors.availability = 'Pick at least one hour you can play.';
	}

	const answers: Record<string, string> = {};
	for (const question of game.questions) {
		const value = one(`q_${question.key}`);
		const problem = questionProblem(question, value);
		if (problem) errors[`q_${question.key}`] = problem;
		else if (value) answers[question.key] = value;
	}

	if (!account || Object.keys(errors).length) return { ok: false, errors };
	return {
		ok: true,
		input: {
			account,
			timeZone,
			bestRole,
			secondRole: secondRole || null,
			availability: slotsToBlocks(slots),
			answers
		}
	};
}

/** Labels of what a saved profile no longer answers, for example after the form changed. */
export function missingFields(game: Game, saved: SavedAnswers | null): string[] {
	if (!saved) return [];
	const { fields } = game;
	const checks: [absent: boolean, label: string][] = [
		[!saved.accountUid || !saved.accountName, game.account.label],
		[!isTimeZone(saved.timeZone), fields.time_zone.label],
		[!hasRole(game, saved.bestRole), fields.best_role.label],
		[!!saved.secondRole && !hasRole(game, saved.secondRole), fields.second_role.label],
		[!saved.availability.length, fields.availability.label]
	];
	for (const question of game.questions) {
		const problem = questionProblem(question, saved.answers[question.key] ?? '');
		checks.push([problem !== null, question.label]);
	}
	return checks.filter(([absent]) => absent).map(([, label]) => label);
}
