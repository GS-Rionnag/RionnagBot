/** The clock the weekly hours are on, chosen by searching for a place. */
import { useEffect, useRef, useState } from 'react';
import { zoneLabel } from '../../../app/src/lib/time.ts';
import { clock } from '../lib/format.ts';
import { Dialog } from '../ui/dialog.tsx';
import { CheckIcon, ClockIcon, SearchIcon } from '../ui/icons.tsx';
import { searchZones } from './zones.ts';

const LISTED = 40;

function ZoneList({ zone, zones, onPick }: { zone: string; zones: readonly string[]; onPick: (zone: string) => void }) {
  const [query, setQuery] = useState('');
  const input = useRef<HTMLInputElement>(null);
  const { found, more } = searchZones(zones, query, LISTED);
  // The dialog opens after its contents appear, and would otherwise focus its close button.
  useEffect(() => {
    const frame = requestAnimationFrame(() => input.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, []);
  return <form className="stack" onSubmit={(event) => {
    event.preventDefault();
    if (query.trim() && found[0]) onPick(found[0].zone);
  }}>
    <label className="field">Search by city or region
      <input ref={input} type="search" value={query} autoComplete="off" enterKeyHint="done"
        onChange={(event) => setQuery(event.target.value)} />
    </label>
    <ul className="pf-zones">
      {found.map((item) => <li key={item.zone}>
        <button type="button" aria-current={item.zone === zone || undefined} onClick={() => onPick(item.zone)}>
          <span>{item.label}</span>{item.zone === zone && <CheckIcon />}
        </button>
      </li>)}
    </ul>
    <p className="small muted" role="status">
      {!found.length ? 'No time zone matches. Try a nearby large city.'
        : more ? `${more} more. Keep typing to narrow the list.` : ''}
    </p>
  </form>;
}

/** The time there now, so the player can check the choice. It is read once, not announced. */
function useNow() {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() / 1000), 15_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

export function ZonePicker({ zone, zones, saved, onChange }: {
  zone: string;
  zones: readonly string[];
  /** The player already has a saved week, so say what a new zone does to it. */
  saved: boolean;
  onChange: (zone: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const now = useNow();
  // The device may use a newer or older name than the server's list.
  const choices = zone && !zones.includes(zone) ? [zone, ...zones] : zones;
  return <div className="card pf-zone">
    <ClockIcon />
    <p className="grow">
      <strong>{zone ? zoneLabel(zone) : 'No time zone chosen'}</strong>
      <span className="small muted">
        {zone ? `It’s ${clock(now, zone)} there now. Your hours are on this clock.` : 'Choose the time zone your hours are in.'}
        {saved && ' If you change it, your hours stay at the same clock times.'}
      </span>
    </p>
    <button type="button" onClick={() => setOpen(true)}>
      <SearchIcon />{zone ? 'Change' : 'Choose'}<span className="visually-hidden"> time zone</span>
    </button>
    <Dialog open={open} title="Choose your time zone" onClose={() => setOpen(false)}>
      <ZoneList zone={zone} zones={choices} onPick={(next) => {
        onChange(next);
        setOpen(false);
      }} />
    </Dialog>
  </div>;
}
