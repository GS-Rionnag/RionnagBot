/** Time zone, quick fill and the painter, with the week in words beside them. */
import { motion } from 'motion/react';
import type { Role } from '../lib/types.ts';
import { CheckIcon } from '../ui/icons.tsx';
import type { Draft } from './draft.ts';
import { fitsScrim } from './hours.ts';
import { HourPainter } from './HourPainter.tsx';
import { QuickFill } from './QuickFill.tsx';
import { WeekSummary } from './WeekSummary.tsx';
import { ZonePicker } from './ZonePicker.tsx';

export function HoursStep({ draft, zones, saved, notice, gold, role, goldText, onZone, onSlots }: {
  draft: Draft;
  zones: readonly string[];
  saved: boolean;
  /** What was added from a suggestion on the scrim board. */
  notice: string | null;
  gold: ReadonlySet<number>;
  role: Role | null;
  goldText: string;
  onZone: (zone: string) => void;
  onSlots: (slots: ReadonlySet<number>) => void;
}) {
  return <div className="stack">
    {notice && <motion.p className="notice pf-added" role="status"
      initial={{ opacity: 0, scale: .96 }} animate={{ opacity: 1, scale: 1 }}>
      <CheckIcon /><span>{notice}</span>
    </motion.p>}
    <ZonePicker zone={draft.zone} zones={zones} saved={saved} onChange={onZone} />
    <div className="pf-hours">
      <div className="stack">
        <QuickFill slots={draft.slots} onChange={onSlots} />
        <HourPainter slots={draft.slots} gold={gold} role={role} goldText={goldText} onChange={onSlots} />
        {draft.slots.size > 0 && !fitsScrim(draft.slots) && <p className="notice">
          Scrims last two hours. Add a longer stretch to see matching times.
        </p>}
        <p className="small muted">Your teammates can see when a practice fits your usual hours.</p>
      </div>
      <aside className="card pf-aside" aria-label="Your week">
        <WeekSummary slots={draft.slots} zone={draft.zone} />
      </aside>
    </div>
  </div>;
}
