/** A time as a message to paste into Discord, which shows `<t:…>` in each reader's zone. */
import { ROLE_LABELS } from '../../../app/src/lib/scrims.ts';
import type { Role } from './types.ts';

/** Team names are the server's own: they must not format the message or mention anyone. */
// A zero-width space (8203) after each @ stops it from naming anyone.
const BREAK = String.fromCharCode(8203);
const plain = (text: string) =>
  text.replace(/[\\*_~`|>]/g, '\\$&').replaceAll('@', `@${BREAK}`);

function needed(needs: readonly Role[]) {
  const counts = new Map<Role, number>();
  for (const role of needs) counts.set(role, (counts.get(role) ?? 0) + 1);
  return [...counts].map(([role, count]) => `${count} ${ROLE_LABELS[role]}${count > 1 ? 's' : ''}`).join(', ');
}

export function discordMessage(time: {
  team: string; start: number; filled: number; needs: readonly Role[]; link: string;
}) {
  const state = time.needs.length ? `Need ${needed(time.needs)}.` : 'Full lineup.';
  return `**${plain(time.team)} scrim** <t:${time.start}:F> (<t:${time.start}:R>)\n` +
    `${time.filled}/6 in. ${state}\n${time.link}`;
}
