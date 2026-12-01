/**
 * The hour painter: seven days across, hours down. A mouse or pen paints a rectangle as it
 * drags. A finger taps one hour, or rests a moment and then drags, so that a swipe still scrolls
 * the page. Arrows move, Space chooses and Shift with arrows paints. Gold hours, marked with the
 * player's role, are where a team is only missing them.
 */
import {
  memo, useEffect, useId, useLayoutEffect, useRef, useState,
  type KeyboardEvent, type MouseEvent, type PointerEvent
} from 'react';
import { DAY_NAMES, hourLabel } from '../../../app/src/lib/availability.ts';
import type { Role } from '../lib/types.ts';
import { slotAt, slotOf } from '../lib/week.ts';
import { CheckIcon, RoleGlyph } from '../ui/icons.tsx';
import {
  ALL_DAY, cellName, extendValue, HOLD_MS, moveCell, movedTooFar, startStroke, strokeTo,
  visibleRange, type Stroke
} from './hours.ts';

/** One pointer on the grid, from the moment it lands. */
interface Gesture {
  id: number;
  x: number;
  y: number;
  cell: number;
  timer?: number;
  /** Present once the pointer is painting. */
  stroke?: Stroke;
  /** The last cell the stroke reached. */
  at?: number;
  /** A finger that moved before it rested: the page is being scrolled. */
  swiped?: boolean;
}

/** A click this soon after a pointer let go is that pointer's own, already dealt with. */
const ECHO_MS = 400;

const cellOf = (target: EventTarget | null) => {
  const found = (target as Element | null)?.closest<HTMLElement>('[data-cell]');
  return found ? Number(found.dataset.cell) : null;
};

const PaintCell = memo(function PaintCell({ cell, on, gold, current, role }: {
  cell: number; on: boolean; gold: boolean; current: boolean; role: Role | null;
}) {
  return <span role="gridcell" className="hp-slot">
    <button type="button" className="hp-cell" data-cell={cell} data-on={on || undefined}
      data-gold={gold || undefined} tabIndex={current ? 0 : -1} aria-label={cellName(cell, on, gold)}>
      <span className="hp-fill" aria-hidden="true" />
      {gold && role ? <RoleGlyph role={role} /> : on && <CheckIcon />}
    </button>
  </span>;
});

export function HourPainter({ slots, gold, role, goldText, onChange }: {
  slots: ReadonlySet<number>;
  gold: ReadonlySet<number>;
  role: Role | null;
  /** What gold means, for the legend. */
  goldText: string;
  onChange: (slots: ReadonlySet<number>) => void;
}) {
  const help = useId();
  const [showAll, setShowAll] = useState(false);
  const [evening, setEvening] = useState(() => visibleRange([...slots, ...gold]));
  // The range only grows while painting, so rows never jump away from under the pointer.
  const wide = visibleRange([...slots, ...gold], evening);
  if (wide.from !== evening.from || wide.to !== evening.to) setEvening(wide);
  const range = showAll ? ALL_DAY : wide;
  const hours = Array.from({ length: range.to - range.from + 1 }, (_, index) => range.from + index);

  const [cursor, setCursor] = useState(() => [...slots].sort((a, b) => a - b)[0] ?? slotOf(0, 19));
  const { day, hour } = slotAt(cursor);
  const current = slotOf(day, Math.min(range.to, Math.max(range.from, hour)));

  const [painting, setPainting] = useState(false);
  const [said, setSaid] = useState('');
  const grid = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const handledAt = useRef(-ECHO_MS);
  const keyStroke = useRef<Stroke | null>(null);
  const lastToggle = useRef<{ cell: number; value: boolean } | null>(null);
  const pendingFocus = useRef<number | null>(null);
  // Pointer events can arrive faster than the page redraws.
  const latest = useRef(slots);
  useLayoutEffect(() => { latest.current = slots; }, [slots]);

  useLayoutEffect(() => {
    if (pendingFocus.current === null) return;
    grid.current?.querySelector<HTMLElement>(`[data-cell="${pendingFocus.current}"]`)?.focus();
    pendingFocus.current = null;
  });

  useEffect(() => {
    const node = grid.current!;
    // Listening from the start, and not passively, lets a held finger keep the page still.
    const hold = (event: TouchEvent) => {
      if (gesture.current?.stroke && event.cancelable) event.preventDefault();
    };
    node.addEventListener('touchmove', hold, { passive: false });
    return () => {
      node.removeEventListener('touchmove', hold);
      window.clearTimeout(gesture.current?.timer);
    };
  }, []);

  function change(next: ReadonlySet<number>) {
    latest.current = next;
    onChange(next);
  }

  function toggle(cell: number) {
    const value = !latest.current.has(cell);
    const next = new Set(latest.current);
    if (value) next.add(cell);
    else next.delete(cell);
    keyStroke.current = null;
    lastToggle.current = { cell, value };
    setCursor(cell);
    setSaid(cellName(cell, value, gold.has(cell)));
    change(next);
  }

  function paint(active: Gesture, cell: number) {
    if (!active.stroke || active.at === cell) return;
    active.at = cell;
    change(strokeTo(active.stroke, cell));
  }

  function begin(active: Gesture) {
    active.stroke = startStroke(latest.current, active.cell);
    setPainting(true);
    paint(active, active.cell);
  }

  function finish() {
    window.clearTimeout(gesture.current?.timer);
    gesture.current = null;
    setPainting(false);
  }

  function down(event: PointerEvent<HTMLDivElement>) {
    if (gesture.current) {
      // A second finger before painting started means a pinch.
      if (!gesture.current.stroke) finish();
      return;
    }
    const cell = cellOf(event.target);
    if (cell === null || (event.pointerType !== 'touch' && event.button !== 0)) return;
    const active: Gesture = { id: event.pointerId, x: event.clientX, y: event.clientY, cell };
    gesture.current = active;
    keyStroke.current = null;
    setCursor(cell);
    if (event.pointerType === 'touch') {
      active.timer = window.setTimeout(() => begin(active), HOLD_MS);
      return;
    }
    event.preventDefault();
    (event.target as Element).closest<HTMLElement>('[data-cell]')?.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture(event.pointerId);
    begin(active);
  }

  function move(event: PointerEvent) {
    const active = gesture.current;
    if (active?.id !== event.pointerId) return;
    if (!active.stroke) {
      if (!active.swiped && movedTooFar(event.clientX - active.x, event.clientY - active.y)) {
        active.swiped = true;
        window.clearTimeout(active.timer);
      }
      return;
    }
    const under = document.elementFromPoint(event.clientX, event.clientY);
    const cell = grid.current?.contains(under) ? cellOf(under) : null;
    if (cell !== null) paint(active, cell);
  }

  function up(event: PointerEvent) {
    const active = gesture.current;
    if (active?.id !== event.pointerId) return;
    if (!active.stroke && !active.swiped) toggle(active.cell);
    handledAt.current = event.timeStamp;
    finish();
  }

  /** The browser took the pointer over, to scroll or for a system gesture. */
  function cancel(event: PointerEvent) {
    const active = gesture.current;
    if (active?.id !== event.pointerId) return;
    if (active.stroke) change(active.stroke.base);
    finish();
  }

  /** Space, Enter and assistive technology arrive as clicks with no pointer before them. */
  function click(event: MouseEvent) {
    const cell = cellOf(event.target);
    if (cell !== null && event.timeStamp - handledAt.current >= ECHO_MS) toggle(cell);
  }

  function key(event: KeyboardEvent) {
    const cell = cellOf(event.target);
    if (cell === null || event.ctrlKey || event.metaKey || event.altKey) return;
    const next = moveCell(cell, event.key, range);
    if (next === null) return;
    event.preventDefault();
    if (event.shiftKey) {
      keyStroke.current ??= startStroke(latest.current, cell, extendValue(cell, lastToggle.current));
      change(strokeTo(keyStroke.current, next));
    } else keyStroke.current = null;
    pendingFocus.current = next;
    setCursor(next);
  }

  function showHours() {
    if (showAll) setEvening(visibleRange([...slots, ...gold]));
    setShowAll(!showAll);
  }

  return <div className="hp-panel">
    <p className="small muted" id={help}>
      Drag across the hours you can play. On a touchscreen, tap an hour, or hold for a moment and then drag.
      <span className="visually-hidden"> With a keyboard, arrows move, Space chooses an hour, and Shift with arrows paints.</span>
    </p>
    <ul className="hp-legend">
      <li><span className="hp-key" data-on><CheckIcon /></span>You can play</li>
      {gold.size > 0 && role && <li>
        <span className="hp-key" data-gold><RoleGlyph role={role} /></span><span>{goldText}</span>
      </li>}
    </ul>
    <div className="sky hp">
      <div ref={grid} className="hp-grid" role="grid" aria-label="Weekly hours" aria-describedby={help}
        data-painting={painting || undefined} onPointerDown={down} onPointerMove={move} onPointerUp={up}
        onPointerCancel={cancel} onClick={click} onKeyDown={key}
        onContextMenu={(event) => gesture.current && event.preventDefault()}>
        <div role="row" className="hp-row hp-days">
          <span role="columnheader"><span className="visually-hidden">Hour</span></span>
          {DAY_NAMES.map((name) => <span role="columnheader" key={name}>
            <span aria-hidden="true">{name.slice(0, 3)}</span><span className="visually-hidden">{name}</span>
          </span>)}
        </div>
        {hours.map((hour) => <div role="row" className="hp-row" key={hour} data-midnight={hour === 24 || undefined}>
          <span role="rowheader" className="hp-hour">
            {hourLabel(hour)}{hour >= 24 && <small> next day</small>}
          </span>
          {DAY_NAMES.map((name, day) => {
            const cell = slotOf(day, hour);
            return <PaintCell key={name} cell={cell} on={slots.has(cell)} gold={gold.has(cell)}
              current={cell === current} role={role} />;
          })}
        </div>)}
      </div>
    </div>
    <button type="button" className="hp-more" onClick={showHours}>
      {showAll ? 'Show fewer hours' : 'Show all 24 hours'}
    </button>
    <p className="visually-hidden" role="status">{said}</p>
  </div>;
}
