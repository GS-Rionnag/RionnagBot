import { test } from 'node:test';
import assert from 'node:assert/strict';
import { follow, json, RequestError } from '../src/api.ts';

test('shows the server-provided error for a rejected API request', async () => {
  const original = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({ error: 'Only managers can do that.' }), {
    status: 403, headers: { 'content-type': 'application/json' }
  });
  try {
    await assert.rejects(json('/api/v1/site/team/1/settings'), (error: unknown) =>
      error instanceof RequestError && error.status === 403 && error.message === 'Only managers can do that.');
  } finally {
    globalThis.fetch = original;
  }
});

test('refreshes server state when an action redirects to the same anchored document', (context) => {
  const assign = context.mock.fn();
  const reload = context.mock.fn();
  const replaceState = context.mock.fn();
  Object.defineProperty(globalThis, 'window', {
    configurable: true,
    value: {
      location: { href: 'https://fixture.invalid/team/123/scrims?at=42#slot-42', assign, reload },
      history: { replaceState }
    }
  });
  try {
    follow('/team/123/scrims?at=42#slot-42');
    assert.equal(reload.mock.callCount(), 1);
    assert.equal(assign.mock.callCount(), 0);
    follow('/team/123/scrims?at=42#team-scrims');
    assert.deepEqual(replaceState.mock.calls[0].arguments, [null, '', '/team/123/scrims?at=42#team-scrims']);
  } finally {
    Reflect.deleteProperty(globalThis, 'window');
  }
});
