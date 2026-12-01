import { useEffect, useRef, useState, type FormEvent } from 'react';
import { DAY_NAMES, describeWeek, hourLabel, slotsToBlocks } from '../../app/src/lib/availability.ts';
import { json } from './api.ts';
import { replaceHours, type ActionData, type ProfileData } from './model.ts';
import { Action } from './ui.tsx';

type Section = 'account' | 'role' | 'hours' | 'details';
type Player = { name: string; uid: string; token: string };
const headings = {
  account: 'Who do you play as?',
  role: 'What’s your main role?',
  hours: 'When do you usually play?',
  details: 'A few more details'
};
const hourOptions = Array.from({ length: 25 }, (_, index) => index + 6);
const weekend = [5, 6];

export function Profile({ data, path }: { data: ProfileData; path: string }) {
  const { game, saved } = data;
  const steps: Section[] = game.questions.length ? ['account', 'role', 'hours', 'details'] : ['account', 'role', 'hours'];
  const [step, setStep] = useState<Section | 'overview'>(data.edit ?? (saved ? 'overview' : 'account'));
  const [single, setSingle] = useState(Boolean(data.edit));
  const [account, setAccount] = useState(saved?.account ? 'keep' : '');
  const [accountName, setAccountName] = useState(saved?.account?.name ?? '');
  const [best, setBest] = useState(saved?.bestRole ?? '');
  const [second, setSecond] = useState(saved?.secondRole ?? '');
  const [zone, setZone] = useState(saved?.timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [slots, setSlots] = useState(() => new Set(saved?.slots ?? []));
  const [answers, setAnswers] = useState(saved?.answers ?? {});
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [search, setSearch] = useState('');
  const [players, setPlayers] = useState<Player[]>([]);
  const [searching, setSearching] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [days, setDays] = useState<number[]>([]);
  const [from, setFrom] = useState(18);
  const [until, setUntil] = useState(22);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const request = useRef<AbortController | null>(null);
  const index = steps.indexOf(step as Section);
  const week = new Map(describeWeek(slotsToBlocks(slots)).map(({ day, ranges }) => [day, ranges]));
  const back = data.returnTeam ? `/team/${data.returnTeam.guildId}/scrims` : '/dashboard';

  useEffect(() => { if (moved.current) heading.current?.focus(); }, [step]);
  useEffect(() => () => request.current?.abort(), []);
  function go(next: typeof step) {
    moved.current = true;
    setStep(next);
  }

  async function find(event: FormEvent) {
    event.preventDefault();
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setSearching(true);
    setFeedback('Searching…');
    setPlayers([]);
    try {
      const result = await json<{ players: Player[] }>('/api/rivals-search', {
        method: 'POST', signal: controller.signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: search })
      });
      setPlayers(result.players);
      setFeedback(result.players.length ? `${result.players.length} accounts found.` : 'No matches. Check your in-game name and try again.');
    } catch (error) {
      if (!controller.signal.aborted) setFeedback(error instanceof Error ? error.message : 'Could not search for accounts.');
    } finally {
      if (!controller.signal.aborted) setSearching(false);
    }
  }

  function receive(result: ActionData) {
    const nextErrors = result.errors ?? {};
    setErrors(nextErrors);
    const keys = Object.keys(nextErrors);
    if (!keys.length || keys.every((key) => key === 'form')) return;
    go(keys.includes('account') ? 'account' : keys.some((key) => key.endsWith('_role')) ? 'role' :
      keys.some((key) => key === 'availability' || key === 'time_zone') ? 'hours' : 'details');
  }

  function range(nextDays: number[], nextFrom: number, nextUntil: number) {
    setDays(nextDays);
    setFrom(nextFrom);
    setUntil(nextUntil);
    setSlots((current) => replaceHours(current, nextDays, nextFrom, nextUntil));
  }

  function toggleDays(group: number[]) {
    if (group.every((day) => days.includes(day))) {
      setDays(days.filter((day) => !group.includes(day)));
      setSlots((current) => replaceHours(current, group, from, from));
      return;
    }
    setDays([...new Set([...days, ...group])]);
    setSlots((current) => replaceHours(current, group, from, until));
  }

  if (!data.canSearch && !saved) return <><h1>Join a team first</h1><p>Ask your team manager for a website invite to set up your {game.name} profile.</p><a href="/dashboard">Back to Home</a></>;

  const weeklySheet = <section className="weekly sheet" aria-label="Weekly availability">
    <h2>Your week</h2><p className="muted">{zone.replaceAll('_', ' ')}</p>
    {DAY_NAMES.map((day, index) => <div className="week-row" key={day}>
      <strong>{day}</strong><span key={week.get(index)?.join(', ') ?? 'open'} className={week.has(index) ? 'mark' : 'muted'}>{week.get(index)?.join(', ') ?? '—'}</span>
    </div>)}
  </section>;

  if (step === 'overview') return <>
    <h1 ref={heading} tabIndex={-1}>Your {game.name} profile</h1>
    {data.missing.length > 0 && <p className="notice">Update your profile to fill in {data.missing.join(', ')}.</p>}
    <div className="columns profile-layout">
      <div>
        <section className="sheet"><h2>Game account</h2><p>{accountName || 'Choose an account'}</p>
          <button onClick={() => { setSingle(true); go('account'); }}>Change account</button></section>
        <section className="sheet"><h2>Roles</h2><p>{game.roles.find((role) => role.key === best)?.label ?? 'Choose a main role'}{second && ` · ${game.roles.find((role) => role.key === second)?.label ?? second} second`}</p>
          <button onClick={() => { setSingle(true); go('role'); }}>Change roles</button></section>
        {!!game.questions.length && <section className="sheet"><h2>Details</h2>
          {game.questions.map((question) => <p key={question.key}><strong>{question.label}</strong> · {answers[question.key] || '—'}</p>)}
          <button onClick={() => { setSingle(true); go('details'); }}>Edit details</button></section>}
        <a href="/account">Manage or delete your site account</a>
      </div>
      <div>{weeklySheet}<button onClick={() => { setSingle(true); go('hours'); }}>Edit weekly hours</button></div>
    </div>
  </>;

  const last = single || index === steps.length - 1;
  const relevant = Object.entries(errors).filter(([key]) => key === 'form' ||
    (step === 'account' ? key === 'account' : step === 'role' ? key.endsWith('_role') :
      step === 'hours' ? key === 'availability' || key === 'time_zone' : key.startsWith('q_')));
  return <div className="columns profile-layout">
    <section>
      <div className="input-row step-nav">
        {index > 0 && !single ? <button className="quiet" onClick={() => go(steps[index - 1])}>← Back</button> :
          single ? <a href={`/profile/${game.key}${data.returnTeam ? `?team=${data.returnTeam.guildId}` : ''}`}>← Profile</a> : <a href={back}>← {data.returnTeam?.name ?? 'Home'}</a>}
        {!single && <span className="muted">Step {index + 1} of {steps.length}</span>}
      </div>
      <div key={step} className="entrance">
        <h1 ref={heading} tabIndex={-1}>{headings[step]}</h1>
        {relevant.length > 0 && <ul className="notice error" role="alert">{relevant.map(([key, message]) => <li key={key}>{message}</li>)}</ul>}
        {step === 'account' && <>
          {accountName && <p className="notice">Selected account · <strong>{accountName}</strong></p>}
          {data.canSearch && <form onSubmit={find} aria-busy={searching}>
            <label>In-game name<input value={search} onChange={(event) => setSearch(event.target.value)} maxLength={64} required /></label>
            <button className="primary" disabled={searching}>Search accounts</button>
          </form>}
          <p role="status">{feedback}</p>
          <div className="result-list">{players.map((player) => <button key={player.uid} onClick={() => {
            setAccount(player.token);
            setAccountName(player.name);
            setErrors(({ account: _discarded, ...remaining }) => remaining);
            if (!saved && !single) go('role');
          }}><strong>{player.name}</strong><span className="muted">ID {player.uid}</span></button>)}</div>
        </>}
        {step === 'role' && <>
          <fieldset className="role-options"><legend>Main role</legend>{game.roles.map((role) => <label key={role.key}>
            <input type="radio" name="main-role" checked={best === role.key} onChange={() => {
              setBest(role.key);
              if (second === role.key) setSecond('');
            }} /><span><strong>{role.label}</strong><small>{role.hint}</small></span>
          </label>)}</fieldset>
          <details className="disclosure" open={second ? true : undefined}><summary>Second role (optional)</summary>
            <label>Second role<select value={second} onChange={(event) => setSecond(event.target.value)}><option value="">Main role only</option>
              {game.roles.filter((role) => role.key !== best).map((role) => <option key={role.key} value={role.key}>{role.label}</option>)}</select></label>
          </details>
        </>}
        {step === 'hours' && <>
          <p>Mark the evenings and hours you can usually play.</p>
          <label>Time zone<input list="zones" value={zone} onChange={(event) => setZone(event.target.value)} /></label>
          <datalist id="zones">{data.timeZones.map((item) => <option key={item} value={item} />)}</datalist>
          <fieldset><legend>Apply one range to selected days</legend>
            <div className="day-rail">{DAY_NAMES.map((day, index) => <button
              key={day} aria-label={day} aria-pressed={days.includes(index)} onClick={() => toggleDays([index])}>
              {days.includes(index) && '✓ '}{day.slice(0, 3)}
            </button>)}</div>
            <div className="input-row">
              <button aria-pressed={weekend.every((day) => days.includes(day))} onClick={() => toggleDays(weekend)}>Weekend</button>
            </div>
          </fieldset>
          <div className="input-row">
            <label>From<select value={from} onChange={(event) => { const next = Number(event.target.value); range(days, next, Math.max(until, next + 1)); }}>
              {hourOptions.slice(0, -1).map((hour) => <option key={hour} value={hour}>{hourLabel(hour)}{hour >= 24 ? ' next day' : ''}</option>)}</select></label>
            <label>Until<select value={until} onChange={(event) => range(days, from, Number(event.target.value))}>
              {hourOptions.filter((hour) => hour > from).map((hour) => <option key={hour} value={hour}>{hourLabel(hour)}{hour >= 24 ? ' next day' : ''}</option>)}</select></label>
          </div>
          <details className="disclosure"><summary>Edit individual hours</summary><a href="#after-hours">Skip individual hours</a>
            {DAY_NAMES.map((day, index) => <details className="disclosure" key={day}>
              <summary>{day} · {week.get(index)?.join(', ') ?? 'No hours'}</summary><div className="check-grid">
                {hourOptions.slice(0, -1).map((hour) => { const slot = index * 24 + hour - 6; return <label className="check" key={hour}>
                  <input type="checkbox" checked={slots.has(slot)} onChange={(event) => {
                    const checked = event.target.checked;
                    setSlots((current) => { const next = new Set(current); if (checked) next.add(slot); else next.delete(slot); return next; });
                    setDays((current) => current.filter((day) => day !== index));
                  }} /> {hourLabel(hour)}{hour >= 24 ? ' next day' : ''}
                </label>; })}
              </div>
            </details>)}
          </details>
          <p id="after-hours">{slots.size} {slots.size === 1 ? 'hour' : 'hours'} selected each week.</p>
          <details className="compact-week disclosure"><summary>View full week</summary>{weeklySheet}</details>
        </>}
        {step === 'details' && game.questions.map((question) => <label key={question.key}>{question.label}{question.required ? ' (required)' : ''}
          {question.type === 'choice' ? <select value={answers[question.key] ?? ''} onChange={(event) => setAnswers({ ...answers, [question.key]: event.target.value })}>
            <option value="">Choose an option</option>{question.options.map((option) => <option key={option}>{option}</option>)}
          </select> : <input maxLength={question.maxLength} value={answers[question.key] ?? ''} onChange={(event) => setAnswers({ ...answers, [question.key]: event.target.value })} />}
          {question.help && <small>{question.help}</small>}
        </label>)}
        {last ? <Action path={path} onResult={receive} prepare={(form) => {
          form.set('account', account);
          form.set('best_role', best);
          form.set('second_role', second);
          form.set('time_zone', zone);
          if (data.returnTeam) form.set('return_team', data.returnTeam.guildId);
          slots.forEach((slot) => form.append('slot', String(slot)));
          for (const [key, value] of Object.entries(answers)) form.set(`q_${key}`, value);
        }}>{(pending) => <button className="primary" disabled={pending}>{pending ? 'Saving…' : 'Save profile'}</button>}</Action> :
          <button className="primary" onClick={() => {
            if (step === 'account' && !account) setErrors({ account: 'Choose your account to continue.' });
            else if (step === 'role' && !best) setErrors({ best_role: 'Choose your main role to continue.' });
            else if (step === 'hours' && !slots.size) setErrors({ availability: 'Choose at least one hour to continue.' });
            else { setErrors({}); go(steps[index + 1]); }
          }}>Continue →</button>}
      </div>
    </section>
    <div className="editor-week">{weeklySheet}</div>
  </div>;
}
