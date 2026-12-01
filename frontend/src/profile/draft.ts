/**
 * The profile being edited. It lives only in memory: nothing is saved until the player says so,
 * and then the whole profile is sent at once.
 */
import { isTimeZone } from '../../../app/src/lib/time.ts';
import type { ProfilePage } from '../lib/types.ts';

export type Game = ProfilePage['game'];
export type Saved = NonNullable<ProfilePage['saved']>;
export type Section = 'account' | 'role' | 'hours' | 'details';
export type View = Section | 'overview';
/** Keyed by form field, as the server answers. */
export type Errors = Partial<Record<string, string>>;

export interface Draft {
  /** What is sent as `account`: nothing, 'keep' for the saved one, or a search result's token. */
  account: string;
  accountName: string;
  accountUid: string;
  best: string;
  second: string;
  zone: string;
  slots: ReadonlySet<number>;
  answers: Readonly<Record<string, string>>;
}

const offers = (game: Game, role: string) => game.roles.some(({ key }) => key === role);

export function initialDraft(game: Game, saved: Saved | null, deviceZone: string): Draft {
  const best = saved && offers(game, saved.bestRole) ? saved.bestRole : '';
  const second = saved?.secondRole && saved.secondRole !== best && offers(game, saved.secondRole)
    ? saved.secondRole : '';
  return {
    account: saved?.account ? 'keep' : '',
    accountName: saved?.account?.name ?? '',
    accountUid: saved?.account?.uid ?? '',
    best,
    second,
    zone: [saved?.timeZone, deviceZone].find((zone) => zone && isTimeZone(zone)) ?? '',
    slots: new Set(saved?.slots ?? []),
    answers: { ...saved?.answers }
  };
}

export const stepsFor = (game: Game): Section[] =>
  game.questions.length ? ['account', 'role', 'hours', 'details'] : ['account', 'role', 'hours'];

/** What the editor opens on. `suggested` is true when the address carries hours to add. */
export function firstView(saved: boolean, edit: string | null, steps: readonly Section[], suggested: boolean): View {
  if (!saved) return 'account';
  return steps.find((step) => step === edit) ?? (suggested ? 'hours' : 'overview');
}

export function isDirty(base: Draft, draft: Draft) {
  const keys = new Set([...Object.keys(base.answers), ...Object.keys(draft.answers)]);
  return (['account', 'best', 'second', 'zone'] as const).some((key) => base[key] !== draft[key]) ||
    base.slots.size !== draft.slots.size || [...draft.slots].some((cell) => !base.slots.has(cell)) ||
    [...keys].some((key) => (base.answers[key] ?? '') !== (draft.answers[key] ?? ''));
}

/** A second role that matches the new main role is cleared. */
export function chooseMain(draft: Draft, role: string) {
  const cleared = draft.second === role;
  return { draft: { ...draft, best: role, second: cleared ? '' : draft.second }, cleared };
}

export function validate(game: Game, draft: Draft, step: Section): Errors {
  const errors: Errors = {};
  if (step === 'account' && !draft.account) errors.account = 'Choose your account to continue.';
  if (step === 'role' && !offers(game, draft.best)) errors.best_role = 'Choose your main role to continue.';
  if (step === 'hours') {
    if (!isTimeZone(draft.zone)) errors.time_zone = 'Choose your time zone.';
    if (!draft.slots.size) errors.availability = 'Choose at least one hour to continue.';
  }
  if (step === 'details') {
    for (const { key, label, type, options, required, maxLength } of game.questions) {
      const value = (draft.answers[key] ?? '').trim();
      if (!value) {
        if (required) errors[`q_${key}`] = `Answer "${label}".`;
      } else if (type === 'choice') {
        if (!options.includes(value)) errors[`q_${key}`] = `Choose an option for "${label}".`;
      } else if (value.length > maxLength) {
        errors[`q_${key}`] = `"${label}" is too long (up to ${maxLength} characters).`;
      }
    }
  }
  return errors;
}

/** The first step that would stop a save. */
export function firstProblem(game: Game, draft: Draft) {
  for (const step of stepsFor(game)) {
    const errors = validate(game, draft, step);
    if (Object.keys(errors).length) return { step, errors };
  }
  return null;
}

const stepOf = (field: string): Section | null =>
  field === 'account' ? 'account'
    : field === 'best_role' || field === 'second_role' ? 'role'
      : field === 'time_zone' || field === 'availability' ? 'hours'
        : field.startsWith('q_') ? 'details' : null;

/** The earliest step a refusal is about, or null when it is about none of them. */
export const stepForErrors = (errors: Errors, steps: readonly Section[]) =>
  steps.find((step) => Object.keys(errors).some((field) => stepOf(field) === step)) ?? null;

/** The messages one view shows: its own fields', and any about the form as a whole. */
export const errorsFor = (errors: Errors, view: View): string[] => Object.entries(errors)
  .filter(([field]) => field === 'form' || stepOf(field) === view)
  .flatMap(([, message]) => message ?? []);

export function profileForm(game: Game, draft: Draft, returnTeam: string | null) {
  const form = new FormData();
  form.set('account', draft.account);
  form.set('best_role', draft.best);
  form.set('second_role', draft.second);
  form.set('time_zone', draft.zone);
  if (returnTeam) form.set('return_team', returnTeam);
  for (const cell of [...draft.slots].sort((a, b) => a - b)) form.append('slot', String(cell));
  for (const { key } of game.questions) form.set(`q_${key}`, draft.answers[key] ?? '');
  return form;
}

interface Place {
  pathname: string;
  search: string;
}

/** Whether going from `current` to `next` would throw the draft away without the player meaning to. */
export const leavesEditor = (dirty: boolean, current: Place, next: Place) =>
  dirty && current.pathname !== next.pathname &&
  // The server sends a successful save on with this mark.
  new URLSearchParams(next.search).get('saved') !== 'profile';
