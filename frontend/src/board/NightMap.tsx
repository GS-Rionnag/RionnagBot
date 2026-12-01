/**
 * The team's next two weeks: nights across, hours down. Each mark grows with how many of the
 * six main-role seats could be filled then; a gold ring is a possible full team, a gold star a
 * confirmed scrim, a band the viewer's own hours. Arrow keys move, Enter picks a time.
 */
import { motion } from 'motion/react';
import { useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ROLE_LABELS } from '../../../app/src/lib/scrims.ts';
import { hourLabel } from '../../../app/src/lib/availability.ts';
import { clock, dayLabel } from '../lib/format.ts';
import { cellKey, missing, nightGrid, nightOf, totals, type Cell } from '../lib/sky.ts';
import type { Role, Sky } from '../lib/types.ts';
import { Star } from '../ui/icons.tsx';

function describe(cell: Cell, night: string, zone: string, viewer: Role | null) {
  const slot = cell.best;
  const when = `${dayLabel(night, 'long')} at ${clock(slot.start, zone)}`;
  if (slot.confirmed) return `${when}: confirmed scrim`;
  const gaps = missing(totals(slot, viewer));
  const state = gaps.length ? `${cell.score} of 6, needs ${[...new Set(gaps)].map((role) => ROLE_LABELS[role]).join(' and ')}` : 'full team possible';
  return `${when}: ${state}${slot.filled ? `, ${slot.filled} joined` : ''}${slot.me ? ', fits your hours' : ''}`;
}

export function NightMap({ sky, zone, selected, matching, onSelect }: {
  sky: Sky;
  zone: string;
  /** The start on show, whose cell is ringed. */
  selected: number | null;
  /** Nights with a time matching the filters; null when no filter is applied. */
  matching: ReadonlySet<string> | null;
  onSelect: (start: number) => void;
}) {
  const ringId = useId();
  const grid = useMemo(() => nightGrid(sky.slots, zone, sky.viewer, sky.now), [sky, zone]);
  const selectedKey = useMemo(() => {
    if (selected === null) return null;
    const { night, hour } = nightOf(selected, zone);
    return cellKey(night, hour);
  }, [selected, zone]);
  const [cursor, setCursor] = useState<string | null>(null);
  const body = useRef<HTMLDivElement>(null);
  const tabStop = cursor && grid.cells.has(cursor) ? cursor
    : selectedKey && grid.cells.has(selectedKey) ? selectedKey
      : grid.cells.keys().next().value;

  // Move to the nearest cell with a time in the arrow's direction.
  function move(event: KeyboardEvent, nightIndex: number, hourIndex: number) {
    const step = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!step) return;
    event.preventDefault();
    let night = nightIndex + step[0];
    let hour = hourIndex + step[1];
    while (night >= 0 && night < grid.nights.length && hour >= 0 && hour < grid.hours.length) {
      const key = cellKey(grid.nights[night], grid.hours[hour]);
      if (grid.cells.has(key)) {
        setCursor(key);
        body.current?.querySelector<HTMLButtonElement>(`[data-cell="${key}"]`)?.focus();
        return;
      }
      night += step[0];
      hour += step[1];
    }
  }

  if (!grid.hours.length) {
    return <p className="muted">No one on the team has hours in the next two weeks yet.</p>;
  }
  return <div className="night-map">
    <div className="night-scroll">
      <div className="night-grid" role="grid" aria-label="Nights over the next two weeks"
        ref={body} style={{ gridTemplateColumns: `3.4rem repeat(${grid.nights.length}, minmax(var(--cell, 26px), 1fr))` }}>
        <div role="row" className="night-row">
          <span role="columnheader" className="night-corner"><span className="visually-hidden">Hour</span></span>
          {grid.nights.map((night) => <span key={night} role="columnheader" className={`night-head${matching && !matching.has(night) ? ' dimmed' : ''}`}>
            <span aria-hidden="true">{dayLabel(night).slice(0, 2)}</span>
            <strong aria-hidden="true">{Number(night.slice(8))}</strong>
            <span className="visually-hidden">{dayLabel(night, 'long')}</span>
          </span>)}
        </div>
        {grid.hours.map((hour, row) => <div role="row" className="night-row" key={hour}>
          <span role="rowheader" className="night-hour">{hourLabel(hour)}</span>
          {grid.nights.map((night, column) => {
            const key = cellKey(night, hour);
            const cell = grid.cells.get(key);
            if (!cell) return <span role="gridcell" className="night-cell empty" key={key} />;
            const slot = cell.best;
            const classes = [
              'night-cell',
              `score-${cell.score}`,
              slot.confirmed && 'confirmed',
              slot.me && 'mine',
              cell.starts.some((start) => start.joined) && 'joined',
              matching && !matching.has(night) && 'dimmed'
            ].filter(Boolean).join(' ');
            return <span role="gridcell" aria-selected={key === selectedKey} className="night-slot" key={key}>
              <button type="button" className={classes} data-cell={key} tabIndex={key === tabStop ? 0 : -1}
                aria-label={describe(cell, night, zone, sky.viewer)}
                style={{ '--delay': `${column * 22 + row * 10}ms` } as React.CSSProperties}
                onFocus={() => setCursor(key)} onKeyDown={(event) => move(event, column, row)}
                onClick={() => onSelect(slot.start)}>
                {slot.confirmed ? <Star /> : <i />}
                {key === selectedKey && <motion.span className="night-ring" layoutId={ringId}
                  transition={{ type: 'spring', stiffness: 520, damping: 36 }} />}
              </button>
            </span>;
          })}
        </div>)}
      </div>
    </div>
    <ul className="night-legend">
      <li><span className="night-cell score-3"><i /></span>Some free</li>
      <li><span className="night-cell score-6"><i /></span>Full team possible</li>
      <li><span className="night-cell confirmed score-6"><Star /></span>Confirmed</li>
      <li><span className="night-cell mine score-0"><i /></span>Your hours</li>
    </ul>
  </div>;
}
