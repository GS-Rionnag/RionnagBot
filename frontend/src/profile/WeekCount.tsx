/** A live count of what the chosen hours do for the player's teams. */
import { AnimatePresence, motion } from 'motion/react';
import { hoursText } from './WeekSummary.tsx';

/** A number that rolls to its new value. */
function Ticker({ value }: { value: number }) {
  return <span className="pf-ticker">
    <AnimatePresence initial={false} mode="popLayout">
      <motion.span key={value} initial={{ y: '80%', opacity: 0 }} animate={{ y: 0, opacity: 1 }}
        exit={{ y: '-80%', opacity: 0 }} transition={{ type: 'spring', stiffness: 420, damping: 30 }}>
        {value}
      </motion.span>
    </AnimatePresence>
  </span>;
}

export interface Count {
  /** Chosen hours. */
  hours: number;
  /** Full-team times those hours would complete, or null when no team or role to compare with. */
  full: number | null;
  /** Whether any time is only missing this player. */
  needed: boolean;
  roleLabel: string;
}

export function WeekCount({ hours, full, needed, roleLabel }: Count) {
  const times = full === 1 ? 'time' : 'times';
  const text = full === null ? `${hoursText(hours)} chosen.`
    : full > 0 ? `Your hours complete ${full} full-team ${times} in the next two weeks.`
      : needed ? 'No full team yet. Fill a gold stretch to complete one.'
        : `No time is only missing a ${roleLabel} right now.`;
  return <div className="pf-count" data-lit={Boolean(full) || undefined}>
    <span aria-hidden="true"><Ticker value={full === null ? hours : full} /></span>
    <span className="pf-count-words" aria-hidden="true">
      {full === null ? `${hours === 1 ? 'hour' : 'hours'} a week`
        : full > 0 ? `full-team ${times} completed in the next two weeks` : text}
      {full !== null && <small>{hoursText(hours)}</small>}
    </span>
    <span className="visually-hidden" role="status">{text}</span>
  </div>;
}
