import { AnimatePresence, motion } from 'motion/react';
import { useId, useState, type FormEvent } from 'react';
import { EMPTY_FILTERS, hasFilters, LINEUP_STATES, PLAYER_STATES } from '../../../app/src/lib/board-filters.ts';
import { hourLabel } from '../../../app/src/lib/availability.ts';
import { ROLE_LABELS, SCRIM_ROLES } from '../../../app/src/lib/scrims.ts';
import type { Board, BoardFilters, Role } from '../lib/types.ts';
import { RoleGlyph, SlidersIcon } from '../ui/icons.tsx';
import { filterFields } from './model.ts';

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const hourValue = (value: FormDataEntryValue | null) => (value ? Number(value) : null);

export function Filters({ filters, teammates, busy, onApply }: {
  filters: BoardFilters;
  teammates: Board['teammates'];
  busy: boolean;
  onApply: (filters: BoardFilters) => void;
}) {
  const [open, setOpen] = useState(false);
  const panel = useId();
  const count = filterFields(filters).length;

  function apply(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    onApply({
      player: String(form.get('player')) as BoardFilters['player'],
      lineup: String(form.get('lineup')) as BoardFilters['lineup'],
      vacancy: String(form.get('vacancy')) as Role | '',
      from: hourValue(form.get('from')),
      until: hourValue(form.get('until')),
      teammates: form.getAll('teammate').map(String)
    });
  }

  return <div className="filters">
    <div className="row">
      <button type="button" aria-expanded={open} aria-controls={panel} onClick={() => setOpen(!open)}>
        <SlidersIcon />Filters{count > 0 && <span className="count">{count}</span>}
      </button>
      {hasFilters(filters) && <button type="button" className="btn-quiet" disabled={busy} onClick={() => onApply(EMPTY_FILTERS)}>Clear filters</button>}
    </div>
    <AnimatePresence initial={false}>
      {open && <motion.div id={panel} className="filter-panel"
        initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }}
        transition={{ duration: .26, ease: [.22, .8, .24, 1] }}>
        {/* Remounted when filters change, so a cleared filter shows as cleared. */}
        <form className="card stack" key={JSON.stringify(filters)} onSubmit={apply}>
          <fieldset>
            <legend>Still needs a</legend>
            <div className="pick-row">
              {(['', ...SCRIM_ROLES] as const).map((role) => <label key={role || 'any'} className="pick" data-role={role || undefined}>
                <input type="radio" name="vacancy" value={role} defaultChecked={filters.vacancy === role} />
                {role ? <><RoleGlyph role={role} />{ROLE_LABELS[role]}</> : 'Any role'}
              </label>)}
            </div>
          </fieldset>
          <div className="field-grid">
            <label className="field">Starts from<select name="from" defaultValue={filters.from ?? ''}>
              <option value="">Any hour</option>{HOURS.map((hour) => <option key={hour} value={hour}>{hourLabel(hour)}</option>)}
            </select></label>
            <label className="field">Starts before<select name="until" defaultValue={filters.until ?? ''}>
              <option value="">Any hour</option>{HOURS.map((hour) => <option key={hour} value={hour}>{hourLabel(hour)}</option>)}
            </select></label>
            <label className="field">Lineup<select name="lineup" defaultValue={filters.lineup}>
              {Object.entries(LINEUP_STATES).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
            </select></label>
            <label className="field">Player status<select name="player" defaultValue={filters.player}>
              {Object.entries(PLAYER_STATES).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
            </select></label>
          </div>
          {teammates.length > 0 && <fieldset>
            <legend>With these teammates</legend>
            <div className="pick-row">
              {teammates.map((member) => <label key={member.value} className="pick">
                <input type="checkbox" name="teammate" value={member.value} defaultChecked={filters.teammates.includes(member.value)} />
                {member.label}
              </label>)}
            </div>
          </fieldset>}
          <div className="row"><button className="btn-primary" disabled={busy}>Show matching times</button></div>
        </form>
      </motion.div>}
    </AnimatePresence>
  </div>;
}
