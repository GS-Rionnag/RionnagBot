import assert from 'node:assert/strict';
import test, { afterEach } from 'node:test';
import { ApiError, get, localPath, submit } from '../src/lib/api.ts';

const real = globalThis.fetch;
afterEach(() => { globalThis.fetch = real; });

function answer(status: number, body: unknown) {
  const calls: { url: string; init?: RequestInit }[] = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  };
  return calls;
}

const rejectedWith = (status: number, message: string) => (error: unknown) =>
  error instanceof ApiError && error.status === status && error.message === message;

test('gives the server’s words for a refused read', async () => {
  answer(403, { error: 'Only the team’s Managers can do that.' });
  await assert.rejects(get('/api/v1/site/team/1/settings'), rejectedWith(403, 'Only the team’s Managers can do that.'));
  answer(401, { message: 'Sign in to view team scrims.' });
  await assert.rejects(get('/api/v1/teams/1/sky'), rejectedWith(401, 'Sign in to view team scrims.'));
});

test('explains an answer that is not data', async () => {
  answer(502, 'API unavailable');
  await assert.rejects(get('/api/v1/site'), rejectedWith(502, 'RIONNAG didn’t answer. Try again in a moment.'));
});

test('sends a named action as form data and reports where to go next', async () => {
  const calls = answer(200, { redirect: '/account?left=1' });
  assert.deepEqual(await submit('/api/v1/site/account', { guild: '1' }, 'leave'), { redirect: '/account?left=1' });
  assert.equal(calls[0].url, '/api/v1/site/account?action=leave');
  assert.equal(calls[0].init?.method, 'POST');
  assert.equal((calls[0].init?.body as FormData).get('guild'), '1');
});

test('hands back what was wrong with a form', async () => {
  answer(400, { data: { errors: { account: 'Choose your account.' } } });
  assert.deepEqual(await submit('/api/v1/site/profile/x', new FormData()), {
    data: { errors: { account: 'Choose your account.' } }, failed: true
  });
  answer(200, { data: { receipt: 'You left.' } });
  assert.deepEqual(await submit('/api/v1/teams/1/scrims', new FormData()), {
    data: { receipt: 'You left.' }, failed: false
  });
});

test('throws when an action fails without an explanation to show', async () => {
  answer(500, { error: 'Something went wrong. Please try again.' });
  await assert.rejects(submit('/x', {}), rejectedWith(500, 'Something went wrong. Please try again.'));
});

test('follows only paths on this site', async () => {
  assert.equal(localPath('/team/1/scrims#team-scrims'), '/team/1/scrims#team-scrims');
  for (const value of ['//example.com', '/\\example.com', 'https://example.com', 'javascript:alert(1)']) {
    assert.equal(localPath(value), null, value);
  }
  answer(200, { redirect: '//evil.example' });
  await assert.rejects(submit('/x', {}), ApiError);
});
