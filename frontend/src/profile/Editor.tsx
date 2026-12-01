/**
 * The profile editor. A new player walks through the steps; a returning one sees an overview and
 * opens one part. Every change stays in memory until Save, which sends the whole profile.
 */
import { motion } from 'motion/react';
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useBlocker, useLocation, type BlockerFunction } from 'react-router';
import type { ProfileLoad } from '../loaders.ts';
import type { Role } from '../lib/types.ts';
import { useAction } from '../ui/action.tsx';
import { Dialog } from '../ui/dialog.tsx';
import { AlertIcon, LeftIcon, RightIcon, RoleGlyph } from '../ui/icons.tsx';
import { AccountStep, useAccountSearch } from './AccountStep.tsx';
import { DetailsStep } from './DetailsStep.tsx';
import {
  chooseMain, errorsFor, firstProblem, firstView, initialDraft, isDirty, leavesEditor, profileForm,
  stepForErrors, stepsFor, validate, type Draft, type Errors, type Section, type View
} from './draft.ts';
import { addedNotice, parseAdd } from './hours.ts';
import { HoursStep } from './HoursStep.tsx';
import { Journey } from './Journey.tsx';
import { completedWindows, goldCells, lineupNeeds } from './needs.ts';
import { Overview } from './Overview.tsx';
import { RoleStep } from './RoleStep.tsx';
import type { Player } from './search.ts';
import { WeekCount, type Count } from './WeekCount.tsx';
import { hoursText } from './WeekSummary.tsx';
import { deviceZone } from './zones.ts';

const NOT_SAVED = 'Couldn’t save. Your changes are still here.';

/** The error fields a change to part of the draft answers. */
const ANSWERS: Partial<Record<keyof Draft, string>> = {
  account: 'account', best: 'best_role', second: 'second_role', zone: 'time_zone', slots: 'availability'
};

const withHours = (draft: Draft, cells: readonly number[]): Draft =>
  cells.length ? { ...draft, slots: new Set([...draft.slots, ...cells]) } : draft;

const suggestedIn = (search: string) => parseAdd(new URLSearchParams(search).get('add'));

export function Editor({ data }: { data: ProfileLoad }) {
  const { page, skies } = data;
  const { game, saved } = page;
  const team = page.returnTeam;
  const steps = stepsFor(game);
  const location = useLocation();
  const { run, pending } = useAction();
  const search = useAccountSearch();

  const [baseline, setBaseline] = useState(() => initialDraft(game, saved, deviceZone()));
  const [added, setAdded] = useState(() => {
    const cells = suggestedIn(location.search);
    return { cells, notice: addedNotice(cells, baseline.slots) };
  });
  const [draft, setDraft] = useState(() => withHours(baseline, added.cells));
  const [place, setPlace] = useState(() => ({
    view: firstView(Boolean(saved), page.edit, steps, added.cells.length > 0), direction: 0
  }));
  const { view, direction } = place;
  const [errors, setErrors] = useState<Errors>({});
  const [refusals, setRefusals] = useState(0);
  const [cleared, setCleared] = useState(false);

  const dirty = isDirty(baseline, draft);

  function go(next: View) {
    const order: View[] = ['overview', ...steps];
    setCleared(false);
    setPlace((current) => current.view === next ? current
      : { view: next, direction: order.indexOf(next) > order.indexOf(current.view) ? 1 : -1 });
  }

  // A link to this same page, such as My hours or a suggestion, keeps the draft and moves to what it asks for.
  const shownAt = useRef(location.key);
  useEffect(() => {
    if (shownAt.current === location.key) return;
    shownAt.current = location.key;
    const cells = suggestedIn(location.search);
    if (cells.length) {
      setAdded({ cells, notice: addedNotice(cells, draft.slots) });
      setDraft(withHours(draft, cells));
    }
    // A new player stays on their step.
    if (saved) go(firstView(true, page.edit, steps, cells.length > 0));
  });

  const heading = useRef<HTMLHeadingElement>(null);
  const alert = useRef<HTMLDivElement>(null);
  const focused = useRef(view);
  useEffect(() => {
    if (focused.current === view) return;
    focused.current = view;
    heading.current?.focus();
  }, [view]);
  useEffect(() => { if (refusals) alert.current?.focus(); }, [refusals]);

  const blocker = useBlocker(useCallback<BlockerFunction>(
    ({ currentLocation, nextLocation }) => leavesEditor(dirty, currentLocation, nextLocation), [dirty]
  ));
  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  function forget(...fields: string[]) {
    setErrors((current) => {
      if (![...fields, 'form'].some((field) => field in current)) return current;
      const rest = { ...current };
      for (const field of [...fields, 'form']) delete rest[field];
      return rest;
    });
  }

  function change(patch: Partial<Draft>) {
    setDraft((current) => ({ ...current, ...patch }));
    forget(...Object.keys(patch).flatMap((key) => ANSWERS[key as keyof Draft] ?? []));
  }

  function refuse(next: Errors) {
    setErrors(next);
    setRefusals((count) => count + 1);
  }

  async function save() {
    const problem = firstProblem(game, draft);
    if (problem) {
      go(problem.step);
      refuse(problem.errors);
      return;
    }
    setErrors({});
    const outcome = await run(
      `/api/v1/site/profile/${encodeURIComponent(game.key)}`,
      profileForm(game, draft, team?.guildId ?? null)
    );
    if (!outcome) return refuse({ form: NOT_SAVED });
    if (outcome.redirect !== undefined) return setBaseline(draft);
    const refused = outcome.data.errors ?? (outcome.failed ? { form: outcome.data.message ?? NOT_SAVED } : null);
    if (!refused) return;
    const step = stepForErrors(refused, steps);
    if (step) go(step);
    refuse(refused);
  }

  const roleLabel = game.roles.find((role) => role.key === draft.best)?.label ?? '';
  const gold = useMemo(() => goldCells(skies, draft.best, draft.zone), [skies, draft.best, draft.zone]);
  const needs = useMemo(() => lineupNeeds(skies, draft.best, draft.zone), [skies, draft.best, draft.zone]);
  const count: Count = {
    hours: draft.slots.size,
    full: skies.length && roleLabel && draft.zone ? completedWindows(needs, draft.slots) : null,
    needed: needs.length > 0,
    roleLabel
  };
  const goldText = `${skies.length > 1 ? 'One of your teams' : 'Your team'} is only missing a ${roleLabel} then. Fill a two-hour gold stretch to complete the lineup.`;

  const single = Boolean(saved);
  const index = view === 'overview' ? -1 : steps.indexOf(view);
  const last = single || index === steps.length - 1;
  const messages = errorsFor(errors, view);

  const alerts = messages.length > 0 && <div className="notice notice-error" role="alert" tabIndex={-1} ref={alert}>
    <AlertIcon />
    <div>{messages.map((message) => <p key={message}>{message}</p>)}</div>
  </div>;

  const TITLES: Record<Section, [string, string]> = {
    account: [`Which ${game.name} account is yours?`, `One profile for all your ${game.name} teams.`],
    role: ['What’s your main role?', game.fields.best_role.help],
    hours: ['When can you play?', 'Pick your usual hours. You choose each scrim separately.'],
    details: ['A few more details', 'These are questions your game asks every player.']
  };

  const saveButton = (label: string) => <button type="button" className="btn-primary" disabled={pending} onClick={save}>
    {pending ? 'Saving…' : label}
  </button>;

  let bar: ReactNode = null;
  if (view === 'overview') {
    if (dirty) {
      bar = <>
        <button type="button" className="pf-bar-back" disabled={pending} onClick={() => {
          setDraft(baseline);
          setAdded({ cells: [], notice: null });
          setErrors({});
        }}>Discard</button>
        <p className="pf-bar-info" role="status">You have unsaved changes.</p>
        <span className="pf-bar-next">{saveButton('Save changes')}</span>
      </>;
    }
  } else {
    const backTo = team ? `/team/${team.guildId}/scrims` : '/dashboard';
    bar = <>
      {single ? <button type="button" className="pf-bar-back" onClick={() => go('overview')}>
        <LeftIcon />Overview
      </button> : index > 0 ? <button type="button" className="pf-bar-back" onClick={() => go(steps[index - 1])}>
        <LeftIcon />Back
      </button> : <Link className="btn pf-bar-back" to={backTo}><LeftIcon />Back</Link>}
      <div className="pf-bar-info">{view === 'hours' && <WeekCount {...count} />}</div>
      <span className="pf-bar-next">
        {last ? saveButton(single ? 'Save changes' : 'Save profile') : <button type="button" className="btn-primary" onClick={() => {
          const problems = validate(game, draft, view);
          if (Object.keys(problems).length) return refuse(problems);
          setErrors({});
          go(steps[index + 1]);
        }}>Continue<RightIcon /></button>}
      </span>
    </>;
  }

  const showNotice = added.notice && added.cells.every((cell) => draft.slots.has(cell)) ? added.notice : null;

  return <div className="pf">
    {!single && <Journey steps={steps} current={index} onPick={go} />}
    <div className="pf-stage">
      <motion.div key={view} initial={direction ? { opacity: 0, x: direction * 40 } : false}
        animate={{ opacity: 1, x: 0 }} transition={{ type: 'spring', stiffness: 320, damping: 32 }}>
        {view === 'overview' ? <div className="stack">
          {alerts}
          <Overview game={game} draft={draft} missing={page.missing} team={team} count={count}
            heading={heading} onEdit={go} />
        </div> : <div className="stack">
          <div className="page-head">
            <div>
              <h1 ref={heading} tabIndex={-1}>{TITLES[view][0]}</h1>
              <p>{TITLES[view][1]}{team && ` Playing with ${team.name}.`}</p>
            </div>
          </div>
          {alerts}
          {view === 'account' && <AccountStep game={game} draft={draft} saved={saved?.account ?? null}
            canSearch={page.canSearch} search={search}
            onPick={(player: Player) => {
              change({ account: player.token, accountName: player.name, accountUid: player.uid });
              // A new player moves straight on; the choice stays in view with a way back.
              if (!single) go('role');
            }}
            onKeep={() => saved?.account && change({
              account: 'keep', accountName: saved.account.name, accountUid: saved.account.uid
            })} />}
          {view === 'role' && <>
            {!single && draft.account && <p className="pf-who">
              <span>Playing as <strong>{draft.accountName}</strong> <span className="muted">ID {draft.accountUid}</span></span>
              <button type="button" className="btn-quiet" onClick={() => go('account')}>Change<span className="visually-hidden"> account</span></button>
            </p>}
            <RoleStep game={game} draft={draft} cleared={cleared}
              onMain={(role) => {
                const next = chooseMain(draft, role);
                setCleared(next.cleared);
                change({ best: next.draft.best, second: next.draft.second });
              }}
              onSecond={(second) => {
                setCleared(false);
                change({ second });
              }} />
          </>}
          {view === 'hours' && <HoursStep draft={draft} zones={page.timeZones} saved={single} notice={showNotice}
            gold={gold} role={roleLabel ? draft.best as Role : null} goldText={goldText}
            onZone={(zone) => change({ zone })} onSlots={(slots) => change({ slots })} />}
          {view === 'details' && <DetailsStep game={game} draft={draft} errors={errors}
            onAnswer={(key, value) => {
              setDraft((current) => ({ ...current, answers: { ...current.answers, [key]: value } }));
              forget(`q_${key}`);
            }} />}
          {last && !single && <section className="card pf-review" aria-labelledby="pf-review-title">
            <h2 id="pf-review-title">Check before you save</h2>
            <ul>
              <li><span><strong>{draft.accountName || 'No account'}</strong>{draft.accountUid && ` · ID ${draft.accountUid}`}</span>
                <button type="button" onClick={() => go('account')}>Change<span className="visually-hidden"> account</span></button></li>
              <li><span className="role-chip" data-role={draft.best}>
                {roleLabel && <RoleGlyph role={draft.best as Role} />}{roleLabel || 'No main role'}</span>
                <button type="button" onClick={() => go('role')}>Change<span className="visually-hidden"> roles</span></button></li>
              {view !== 'hours' && <li><span>{hoursText(draft.slots.size)}</span>
                <button type="button" onClick={() => go('hours')}>Change<span className="visually-hidden"> weekly hours</span></button></li>}
            </ul>
          </section>}
        </div>}
      </motion.div>
    </div>
    {bar && <div className="pf-bar" data-view={view}>{bar}</div>}
    <Dialog open={blocker.state === 'blocked'} title="Leave without saving?"
      onClose={() => blocker.state === 'blocked' && blocker.reset()}>
      <p>Your changes to this profile haven’t been saved.</p>
      <div className="row">
        <button type="button" className="btn-primary" onClick={() => blocker.state === 'blocked' && blocker.reset()}>Keep editing</button>
        <button type="button" className="btn-danger" onClick={() => blocker.state === 'blocked' && blocker.proceed()}>Discard changes</button>
      </div>
    </Dialog>
  </div>;
}
