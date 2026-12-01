import assert from 'node:assert/strict';
import test from 'node:test';
import {
  chooseMain, errorsFor, firstProblem, firstView, initialDraft, isDirty, leavesEditor,
  profileForm, stepForErrors, stepsFor, validate, type Game, type Saved
} from '../src/profile/draft.ts';

const game: Game = {
  key: 'marvel-rivals',
  name: 'Marvel Rivals',
  account: { label: 'Your account', help: '', search: 'rivals' },
  roles: [
    { key: 'vanguard', label: 'Vanguard', hint: 'Tank' },
    { key: 'duelist', label: 'Duelist', hint: 'Damage' },
    { key: 'strategist', label: 'Strategist', hint: 'Support' }
  ],
  fields: {
    time_zone: { label: 'Your time zone', help: '' },
    best_role: { label: 'Your main role', help: '' },
    second_role: { label: 'Second role', help: '' },
    availability: { label: 'When can you play?', help: '' }
  },
  questions: []
};
const asking: Game = {
  ...game,
  questions: [
    { key: 'mic', label: 'Do you have a mic?', help: '', type: 'choice', options: ['Yes', 'No'], required: true, maxLength: 100 },
    { key: 'note', label: 'Anything else?', help: '', type: 'text', options: [], required: false, maxLength: 5 }
  ]
};
const saved: Saved = {
  account: { uid: '42', name: 'Sol' },
  timeZone: 'Europe/London',
  bestRole: 'strategist',
  secondRole: 'duelist',
  answers: { mic: 'Yes' },
  slots: [13, 14]
};
const complete = () => initialDraft(game, saved, 'UTC');

test('adds a details step only when the game asks questions', () => {
  assert.deepEqual(stepsFor(game), ['account', 'role', 'hours']);
  assert.deepEqual(stepsFor(asking), ['account', 'role', 'hours', 'details']);
});

test('starts a new player empty, on the device’s time zone', () => {
  const draft = initialDraft(game, null, 'America/Chicago');
  assert.equal(draft.account, '');
  assert.equal(draft.best, '');
  assert.equal(draft.second, '');
  assert.equal(draft.zone, 'America/Chicago');
  assert.equal(draft.slots.size, 0);
});

test('leaves the time zone unchosen when the device gives none that works', () => {
  assert.equal(initialDraft(game, null, 'Etc/Nowhere').zone, '');
  assert.equal(initialDraft(game, null, '').zone, '');
});

test('starts from the saved profile, whose time zone wins over the device’s', () => {
  const draft = complete();
  assert.equal(draft.account, 'keep');
  assert.equal(draft.accountName, 'Sol');
  assert.equal(draft.accountUid, '42');
  assert.equal(draft.zone, 'Europe/London');
  assert.equal(draft.best, 'strategist');
  assert.equal(draft.second, 'duelist');
  assert.deepEqual([...draft.slots], [13, 14]);
  assert.deepEqual(draft.answers, { mic: 'Yes' });
});

test('drops saved roles the game no longer offers', () => {
  const draft = initialDraft(game, { ...saved, bestRole: 'healer', secondRole: 'healer', account: null }, 'UTC');
  assert.equal(draft.best, '');
  assert.equal(draft.second, '');
  assert.equal(draft.account, '');
});

test('opens a new player at the first step and a saved one on the overview or the asked section', () => {
  const steps = stepsFor(game);
  assert.equal(firstView(false, null, steps, false), 'account');
  assert.equal(firstView(false, null, steps, true), 'account');
  assert.equal(firstView(true, null, steps, false), 'overview');
  assert.equal(firstView(true, 'role', steps, false), 'role');
  assert.equal(firstView(true, 'details', steps, false), 'overview');
  assert.equal(firstView(true, null, steps, true), 'hours');
  assert.equal(firstView(true, 'account', steps, true), 'account');
});

test('sees changes, and sees that undoing them leaves nothing to lose', () => {
  const base = complete();
  assert.equal(isDirty(base, complete()), false);
  assert.equal(isDirty(base, { ...base, slots: new Set([14, 13]) }), false);
  assert.equal(isDirty(base, { ...base, slots: new Set([13]) }), true);
  assert.equal(isDirty(base, { ...base, slots: new Set([13, 15]) }), true);
  assert.equal(isDirty(base, { ...base, zone: 'UTC' }), true);
  assert.equal(isDirty(base, { ...base, best: 'duelist' }), true);
  assert.equal(isDirty(base, { ...base, second: '' }), true);
  assert.equal(isDirty(base, { ...base, account: 'token' }), true);
  assert.equal(isDirty(base, { ...base, answers: { mic: 'Yes', note: '' } }), false);
  assert.equal(isDirty(base, { ...base, answers: { mic: 'No' } }), true);
  assert.equal(isDirty(base, { ...base, answers: {} }), true);
});

test('clears the second role when it becomes the main one', () => {
  const same = chooseMain(complete(), 'duelist');
  assert.equal(same.draft.best, 'duelist');
  assert.equal(same.draft.second, '');
  assert.equal(same.cleared, true);
  const other = chooseMain(complete(), 'vanguard');
  assert.equal(other.draft.second, 'duelist');
  assert.equal(other.cleared, false);
});

test('asks for an account, a main role, a time zone and an hour before moving on', () => {
  const empty = initialDraft(game, null, '');
  assert.deepEqual(Object.keys(validate(game, empty, 'account')), ['account']);
  assert.deepEqual(Object.keys(validate(game, empty, 'role')), ['best_role']);
  assert.deepEqual(Object.keys(validate(game, empty, 'hours')), ['time_zone', 'availability']);
  for (const step of stepsFor(game)) assert.deepEqual(validate(game, complete(), step), {});
});

test('checks required and over-long answers', () => {
  const draft = { ...complete(), answers: { note: 'much too long' } };
  assert.deepEqual(validate(asking, draft, 'details'), {
    q_mic: 'Answer "Do you have a mic?".',
    q_note: '"Anything else?" is too long (up to 5 characters).'
  });
  assert.deepEqual(validate(asking, { ...draft, answers: { mic: 'Maybe' } }, 'details'), {
    q_mic: 'Choose an option for "Do you have a mic?".'
  });
  assert.deepEqual(validate(asking, { ...draft, answers: { mic: 'No' } }, 'details'), {});
});

test('finds the first step that still needs something before saving', () => {
  assert.equal(firstProblem(game, complete()), null);
  const gaps = { ...complete(), best: '', slots: new Set<number>() };
  assert.deepEqual(firstProblem(game, gaps), { step: 'role', errors: { best_role: 'Choose your main role to continue.' } });
});

test('goes to the step a refused save is about', () => {
  const steps = stepsFor(asking);
  assert.equal(stepForErrors({ q_mic: 'x', availability: 'x' }, steps), 'hours');
  assert.equal(stepForErrors({ time_zone: 'x' }, steps), 'hours');
  assert.equal(stepForErrors({ second_role: 'x' }, steps), 'role');
  assert.equal(stepForErrors({ best_role: 'x', account: 'x' }, steps), 'account');
  assert.equal(stepForErrors({ q_mic: 'x' }, steps), 'details');
  assert.equal(stepForErrors({ form: 'x' }, steps), null);
  assert.equal(stepForErrors({ q_mic: 'x' }, stepsFor(game)), null);
});

test('shows each step its own problems, and general ones everywhere', () => {
  const errors = { account: 'a', best_role: 'b', availability: 'c', q_mic: 'd', form: 'e' };
  assert.deepEqual(errorsFor(errors, 'account'), ['a', 'e']);
  assert.deepEqual(errorsFor(errors, 'role'), ['b', 'e']);
  assert.deepEqual(errorsFor(errors, 'hours'), ['c', 'e']);
  assert.deepEqual(errorsFor(errors, 'details'), ['d', 'e']);
  assert.deepEqual(errorsFor(errors, 'overview'), ['e']);
});

test('sends the whole profile in the fields the server reads', () => {
  const draft = { ...initialDraft(asking, saved, 'UTC'), slots: new Set([14, 13]) };
  const form = profileForm(asking, draft, '9001');
  assert.deepEqual([...form.entries()], [
    ['account', 'keep'], ['best_role', 'strategist'], ['second_role', 'duelist'],
    ['time_zone', 'Europe/London'], ['return_team', '9001'], ['slot', '13'], ['slot', '14'],
    ['q_mic', 'Yes'], ['q_note', '']
  ]);
  assert.equal(profileForm(game, draft, null).has('return_team'), false);
});

test('warns before leaving with changes, but not for the redirect after saving', () => {
  const here = { pathname: '/profile/marvel-rivals', search: '' };
  const home = { pathname: '/dashboard', search: '' };
  assert.equal(leavesEditor(true, here, home), true);
  assert.equal(leavesEditor(false, here, home), false);
  assert.equal(leavesEditor(true, here, { pathname: here.pathname, search: '?edit=hours' }), false);
  assert.equal(leavesEditor(true, here, { pathname: '/dashboard', search: '?saved=profile' }), false);
  assert.equal(leavesEditor(true, here, { pathname: '/team/9001/scrims', search: '?saved=profile' }), false);
});
