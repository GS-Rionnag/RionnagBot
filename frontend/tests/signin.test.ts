import assert from 'node:assert/strict';
import test from 'node:test';
import { afterSignIn, popupFeatures, readSignInMessage, signInUrl } from '../src/lib/signin.ts';

const origin = 'https://esports.example';
const popup = {};
const message = (data: unknown, extra: Record<string, unknown> = {}) =>
  ({ origin, source: popup, data, ...extra }) as unknown as MessageEvent;

test('asks the server for a small-window sign-in, carrying only a well-formed invite', () => {
  assert.equal(signInUrl({ popup: true }), '/auth/login?popup=1');
  assert.equal(signInUrl({ invite: 'abcdefghij123456', popup: true }), '/auth/login?invite=abcdefghij123456&popup=1');
  assert.equal(signInUrl({ invite: 'abcdefghij123456' }), '/auth/login?invite=abcdefghij123456');
  assert.equal(signInUrl({ invite: '//evil.example' }), '/auth/login');
});

test('places the window in the middle of the screen it opened from', () => {
  assert.equal(
    popupFeatures({ outerWidth: 1400, outerHeight: 900, screenX: 100, screenY: 50 }),
    'popup=yes,width=520,height=760,left=540,top=120'
  );
  // A small phone screen gets the window it can hold.
  assert.equal(
    popupFeatures({ outerWidth: 390, outerHeight: 700, screenX: 0, screenY: 0 }),
    'popup=yes,width=390,height=700,left=0,top=0'
  );
});

test('trusts only the window it opened, from this site, saying what the app sends', () => {
  assert.deepEqual(readSignInMessage(message({ type: 'rionnag:sign-in', ok: true, invite: 'abcdefghij123456' }), popup, origin),
    { ok: true, invite: 'abcdefghij123456' });
  assert.deepEqual(readSignInMessage(message({ type: 'rionnag:sign-in', ok: false, error: 'denied' }), popup, origin),
    { ok: false, error: 'denied' });
  assert.deepEqual(readSignInMessage(message({ type: 'rionnag:sign-in', ok: true }), popup, origin), { ok: true });
  const bad: [string, unknown][] = [
    ['another site', message({ type: 'rionnag:sign-in', ok: true }, { origin: 'https://evil.example' })],
    ['another window', message({ type: 'rionnag:sign-in', ok: true }, { source: {} })],
    ['another kind', message({ type: 'other', ok: true })],
    ['no data', message(null)]
  ];
  for (const [name, event] of bad) assert.equal(readSignInMessage(event as MessageEvent, popup, origin), null, name);
});

test('only repeats an error the page already words itself', () => {
  assert.deepEqual(readSignInMessage(message({ type: 'rionnag:sign-in', ok: false, error: '<b>x</b>' }), popup, origin),
    { ok: false, error: 'unavailable' });
});

test('goes on to the invite, or home', () => {
  assert.equal(afterSignIn('abcdefghij123456'), '/?invite=abcdefghij123456');
  assert.equal(afterSignIn(undefined), '/dashboard');
  assert.equal(afterSignIn('//evil.example'), '/dashboard');
});
