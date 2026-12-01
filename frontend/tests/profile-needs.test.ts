import assert from 'node:assert/strict';
import test from 'node:test';
import type { SkySlot } from '../src/lib/types.ts';
import { completedWindows, goldCells, lineupNeeds } from '../src/profile/needs.ts';

const at = (iso: string) => Date.parse(iso) / 1000;
const cell = (day: number, hour: number) => day * 24 + hour - 6;
const slot = (iso: string, others: [number, number, number] = [2, 2, 1], extra: Partial<SkySlot> = {}): SkySlot => ({
  start: at(iso), others, me: false, filled: 0, confirmed: false, joined: false, ...extra
});
const team = (...slots: SkySlot[]) => ({ sky: { slots } });

// 5 December 2026 is a Saturday.
const evening = team(
  slot('2026-12-05T20:00:00Z'),
  slot('2026-12-05T20:30:00Z'),
  slot('2026-12-05T21:00:00Z')
);

test('counts starts half an hour apart as one full-team time', () => {
  const needs = lineupNeeds([evening], 'strategist', 'UTC');
  assert.equal(completedWindows(needs, new Set([cell(5, 20), cell(5, 21), cell(5, 22)])), 1);
});

test('counts a time only when every hour of the scrim is chosen', () => {
  const needs = lineupNeeds([evening], 'strategist', 'UTC');
  assert.equal(completedWindows(needs, new Set()), 0);
  assert.equal(completedWindows(needs, new Set([cell(5, 20)])), 0);
  assert.equal(completedWindows(needs, new Set([cell(5, 20), cell(5, 21)])), 1);
});

test('keeps separate evenings apart and leaves out times that need someone else', () => {
  const needs = lineupNeeds([team(
    slot('2026-12-05T20:00:00Z'),
    slot('2026-12-06T20:00:00Z'),
    slot('2026-12-07T20:00:00Z', [1, 2, 1]),
    slot('2026-12-08T20:00:00Z', [2, 2, 2]),
    slot('2026-12-09T20:00:00Z', [2, 2, 1], { confirmed: true })
  )], 'strategist', 'UTC');
  const week = new Set([0, 1, 2, 3, 4, 5, 6].flatMap((day) => [cell(day, 20), cell(day, 21)]));
  assert.equal(completedWindows(needs, week), 2);
});

test('counts each team’s full-team times on their own', () => {
  const needs = lineupNeeds([evening, evening], 'strategist', 'UTC');
  assert.equal(completedWindows(needs, new Set([cell(5, 20), cell(5, 21), cell(5, 22)])), 2);
});

test('reads the hours on the player’s own clock', () => {
  const needs = lineupNeeds([team(slot('2026-12-06T01:00:00Z'))], 'strategist', 'America/New_York');
  assert.equal(completedWindows(needs, new Set([cell(5, 20), cell(5, 21)])), 1);
});

test('marks the hours any of the player’s teams needs them', () => {
  const other = team(slot('2026-12-06T18:00:00Z'));
  assert.deepEqual(
    goldCells([team(slot('2026-12-05T20:00:00Z')), other], 'strategist', 'UTC'),
    new Set([cell(5, 20), cell(5, 21), cell(6, 18), cell(6, 19)])
  );
});

test('has nothing to say before a role and a time zone are chosen', () => {
  assert.deepEqual(goldCells([evening], '', 'UTC'), new Set());
  assert.deepEqual(goldCells([evening], 'strategist', ''), new Set());
  assert.deepEqual(lineupNeeds([evening], '', 'UTC'), []);
  assert.deepEqual(lineupNeeds([evening], 'strategist', 'Not/AZone'), []);
  assert.deepEqual(lineupNeeds([evening], 'healer', 'UTC'), []);
});
