import assert from 'node:assert/strict';
import test from 'node:test';
import { replaceHours, localRedirect } from '../src/model.ts';

test('changing one evening preserves other days and supports overnight hours', () => {
  assert.deepEqual([...replaceHours(new Set([0, 24]), [1], 23, 26)], [0, 41, 42, 43]);
});

test('rejects cross-origin and protocol-relative navigation from API responses', () => {
  assert.equal(localRedirect('/team/example/scrims#team-scrims'), '/team/example/scrims#team-scrims');
  assert.equal(localRedirect('//example.com'), null);
  assert.equal(localRedirect('/\\example.com'), null);
});
