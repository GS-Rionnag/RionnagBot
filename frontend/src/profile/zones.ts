/** Choosing a time zone by the names people use. */
import { COMMON_ZONES, zoneLabel } from '../../../app/src/lib/time.ts';

/** The device's time zone, or nothing: the player then chooses, rather than being given UTC. */
export function deviceZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone ?? '';
  } catch {
    return '';
  }
}

const plain = (text: string) => text.toLowerCase().replace(/[_/()\s]+/g, ' ').trim();

/** Zones whose name holds every word typed, the common ones first. `more` counts the unlisted. */
export function searchZones(zones: readonly string[], query: string, limit: number) {
  const common = COMMON_ZONES.map(([zone]) => zone).filter((zone) => zones.includes(zone));
  const words = plain(query).split(' ').filter(Boolean);
  const matches = [...new Set([...common, ...zones])]
    .map((zone) => ({ zone, label: zoneLabel(zone) }))
    .filter(({ zone, label }) => {
      const name = plain(`${label} ${zone}`);
      return words.every((word) => name.includes(word));
    });
  return { found: matches.slice(0, limit), more: Math.max(0, matches.length - limit) };
}
