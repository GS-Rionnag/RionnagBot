/** What would unlock more scrims: the viewer's own missing hours, and the role most often short. */
import { motion } from 'motion/react';
import { Link } from 'react-router';
import { ROLE_LABELS, SCRIM_ROLES, SESSION_SECONDS } from '../../../app/src/lib/scrims.ts';
import { clock, dayLabel, localDate } from '../lib/format.ts';
import { bottleneck, nudges } from '../lib/sky.ts';
import { coveringSlots } from '../lib/week.ts';
import type { Role, Sky } from '../lib/types.ts';
import { PlusIcon, RoleGlyph } from '../ui/icons.tsx';

const LIMIT = 3;

export function Insights({ sky, zone, game, guild, onSee }: {
  sky: Sky; zone: string; game: string; guild: string; onSee: (start: number) => void;
}) {
  const wanted = nudges(sky.slots, sky.viewer);
  const short = bottleneck(sky.slots, sky.viewer);
  const roster: [Role, number][] = SCRIM_ROLES.map((role) => [role, sky.roster[role]]);
  const hours = (first: number, last: number) => {
    const slots = new Set<number>();
    for (let start = first; start <= last; start += 1800) for (const slot of coveringSlots(start, zone)) slots.add(slot);
    return [...slots].sort((a, b) => a - b).join(',');
  };
  return <div className="insights">
    {wanted.length > 0 && <section className="card insight-wanted" aria-labelledby="wanted">
      <h2 id="wanted">You’d complete these</h2>
      <p className="muted">Everyone else needed is free. Only your {ROLE_LABELS[sky.viewer!]} is missing.</p>
      <ul>
        {wanted.slice(0, LIMIT).map((window, index) => <motion.li key={window.first}
          initial={{ opacity: 0, x: -14 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: .1 + index * .07 }}>
          <button type="button" className="wanted-when" onClick={() => onSee(window.first)}>
            <strong>{dayLabel(localDate(window.first, zone))}</strong>
            <span>{clock(window.first, zone)} to {clock(window.last + SESSION_SECONDS, zone)}</span>
          </button>
          <Link className="btn btn-small" to={`/profile/${game}?edit=hours&team=${guild}&add=${hours(window.first, window.last)}`}
            aria-label={`Add ${dayLabel(localDate(window.first, zone), 'long')} ${clock(window.first, zone)} to my weekly hours`}>
            <PlusIcon />Add hours
          </Link>
        </motion.li>)}
      </ul>
      {wanted.length > LIMIT && <p className="muted small">And {wanted.length - LIMIT} more in the next two weeks.</p>}
    </section>}
    <section className="card" aria-labelledby="roster">
      <h2 id="roster">Your sky</h2>
      <ul className="roster-bars">
        {roster.map(([role, count]) => <li key={role} data-role={role}>
          <span><RoleGlyph role={role} />{ROLE_LABELS[role]}</span>
          <span className="bar" aria-hidden="true">
            <motion.i initial={{ scaleX: 0 }} animate={{ scaleX: Math.min(1, count / 4) }} transition={{ type: 'spring', stiffness: 160, damping: 22 }} />
          </span>
          <strong>{count}<span className="visually-hidden"> {count === 1 ? 'player' : 'players'} with this main role</span></strong>
        </li>)}
      </ul>
      <p className="muted">
        {short
          ? <>You’re most often one <strong>{ROLE_LABELS[short.role]}</strong> short. Another would complete a lineup in {short.windows} more {short.windows === 1 ? 'stretch' : 'stretches'} of time.</>
          : roster.some(([, count]) => count < 2)
            ? 'A full team needs two main players of every role.'
            : 'No time is exactly one player short right now.'}
      </p>
    </section>
  </div>;
}
