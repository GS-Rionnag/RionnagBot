import { useEffect, useRef, useState } from 'react';
import { EMPTY_FILTERS, hasFilters, LINEUP_STATES, PLAYER_STATES, type BoardFilters } from '../../app/src/lib/board-filters.ts';
import { ROLE_LABELS, SCRIM_ROLES, scrimTime } from '../../app/src/lib/scrims.ts';
import { json, submitAction } from './api.ts';
import type { ActionData, Board, Choice, Team } from './model.ts';
import { Action, Hidden } from './ui.tsx';

const date = new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
const dayLabel = (day: string) => date.format(new Date(day));
const boardApi = (guild: string) => `/api/v1/teams/${encodeURIComponent(guild)}/scrims`;
const period = (time: Choice) => ['Overnight', 'Morning', 'Afternoon', 'Evening'][Math.floor(Number(time.localClock.slice(0, 2)) / 6)];

export function Scrims({ team, initial }: { team: Team; initial: Board }) {
  const [board, setBoard] = useState(initial);
  const [filters, setFilters] = useState(EMPTY_FILTERS);
  const [pending, setPending] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  const [vacancy, setVacancy] = useState('');
  const request = useRef<AbortController | null>(null);
  const manager = useRef<HTMLDetailsElement>(null);
  const applied = hasFilters(filters);
  const locked = pending || submitting;
  const times = vacancy ? board.times.filter((time) => !time.confirmed && time.counts[vacancy as keyof typeof ROLE_LABELS] < 2) : board.times;
  const time = times.find((item) => item.start === board.selected?.start);
  const chooseTime = time ?? times[0];
  const details = time ? board.details : undefined;
  const dayIndex = board.selectedDay ? board.days.indexOf(board.selectedDay) : -1;
  const home = `/team/${team.guildId}/scrims`;
  const profile = `/profile/${board.gameKey}?team=${team.guildId}`;
  const api = boardApi(team.guildId);
  const clock = (start: number, offset = false) => new Intl.DateTimeFormat('en', {
    timeZone: board.timeZone, hour: 'numeric', minute: '2-digit', ...(offset && { timeZoneName: 'shortOffset' })
  }).format(start * 1000);
  const query = (all: boolean, day: string | null, at?: number) => {
    const params = new URLSearchParams();
    if (all) params.set('view', 'all');
    if (day) params.set('day', day);
    if (at !== undefined) params.set('at', String(at));
    return params.size ? `?${params}` : '';
  };
  const path = api + query(board.showAll, board.selectedDay, time?.start);
  useEffect(() => {
    if (window.location.hash === '#team-scrims' && manager.current) manager.current.open = true;
    const target = document.getElementById(window.location.hash.slice(1));
    target?.scrollIntoView();
    return () => request.current?.abort();
  }, []);

  function update(data: ActionData) {
    if (data.board) setBoard((current) => ({ ...current, ...data.board, selected: data.board?.selected, details: data.board?.details }));
    if (data.filters) setFilters(data.filters);
    setReceipt(data.receipt ?? null);
  }

  async function browse(all: boolean, day: string | null, at?: number, active: BoardFilters = filters, history = true) {
    if (submitting) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    const suffix = query(all, day, at);
    setMessage(null);
    setPending(true);
    try {
      if (hasFilters(active)) {
        const form = new FormData();
        for (const [key, value] of Object.entries({ view: all ? 'all' : '', day: day ?? '', at: at ?? '', intent: 'browse', player: active.player, lineup_state: active.lineup })) {
          form.set(key, String(value));
        }
        active.teammates.forEach((member) => form.append('teammate', member));
        const data = await submitAction(api, 'default', form);
        if (controller.signal.aborted) return;
        if (data.message) setMessage(data.message);
        else update(data);
      } else {
        const result = await json<Board>(api + suffix, { signal: controller.signal });
        if (controller.signal.aborted) return;
        setBoard(result);
        setFilters(active);
        setReceipt(null);
      }
      if (history) window.history.replaceState(null, '', home + suffix);
    } catch (error) {
      if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : 'Could not load times.');
    } finally {
      if (!controller.signal.aborted) setPending(false);
    }
  }

  return <>
    <div className="heading">
      <div><h1>{board.canJoin ? `${team.name} scrims` : `Play with ${team.name}`}</h1><p>Practice times in {board.timeZone.replaceAll('_', ' ')}.</p></div>
      {board.sessions && <a href={`/team/${team.guildId}/settings`}>Team settings ↗</a>}
    </div>
    {board.profileSaved && <p className="notice" role="status">Your profile is saved. Choose a time to join.</p>}
    {receipt && <p className="notice" role="status">{receipt}</p>}
    {board.bookings.length > 0 && <section className="sheet" id="my-scrims">
      <h2>Your scrims</h2>
      {board.bookings.map((booking) => <div className="ruled-row" key={booking.id}>
        <div><strong>{scrimTime(booking.startsAt, board.timeZone, booking.endsAt)}</strong>
          <div className="muted">{booking.status === 'cancelled' ? 'Cancelled' : booking.playerStatus === 'withdrawn' ? 'You withdrew' : `Confirmed · ${ROLE_LABELS[booking.role]}`}</div></div>
        {booking.status === 'confirmed' && booking.playerStatus === 'playing' && <Action path={path}>
          <Hidden fields={{ session: booking.id }} /><button name="intent" value="withdraw">Can't make it</button>
        </Action>}
      </div>)}
    </section>}
    {board.ready && board.sessions && <details className="disclosure" id="team-scrims" ref={manager}>
      <summary>Manage scrims · {board.ready.length} ready · {board.sessions.length} confirmed</summary>
      <div className="columns">
        <section><h3>Full times</h3>
          {!board.ready.length && <p>No full times are waiting.</p>}
          {board.ready.map((item) => <article className="record" key={item.start}>
            <strong>{scrimTime(item.start, board.timeZone)}</strong>
            <p className="muted">{item.paused ? 'Advert and outreach paused.' : item.asked ? 'An opponent was contacted. Watch #scrim-requests.' : item.advertNumber ? `On the scrim advert as #${item.advertNumber}.` : 'Awaiting an advert listing.'}</p>
            <ul>{item.players.map((player, index) => <li key={index}>{player.displayName} · {ROLE_LABELS[player.role]}</li>)}</ul>
            <Action path={path}><Hidden fields={{ start: item.start, lineup: item.lineupKey }} />
              <button className="primary" name="intent" value="confirm">Confirm scrim</button>
            </Action>
          </article>)}
        </section>
        <section><h3>Confirmed scrims</h3>
          {!board.sessions.length && <p>No confirmed scrims yet.</p>}
          {board.sessions.map((session) => <article className="record" key={session.id}>
            <strong>{scrimTime(session.startsAt, board.timeZone, session.endsAt)}</strong>
            {session.short && <p className="notice error">This scrim is short a player.</p>}
            <ul>{session.players.map((player, index) => <li key={index}>{player.displayName} · {ROLE_LABELS[player.role]}{player.status === 'withdrawn' && ' · Withdrew'}</li>)}</ul>
            <Action path={path}><Hidden fields={{ start: session.startsAt }} />
              <label className="check"><input type="checkbox" name="confirm" value="yes" required /> Yes, cancel this scrim</label>
              <button name="intent" value="cancel">Cancel scrim</button>
            </Action>
          </article>)}
        </section>
      </div>
    </details>}
    {!board.canJoin && <section className="notice"><h2>Set up your game profile</h2>
      <p>Add your game account, role and usual hours to join a practice.</p>
      <a className="button primary" href={profile}>Set up my profile</a>
    </section>}
    <section className="board" aria-label="Practice times" aria-busy={locked}>
      <div className="toolbar">
        <div className="segments" aria-label="Hours to show">
          {[false, true].map((all) => <button key={String(all)} disabled={submitting} aria-pressed={all === board.showAll} onClick={() => void browse(all, board.selectedDay)}>{all ? 'All times' : 'My hours'}</button>)}
        </div>
        <span className="muted" role="status">{pending ? 'Loading times…' : `${board.matchCount} matching ${board.matchCount === 1 ? 'start' : 'starts'}`}</span>
      </div>
      <details className="disclosure">
        <summary>Filters{applied || vacancy ? ' · Applied' : ''}</summary>
        <Action path={api} onResult={update} disabled={locked} onPending={setSubmitting}>
          <Hidden fields={{ view: board.showAll ? 'all' : '', day: board.selectedDay, at: time?.start }} />
          <div className="input-row"><label>Player status<select name="player" defaultValue={filters.player}>{Object.entries(PLAYER_STATES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label>Lineup<select name="lineup_state" defaultValue={filters.lineup}>{Object.entries(LINEUP_STATES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label>Role vacancy on this day<select value={vacancy} onChange={(event) => setVacancy(event.target.value)}><option value="">Any role</option>{SCRIM_ROLES.map((role) => <option key={role} value={role}>{ROLE_LABELS[role]}</option>)}</select></label></div>
          {board.teammates.length > 0 && <fieldset className="check-grid"><legend>Teammates</legend>{board.teammates.map((member) => <label className="check" key={member.value}><input type="checkbox" name="teammate" value={member.value} defaultChecked={filters.teammates.includes(member.value)} />{member.label}</label>)}</fieldset>}
          <div className="input-row"><button className="primary" name="intent" value="browse">Apply filters</button>
            {(applied || vacancy) && <a href={home + query(board.showAll, board.selectedDay)}>Clear filters</a>}</div>
        </Action>
      </details>
      {message && <p className="notice error" role="alert">{message}</p>}
      {board.invalidStart && <p className="notice">That start is outside the upcoming schedule.</p>}
      {board.outsideHours && <p className="notice">The linked time is outside your usual hours. Showing all times.</p>}
      {board.days.length > 0 && <>
        <div className="day-rail" aria-label="Practice dates">
          {board.days.map((day) => <button key={day} disabled={submitting} aria-pressed={day === board.selectedDay} onClick={() => void browse(board.showAll, day)}>{dayLabel(day)}</button>)}
        </div>
        <div className="mobile-day">
          <button aria-label="Previous practice date" disabled={submitting || dayIndex <= 0} onClick={() => void browse(board.showAll, board.days[dayIndex - 1])}>←</button>
          <label>Practice date<select value={board.selectedDay ?? ''} disabled={submitting} onChange={(event) => void browse(board.showAll, event.target.value)}>
            {board.days.map((day) => <option key={day} value={day}>{dayLabel(day)}</option>)}
          </select></label>
          <button aria-label="Next practice date" disabled={submitting || dayIndex >= board.days.length - 1} onClick={() => void browse(board.showAll, board.days[dayIndex + 1])}>→</button>
        </div>
      </>}
      {chooseTime && times.length > 1 && <details className="disclosure"><summary>Choose another start · {times.length} options</summary>
        <div className="start-list">{['Overnight', 'Morning', 'Afternoon', 'Evening'].map((label) => {
          const starts = times.filter((item) => period(item) === label);
          return starts.length ? <section key={label}><h3>{label}</h3><div className="time-options">{starts.map((item) =>
            <button key={item.start} disabled={submitting} aria-pressed={item.start === time?.start} onClick={() => void browse(board.showAll, board.selectedDay, item.start)}>{clock(item.start, true)}</button>)}</div></section> : null;
        })}</div>
      </details>}
      {time ? <article className="slot sheet entrance" key={time.start} id={`slot-${time.start}`}>
        <div className="slot-lead">
          <span className="state">{time.confirmed ? 'Confirmed' : time.ready ? 'Full team' : time.filled ? 'Lineup forming' : 'Open practice time'}</span>
          <h2>{clock(time.start)}</h2><p>{scrimTime(time.start, board.timeZone)}</p>
          {!time.fits && <p>Outside your usual hours</p>}
          {time.joined && <p className="notice">{time.myRole ? `You're in as ${ROLE_LABELS[time.myRole]}.` : "You're waiting for a role."}</p>}
          {!time.confirmed && (board.canJoin || time.joined) && <Action path={path} onResult={update} disabled={locked} onPending={setSubmitting}>
            <Hidden fields={{ start: time.start, view: board.showAll ? 'all' : '', day: board.selectedDay, player: filters.player, lineup_state: filters.lineup }} />
            {filters.teammates.map((member) => <input key={member} type="hidden" name="teammate" value={member} />)}
            <button className={time.joined ? '' : 'primary'} name="intent" value={time.joined ? 'leave' : 'join'}>{time.joined ? 'Leave time' : `Join at ${clock(time.start)}`}</button>
          </Action>}
        </div>
        <div className="slot-roster">
          <h3>{time.filled} of 6 seats filled</h3>
          {details?.seated.length ? <p>{details.seated.map((person) => person.self ? `${person.name} (you)` : person.name).join(', ')}</p> : <p className="muted">No players seated yet.</p>}
          <details className="disclosure"><summary>View lineup</summary>
            {SCRIM_ROLES.map((role) => <div className="ruled-row" key={role}><strong>{ROLE_LABELS[role]} · {time.counts[role]}/2</strong>
              <span>{details?.seated.filter((player) => player.role === role).map((player) => player.name).join(', ') || 'Open'}</span></div>)}
            {!!details?.waiting.length && <p>Waiting · {details.waiting.map((player) => player.name).join(', ')}</p>}
          </details>
          {!time.confirmed && !!details?.available.length && <details className="disclosure"><summary>Available, hasn’t joined ({details.available.length})</summary>
            <p>Their saved hours cover the full practice.</p><ul>{details.available.map((person, index) => <li key={index}>{person.name}</li>)}</ul>
          </details>}
          {!!time.opponents.length && <details className="disclosure"><summary>Opponent adverts ({time.opponents.length})</summary>
            <ul>{time.opponents.map((item) => <li key={item.messageId}><a href={item.url} target="_blank" rel="noreferrer">{item.rankMinimum === item.rankMaximum ? item.rankMinimum : `${item.rankMinimum} – ${item.rankMaximum}`}</a></li>)}</ul>
          </details>}
        </div>
      </article> : <div className="sheet empty">
        <h2>{chooseTime ? 'Choose a matching start' : applied || vacancy ? 'No times match these filters' : board.showAll ? 'No full-team times in the next 14 days' : board.hasSchedule ? 'No full-team times fit your hours' : 'Choose your usual hours'}</h2>
        {chooseTime ? <button onClick={() => void browse(board.showAll, board.selectedDay, chooseTime.start)}>Show {clock(chooseTime.start)}</button> :
          <div className="input-row">{!board.showAll && <button onClick={() => void browse(true, null)}>Browse all times</button>}{board.canJoin && <a href={profile + '&edit=hours'}>Edit weekly hours</a>}</div>}
      </div>}
    </section>
  </>;
}
