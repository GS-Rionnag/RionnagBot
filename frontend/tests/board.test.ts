import assert from 'node:assert/strict';
import test from 'node:test';
import { EMPTY_FILTERS } from '../../app/src/lib/board-filters.ts';
import { boardQuery, filterFields, freeCounts, headline, pipeline, stepFrom } from '../src/board/model.ts';

const choice = (extra: Record<string, unknown> = {}) => ({
  start: 100, confirmed: false, filled: 0, ready: false, joined: false, myRole: null,
  counts: { vanguard: 0, duelist: 0, strategist: 0 },
  mainRoles: { vanguard: 3, duelist: 2, strategist: 2 },
  ...extra
}) as never;

test('keeps the board address short and only about what is chosen', () => {
  assert.equal(boardQuery({ all: false }), '');
  assert.equal(boardQuery({ all: true, day: '2026-11-28' }), '?view=all&day=2026-11-28');
  assert.equal(boardQuery({ all: false, at: 100 }), '?at=100');
});

test('sends only the filters that narrow the list', () => {
  assert.deepEqual(filterFields(EMPTY_FILTERS), []);
  assert.deepEqual(
    filterFields({ ...EMPTY_FILTERS, vacancy: 'duelist', from: 0, teammates: ['a', 'b'], lineup: 'last' }),
    [['lineup_state', 'last'], ['vacancy', 'duelist'], ['from', '0'], ['teammate', 'a'], ['teammate', 'b']]
  );
});

test('counts the further players who could take each role', () => {
  assert.deepEqual(freeCounts(choice(), [
    { name: 'Moss', role: 'vanguard', self: false },
    { name: 'Rowan', role: 'strategist', self: false },
    { name: 'Sol', role: 'strategist', self: false },
    { name: 'Kite', role: 'strategist', self: false }
  ]), [2, 2, 0]);
});

test('tells where a time stands on the way to a scrim', () => {
  const states = (...args: Parameters<typeof pipeline>) => pipeline(...args).map((step) => step.state);
  assert.deepEqual(states(choice({ filled: 3 }), null), ['active', 'waiting', 'waiting']);
  assert.deepEqual(states(choice({ filled: 6, ready: true }), null), ['done', 'active', 'waiting']);
  assert.deepEqual(states(choice({ filled: 5, confirmed: true }), null), ['done', 'done', 'done']);
  const ready = { advertNumber: 4, asked: false, paused: false };
  assert.equal(pipeline(choice({ filled: 6, ready: true }), ready)[1].detail, 'On the advert as #4');
  assert.equal(pipeline(choice({ filled: 6, ready: true }), { ...ready, advertNumber: null, asked: true })[1].detail, 'Asked an opponent');
  assert.equal(pipeline(choice({ filled: 6, ready: true }), { ...ready, paused: true })[1].detail, 'Outreach paused');
});

test('words the state of a time plainly', () => {
  assert.equal(headline(choice({ confirmed: true })), 'Confirmed');
  assert.equal(headline(choice({ filled: 6, ready: true })), 'Full lineup');
  assert.equal(headline(choice({ filled: 5 })), 'One seat left');
  assert.equal(headline(choice({ filled: 2 })), '4 seats left');
  assert.equal(headline(choice()), 'Open for players');
});

test('steps between the starts of a day without wrapping', () => {
  const times = [{ start: 1 }, { start: 2 }, { start: 3 }];
  assert.equal(stepFrom(times, 2, 1), 3);
  assert.equal(stepFrom(times, 2, -1), 1);
  assert.equal(stepFrom(times, 3, 1), null);
  assert.equal(stepFrom(times, 9, 1), null);
});
