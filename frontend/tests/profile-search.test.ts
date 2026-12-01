import assert from 'node:assert/strict';
import test from 'node:test';
import { searchAccounts, searchSummary } from '../src/profile/search.ts';
import { searchZones } from '../src/profile/zones.ts';

const answer = (status: number, body: unknown) =>
  async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
const signal = new AbortController().signal;
const player = { uid: '42', name: 'Sol', token: 'signed' };

test('asks for accounts by name and returns the matches', async () => {
  let sent: [string, RequestInit] | null = null;
  const result = await searchAccounts('  Sol  ', signal, async (url, init) => {
    sent = [url, init];
    return new Response(JSON.stringify({ players: [player] }));
  });
  assert.deepEqual(result, { players: [player] });
  const [url, init] = sent! as [string, RequestInit];
  assert.equal(url, '/api/rivals-search');
  assert.equal(init.method, 'POST');
  assert.equal(init.body, '{"username":"Sol"}');
  assert.equal(new Headers(init.headers).get('content-type'), 'application/json');
});

test('passes on the server’s explanation when it refuses', async () => {
  for (const status of [400, 403, 429, 503]) {
    assert.deepEqual(
      await searchAccounts('Sol', signal, answer(status, { message: `No ${status}` })),
      { message: `No ${status}` }
    );
  }
});

test('explains an answer it cannot read, or none at all', async () => {
  const fallback = { message: 'Couldn’t search for accounts. Check your connection and try again.' };
  assert.deepEqual(await searchAccounts('Sol', signal, answer(502, '<html>')), fallback);
  assert.deepEqual(await searchAccounts('Sol', signal, answer(200, { nonsense: true })), fallback);
  assert.deepEqual(await searchAccounts('Sol', signal, async () => { throw new TypeError('offline'); }), fallback);
});

test('lets a replaced search stay silent', async () => {
  const controller = new AbortController();
  controller.abort();
  assert.equal(await searchAccounts('Sol', controller.signal, async () => { throw new Error('aborted'); }), null);
});

test('sums up a search in one sentence', () => {
  assert.equal(searchSummary(0), 'No matching accounts. Check the spelling or try part of the name.');
  assert.equal(searchSummary(1), '1 account found. Pick yours below.');
  assert.equal(searchSummary(3), '3 accounts found. Pick yours below.');
});

const ZONES = ['UTC', 'Africa/Cairo', 'America/Argentina/Buenos_Aires', 'America/Chicago', 'America/New_York', 'Europe/London'];

test('lists the common time zones first, by the names people use', () => {
  const { found, more } = searchZones(ZONES, '', 4);
  assert.deepEqual(found.map(({ zone }) => zone), ['America/New_York', 'America/Chicago', 'Europe/London', 'UTC']);
  assert.equal(found[0].label, 'US Eastern (New York)');
  assert.equal(more, 2);
});

test('finds a time zone by any part of its name', () => {
  const names = (query: string) => searchZones(ZONES, query, 10).found.map(({ zone }) => zone);
  assert.deepEqual(names('buenos air'), ['America/Argentina/Buenos_Aires']);
  assert.deepEqual(names('eastern'), ['America/New_York']);
  assert.deepEqual(names('  new_york '), ['America/New_York']);
  assert.deepEqual(names('america chicago'), ['America/Chicago']);
  assert.deepEqual(names('mars'), []);
});
