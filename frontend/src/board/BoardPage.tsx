/** A team's scrim board: pick a time on the map, see its constellation, take your seat. */
import '../styles/board.css';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { Link, useLoaderData, useNavigate, useRevalidator } from 'react-router';
import { EMPTY_FILTERS, hasFilters } from '../../../app/src/lib/board-filters.ts';
import { ROLE_LABELS, SCRIM_ROLES } from '../../../app/src/lib/scrims.ts';
import { zoneLabel } from '../../../app/src/lib/time.ts';
import { discordMessage } from '../lib/discord.ts';
import { clock, dayLabel, localDate } from '../lib/format.ts';
import { missing, totals } from '../lib/sky.ts';
import type { ActionData, BoardFilters, Choice } from '../lib/types.ts';
import type { ScrimsLoad } from '../loaders.ts';
import { useAction } from '../ui/action.tsx';
import { TeamIcon } from '../ui/TeamIcon.tsx';
import { Dialog } from '../ui/dialog.tsx';
import { PlusIcon, SlidersIcon } from '../ui/icons.tsx';
import { Segmented } from '../ui/segmented.tsx';
import { useToast } from '../ui/toast.tsx';
import { Bookings, ManagerDeck } from './Bookings.tsx';
import { Filters } from './Filters.tsx';
import { Insights } from './Insights.tsx';
import { boardQuery, filterFields, stepFrom } from './model.ts';
import { NightMap } from './NightMap.tsx';
import { Peek, Stage } from './Stage.tsx';

/** Used by the server only until the player saves a profile with a zone of their own. */
const deviceZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

const PERIODS = ['After midnight', 'Morning', 'Afternoon', 'Evening'];
const period = (time: Choice) => PERIODS[Math.floor(Number(time.localClock.slice(0, 2)) / 6)];

export function Component() {
  const data = useLoaderData() as ScrimsLoad;
  // Another team is another board: nothing chosen here may carry over.
  return <Board key={data.team.guildId} {...data} />;
}

function Board({ team, board, sky }: ScrimsLoad) {
  const navigate = useNavigate();
  const { revalidate } = useRevalidator();
  const toast = useToast();
  const { run, pending } = useAction();
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  /** The server's filtered times, shown instead of the page's while filters apply. */
  const [narrowed, setNarrowed] = useState<NonNullable<ActionData['board']> | null>(null);
  const [peek, setPeek] = useState<number | null>(null);
  const [direction, setDirection] = useState(1);
  const [message, setMessage] = useState<string | null>(null);
  const [copyText, setCopyText] = useState<string | null>(null);
  const announced = useRef(false);
  const stage = useRef<HTMLDivElement>(null);

  /** On a phone the map and the times sit below the stage: bring the chosen time into view. */
  function reveal() {
    const box = stage.current?.getBoundingClientRect();
    if (!box || (box.top >= -40 && box.top < window.innerHeight * .5)) return;
    const still = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    stage.current?.scrollIntoView({ behavior: still ? 'auto' : 'smooth', block: 'start' });
  }

  const view = narrowed ? { ...board, ...narrowed } : board;
  const zone = board.timeZone;
  const home = `/team/${team.guildId}/scrims`;
  const api = `/api/v1/teams/${encodeURIComponent(team.guildId)}/scrims`;
  const profile = `/profile/${board.gameKey}?team=${team.guildId}`;
  const manager = board.ready !== null;
  const time = view.times.find((item) => item.start === view.selected?.start) ?? view.selected;
  const peeked = peek === null ? undefined : sky.slots.find((slot) => slot.start === peek);

  useEffect(() => {
    if (board.profileSaved && !announced.current) {
      announced.current = true;
      toast('Profile saved. Pick a time to join.');
    }
  }, [board.profileSaved, toast]);

  /** The filtered board for a view, day and time. */
  async function narrow(next: BoardFilters, at: { all: boolean; day?: string | null; at?: number | null }) {
    const fields = new FormData();
    fields.set('intent', 'browse');
    fields.set('zone', deviceZone());
    fields.set('view', at.all ? 'all' : '');
    fields.set('day', at.day ?? '');
    fields.set('at', at.at ? String(at.at) : '');
    for (const [name, value] of filterFields(next)) fields.append(name, value);
    const outcome = await run(api, fields);
    if (!outcome?.data) return;
    if (outcome.failed) return setMessage(outcome.data.message ?? 'Check the filter choices.');
    const found = outcome.data.board;
    setMessage(at.at && found?.selected && found.selected.start !== at.at
      ? 'That time doesn’t match your filters, so the nearest match is showing.' : null);
    setFilters(next);
    setNarrowed(found ?? null);
  }

  function browse(options: { all: boolean; day?: string | null; at?: number | null }) {
    setPeek(null);
    if (hasFilters(filters)) return void narrow(filters, options);
    void navigate(home + boardQuery(options), { replace: true, preventScrollReset: true });
  }

  function select(start: number, by?: 1 | -1) {
    setDirection(by ?? (start >= (time?.start ?? start) ? 1 : -1));
    if (!by) reveal();
    const slot = sky.slots.find((item) => item.start === start);
    const full = slot && !missing(totals(slot, sky.viewer)).length;
    // Only a time that can field a full team is on the board; others are shown from the map.
    if (!full && !view.times.some((item) => item.start === start)) return setPeek(start);
    browse({ all: view.showAll, day: localDate(start, zone), at: start });
  }

  function applyFilters(next: BoardFilters) {
    setPeek(null);
    if (hasFilters(next)) return void narrow(next, { all: view.showAll });
    setFilters(EMPTY_FILTERS);
    setNarrowed(null);
    setMessage(null);
  }

  async function vote(intent: 'join' | 'leave', chosen: Choice) {
    const fields = new FormData();
    fields.set('intent', intent);
    fields.set('zone', deviceZone());
    fields.set('start', String(chosen.start));
    fields.set('view', view.showAll ? 'all' : '');
    fields.set('day', view.selectedDay ?? '');
    for (const [name, value] of filterFields(filters)) fields.append(name, value);
    const outcome = await run(api + boardQuery({ all: view.showAll, day: view.selectedDay }), fields);
    if (!outcome) return;
    if (outcome.failed) return toast(outcome.data?.message ?? 'That didn’t work.', 'error');
    const when = clock(chosen.start, zone);
    toast(outcome.data?.receipt ?? (intent === 'join' ? `You joined ${when}.` : `You left ${when}.`));
    if (intent === 'join') navigator.vibrate?.(24);
    if (outcome.data?.board) {
      setNarrowed(outcome.data.board);
      await revalidate();
    }
  }

  /** Confirming, cancelling and withdrawing keep the viewer where they are. */
  async function act(fields: Record<string, string>, done: string) {
    const outcome = await run(api, fields, undefined, { stay: true });
    if (!outcome) return false;
    if (outcome.failed) {
      toast(outcome.data?.message ?? 'That didn’t work.', 'error');
      await revalidate();
      return false;
    }
    toast(done);
    setNarrowed(null);
    setFilters(EMPTY_FILTERS);
    return true;
  }

  async function copy(chosen: Choice) {
    const text = discordMessage({
      team: team.name,
      start: chosen.start,
      filled: chosen.filled,
      needs: chosen.confirmed ? [] : SCRIM_ROLES.flatMap((role) => Array(Math.max(0, 2 - chosen.counts[role])).fill(role)),
      link: `${window.location.origin}${home}?at=${chosen.start}`
    });
    try {
      await navigator.clipboard.writeText(text);
      toast('Copied. Paste it in your team chat.');
    } catch {
      setCopyText(text);
    }
  }

  const search = time ? board.ready?.find((item) => item.start === time.start) ?? null : null;
  const matching = narrowed ? new Set(narrowed.days) : null;

  return <div className="board">
    <header className="page-head">
      <div>
        <TeamIcon name={team.name} url={team.iconUrl} size={64} />
        <div><h1>{team.name}</h1>
        <p>Scrim times in {zoneLabel(zone)}</p></div>
      </div>
      <div className="row">
        <Segmented label="Which times" value={view.showAll ? 'all' : 'mine'} disabled={pending}
          options={[['mine', 'Fits my hours'], ['all', 'Any time']]}
          onChange={(value) => browse({ all: value === 'all', day: view.selectedDay })} />
        {manager && <Link className="btn" to={`/team/${team.guildId}/settings`}><SlidersIcon />Team settings</Link>}
      </div>
    </header>

    {!board.canJoin && <motion.section className="sky join-banner" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
      <div>
        <h2>Add your star</h2>
        <p>Choose your game account, main role and weekly hours once, for all your teams.</p>
      </div>
      <div className="row">
        <Link className="btn btn-primary btn-large" to={profile}><PlusIcon />Set up my profile</Link>
        {!view.showAll && <button type="button" disabled={pending} onClick={() => browse({ all: true })}>Look at any time</button>}
      </div>
    </motion.section>}
    {board.outsideHours && <p className="notice">That time is outside your usual hours, so every time is showing.</p>}
    {board.invalidStart && <p className="notice">That start isn’t in the next two weeks. Here is the next one.</p>}
    {message && <p className="notice notice-error" role="alert">{message}</p>}

    {/* Without a profile an empty stage would only repeat the banner above. */}
    <div className={`board-main${!board.canJoin && !time && !peeked ? ' board-main-single' : ''}`}>
      <div className="board-stage" aria-busy={pending} ref={stage}>
        {peeked
          ? <Peek slot={peeked} viewer={sky.viewer} zone={zone} game={board.gameKey} guild={team.guildId}
              onBack={time ? () => setPeek(null) : null} />
          : time
            ? <Stage board={view} time={time} direction={direction} busy={pending} profileLink={profile} search={search}
                previous={stepFrom(view.times, time.start, -1)} next={stepFrom(view.times, time.start, 1)}
                onStep={select} onVote={(intent) => void vote(intent, time)} onCopy={() => void copy(time)} />
            : board.canJoin && <Empty filtered={Boolean(narrowed)} all={view.showAll} hasSchedule={board.hasSchedule}
                onAll={() => browse({ all: true })} onClear={() => applyFilters(EMPTY_FILTERS)}
                hours={`${profile}&edit=hours`} />}
      </div>

      <div className="board-side">
        <section className="card board-picker" aria-label="Choose a time">
          <Filters filters={filters} teammates={view.teammates} role={sky.viewer} busy={pending} onApply={applyFilters} />
          {narrowed && <p className="muted" role="status">{view.matchCount} matching {view.matchCount === 1 ? 'start' : 'starts'}</p>}
          {view.days.length > 0 && <>
            <div className="day-strip" role="group" aria-label="Days with full-team times">
              {view.days.map((day) => <button key={day} type="button" aria-pressed={day === view.selectedDay}
                disabled={pending} onClick={() => browse({ all: view.showAll, day })}>
                {day === view.selectedDay && <motion.span className="day-pill" layoutId="day"
                  transition={{ type: 'spring', stiffness: 480, damping: 36 }} />}
                <span>{dayLabel(day).split(',')[0]}</span><strong>{Number(day.slice(8))}</strong>
              </button>)}
            </div>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div key={view.selectedDay} className="starts" initial={{ opacity: 0, x: 18 }}
                animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -18 }} transition={{ duration: .16 }}>
                {PERIODS.map((name) => {
                  const starts = view.times.filter((item) => period(item) === name);
                  if (!starts.length) return null;
                  return <div key={name} className="period">
                    <h3>{name}</h3>
                    <div className="start-chips">
                      {starts.map((item) => <button key={item.start} type="button" disabled={pending}
                        aria-pressed={!peeked && item.start === time?.start}
                        data-state={item.confirmed ? 'confirmed' : item.ready ? 'full' : item.filled ? 'forming' : 'open'}
                        onClick={() => select(item.start)}>
                        {clock(item.start, zone)}
                        <span className="pips" aria-hidden="true">{Array.from({ length: 6 }, (_, index) =>
                          <i key={index} className={index < item.filled ? 'on' : ''} />)}</span>
                        <span className="visually-hidden">, {item.confirmed ? 'confirmed' : `${item.filled} of 6 joined`}{item.joined ? ', you’re in' : ''}</span>
                      </button>)}
                    </div>
                  </div>;
                })}
              </motion.div>
            </AnimatePresence>
          </>}
        </section>
        <section className="card board-map" aria-labelledby="map-title">
          <h2 id="map-title">The next two weeks</h2>
          <NightMap sky={sky} zone={zone} selected={peek ?? time?.start ?? null} matching={matching} onSelect={(start) => select(start)} />
        </section>
      </div>
    </div>

    {board.bookings.length > 0 && <Bookings bookings={board.bookings} zone={zone} busy={pending} act={act} />}
    <Insights sky={sky} zone={zone} game={board.gameKey} guild={team.guildId} onSee={select} />
    {manager && <ManagerDeck board={board} busy={pending} act={act} />}

    <Dialog open={copyText !== null} title="Copy for Discord" onClose={() => setCopyText(null)}>
      <label className="field">Select and copy this message
        <textarea readOnly rows={4} value={copyText ?? ''} onFocus={(event) => event.currentTarget.select()} />
      </label>
    </Dialog>
    <p className="visually-hidden">A full team is two {SCRIM_ROLES.map((role) => ROLE_LABELS[role]).join(', two ')} by main role.</p>
  </div>;
}

function Empty({ filtered, all, hasSchedule, onAll, onClear, hours }: {
  filtered: boolean; all: boolean; hasSchedule: boolean; onAll: () => void; onClear: () => void; hours: string;
}) {
  return <section className="sky stage stage-empty">
    <h2>{filtered ? 'Nothing matches those filters' : all ? 'No full team in the next two weeks'
      : hasSchedule ? 'No full team fits your hours yet' : 'Add your usual hours'}</h2>
    <p>{filtered ? 'Loosen a filter, or look across every time.'
      : 'A time appears here when two Vanguards, two Duelists and two Strategists are free for two hours. The map shows how close each one is.'}</p>
    <div className="row">
      {filtered && <button className="btn-primary" onClick={onClear}>Clear filters</button>}
      {!all && <button className={filtered ? '' : 'btn-primary'} onClick={onAll}>Look at any time</button>}
      <Link className="btn" to={hours}>Edit my hours</Link>
    </div>
  </section>;
}
