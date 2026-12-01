/** The chosen week in words, with a ribbon for each day running from 6 AM to 6 AM. */
import { motion } from 'motion/react';
import { DAY_NAMES, describeWeek, slotsToBlocks } from '../../../app/src/lib/availability.ts';
import { zoneLabel } from '../../../app/src/lib/time.ts';
import { FIRST_HOUR, weekRuns } from './hours.ts';

export const hoursText = (count: number) => `${count} ${count === 1 ? 'hour' : 'hours'} a week`;

const percent = (hours: number) => `${(hours / 24) * 100}%`;

export function WeekSummary({ slots, zone }: { slots: ReadonlySet<number>; zone: string }) {
  const words = new Map(describeWeek(slotsToBlocks(slots)).map(({ day, ranges }) => [day, ranges.join(', ')]));
  const runs = weekRuns(slots);
  return <div className="pf-week">
    <h2>Your week</h2>
    <p className="small muted">{hoursText(slots.size)}{zone && ` · ${zoneLabel(zone)}`}</p>
    <ul>
      {DAY_NAMES.map((name, day) => <li key={name}>
        <span className="pf-week-day">
          <span aria-hidden="true">{name.slice(0, 3)}</span><span className="visually-hidden">{name}</span>
        </span>
        <span className="pf-ribbon" aria-hidden="true">
          {runs[day].map(({ from, until }) => <motion.span key={from}
            initial={{ opacity: 0, scaleY: .2 }} animate={{ opacity: 1, scaleY: 1 }}
            style={{ left: percent(from - FIRST_HOUR), width: percent(until - from) }} />)}
        </span>
        <span className={words.has(day) ? 'pf-week-words' : 'pf-week-words muted'}>{words.get(day) ?? 'No hours'}</span>
      </li>)}
    </ul>
  </div>;
}
