/** The same range of hours on several days at once, with no dragging. */
import { motion } from 'motion/react';
import { useState } from 'react';
import { DAY_NAMES } from '../../../app/src/lib/availability.ts';
import { CheckIcon } from '../ui/icons.tsx';
import { addRange, clockName, daysLabel, FIRST_HOUR, LAST_HOUR, spanLabel, toggleGroup } from './hours.ts';

const GROUPS: readonly (readonly [string, readonly number[]])[] = [
  ['Weekdays', [0, 1, 2, 3, 4]],
  ['Weekend', [5, 6]],
  ['Every day', [0, 1, 2, 3, 4, 5, 6]]
];
const DAY_END = LAST_HOUR + 1;
const STARTS = Array.from({ length: DAY_END - FIRST_HOUR }, (_, index) => FIRST_HOUR + index);

function Chip({ pressed, name, onClick, children }: {
  pressed: boolean; name?: string; onClick: () => void; children: string;
}) {
  return <motion.button type="button" className="pf-chip" aria-pressed={pressed} aria-label={name}
    onClick={onClick} whileTap={{ scale: .92 }}>
    {pressed && <motion.span className="pf-chip-check" initial={{ scale: 0 }} animate={{ scale: 1 }}><CheckIcon /></motion.span>}
    {children}
  </motion.button>;
}

export function QuickFill({ slots, onChange }: {
  slots: ReadonlySet<number>;
  onChange: (slots: ReadonlySet<number>) => void;
}) {
  const [days, setDays] = useState<number[]>([]);
  // A usual evening is suggested; nothing is chosen until the player adds it.
  const [from, setFrom] = useState(19);
  const [until, setUntil] = useState(23);
  const [done, setDone] = useState<{ text: string; before?: ReadonlySet<number>; after?: ReadonlySet<number> }>();

  function apply(after: ReadonlySet<number>, text: string) {
    setDone({ text, before: slots, after });
    onChange(after);
  }

  function add() {
    const after = addRange(slots, days, from, until);
    if (after.size === slots.size) setDone({ text: 'Those hours are already chosen.' });
    else apply(after, `Added ${spanLabel(from, until)} on ${daysLabel(days)}.`);
  }

  // Undo is offered only while nothing else has touched the week since.
  const before = done?.after === slots ? done.before : undefined;

  return <section className="card pf-quick" aria-labelledby="pf-quick-title">
    <h2 id="pf-quick-title">Quick fill</h2>
    <fieldset>
      <legend>Days</legend>
      <div className="pf-days">
        {DAY_NAMES.map((name, day) => <Chip key={name} name={name} pressed={days.includes(day)}
          onClick={() => setDays(toggleGroup(days, [day]))}>{name.slice(0, 3)}</Chip>)}
      </div>
      <div className="pf-groups">
        {GROUPS.map(([label, group]) => <Chip key={label} pressed={group.every((day) => days.includes(day))}
          onClick={() => setDays(toggleGroup(days, group))}>{label}</Chip>)}
      </div>
    </fieldset>
    <div className="pf-times">
      <label className="field">From
        <select value={from} onChange={(event) => {
          const next = Number(event.target.value);
          setFrom(next);
          if (until <= next) setUntil(Math.min(DAY_END, next + 2));
        }}>
          {STARTS.map((hour) => <option key={hour} value={hour}>{clockName(hour)}</option>)}
        </select>
      </label>
      <label className="field">Until
        <select value={until} onChange={(event) => setUntil(Number(event.target.value))}>
          {STARTS.map((hour) => hour + 1).filter((hour) => hour > from)
            .map((hour) => <option key={hour} value={hour}>{clockName(hour)}</option>)}
        </select>
      </label>
    </div>
    <div className="row">
      <button type="button" className="btn-primary" disabled={!days.length} onClick={add}>
        {days.length ? 'Add these hours' : 'Pick days to add hours'}
      </button>
      <button type="button" disabled={!slots.size} onClick={() => apply(new Set(), 'Cleared your week.')}>Clear week</button>
      {before && <button type="button" className="btn-quiet" onClick={() => {
        setDone({ text: 'Undone.' });
        onChange(before);
      }}>Undo</button>}
    </div>
    <p className="small muted pf-quiet-line" role="status">{done?.text}</p>
  </section>;
}
