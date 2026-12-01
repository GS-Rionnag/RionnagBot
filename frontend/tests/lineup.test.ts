import assert from 'node:assert/strict';
import test from 'node:test';
import { seats } from '../src/lib/lineup.ts';
import { discordMessage } from '../src/lib/discord.ts';

test('seats the named players in six fixed places, two per role', () => {
  const result = seats([
    { name: 'Sol', role: 'strategist', self: false },
    { name: 'Moss', role: 'vanguard', self: true },
    { name: 'Kite', role: 'duelist', self: false },
    { name: 'Rowan', role: 'vanguard', self: false }
  ]);
  assert.deepEqual(result.map((seat) => [seat.role, seat.player?.name ?? null]), [
    ['vanguard', 'Moss'], ['vanguard', 'Rowan'],
    ['duelist', 'Kite'], ['duelist', null],
    ['strategist', 'Sol'], ['strategist', null]
  ]);
});

test('shows who could play as unnamed players where only counts are known', () => {
  const result = seats([], [3, 1, 0]);
  assert.deepEqual(result.map((seat) => seat.state), ['free', 'free', 'free', 'open', 'open', 'open']);
});

test('prefers joined players over free ones', () => {
  const result = seats([{ name: 'Moss', role: 'vanguard', self: false }], [2, 0, 0]);
  assert.deepEqual(result.slice(0, 2).map((seat) => seat.state), ['joined', 'free']);
});

test('writes a Discord message that shows the time in each reader’s zone', () => {
  const message = discordMessage({
    team: 'Northstar', start: 1_796_000_000, filled: 5, needs: ['strategist'],
    link: 'https://esports.example/team/1/scrims?at=1796000000'
  });
  assert.equal(message,
    '**Northstar scrim** <t:1796000000:F> (<t:1796000000:R>)\n' +
    '5/6 in. Need 1 Strategist.\nhttps://esports.example/team/1/scrims?at=1796000000');
  assert.match(discordMessage({ team: 'N', start: 1, filled: 6, needs: [], link: 'x' }), /6\/6 in\. Full lineup\./);
  assert.match(
    discordMessage({ team: 'N', start: 1, filled: 2, needs: ['duelist', 'duelist', 'vanguard'], link: 'x' }),
    /Need 2 Duelists, 1 Vanguard\./
  );
});

test('keeps a team name from pinging or formatting in Discord', () => {
  assert.match(discordMessage({ team: '@everyone **x**', start: 1, filled: 0, needs: [], link: 'x' }),
    /^\*\*@​everyone \\\*\\\*x\\\*\\\* scrim\*\*/);
});
