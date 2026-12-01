/**
 * Two ways to narrow the times: only those that still need the viewer's own role (a player has
 * one main role, so there is nothing else to choose), and only those where chosen teammates
 * could play or have joined. Both apply as soon as they are chosen.
 */
import { motion } from 'motion/react';
import { EMPTY_FILTERS, hasFilters } from '../../../app/src/lib/board-filters.ts';
import { ROLE_LABELS } from '../../../app/src/lib/scrims.ts';
import type { Board, BoardFilters, Role } from '../lib/types.ts';
import { RoleGlyph } from '../ui/icons.tsx';

export function Filters({ filters, teammates, role, busy, onApply }: {
  filters: BoardFilters;
  teammates: Board['teammates'];
  /** The viewer's main role, if they have a profile. */
  role: Role | null;
  busy: boolean;
  onApply: (filters: BoardFilters) => void;
}) {
  const chosen = new Set(filters.teammates);
  const toggle = (value: string) => {
    const next = new Set(chosen);
    if (next.has(value)) next.delete(value);
    else next.add(value);
    onApply({ ...filters, teammates: [...next] });
  };
  if (!role && !teammates.length) return null;
  return <div className="filters">
    {teammates.length > 0 && <fieldset className="filter-group">
      <legend>Play with</legend>
      <p className="muted small">Pick one or more teammates. Times show where all of them could play or have joined.</p>
      <div className="pick-row">
        {teammates.map((member) => <label key={member.value} className="pick">
          <input type="checkbox" checked={chosen.has(member.value)} disabled={busy} onChange={() => toggle(member.value)} />
          {member.label}
        </label>)}
      </div>
    </fieldset>}
    {role && <div className="pick-row">
      <label className="pick" data-role={role}>
        <input type="checkbox" checked={filters.vacancy === role} disabled={busy}
          onChange={(event) => onApply({ ...filters, vacancy: event.target.checked ? role : '' })} />
        <RoleGlyph role={role} />Only times that need a {ROLE_LABELS[role]}
      </label>
      {hasFilters(filters) && <motion.button type="button" className="btn-quiet" disabled={busy}
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} onClick={() => onApply(EMPTY_FILTERS)}>Clear filters</motion.button>}
    </div>}
    {!role && hasFilters(filters) && <button type="button" className="btn-quiet" disabled={busy} onClick={() => onApply(EMPTY_FILTERS)}>Clear filters</button>}
  </div>;
}
