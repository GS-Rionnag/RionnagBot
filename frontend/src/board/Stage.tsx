/** The selected time: its constellation, where it stands, and the one thing to do about it. */
import { AnimatePresence, motion } from 'motion/react';
import { Link } from 'react-router';
import { ROLE_LABELS, SCRIM_ROLES } from '../../../app/src/lib/scrims.ts';
import { seats } from '../lib/lineup.ts';
import { clock, dayLabel, localDate, range } from '../lib/format.ts';
import { missing, totals } from '../lib/sky.ts';
import { coveringSlots } from '../lib/week.ts';
import type { Board, Choice, Role, SkySlot } from '../lib/types.ts';
import { Constellation } from '../ui/Constellation.tsx';
import { CheckIcon, CopyIcon, LeftIcon, PlusIcon, RightIcon, RoleGlyph } from '../ui/icons.tsx';
import { freeCounts, headline, pipeline, type Search } from './model.ts';

const spring = { type: 'spring', stiffness: 420, damping: 34 } as const;

/** The time, large, sliding the way the viewer moved. */
function BigTime({ start, zone, direction }: { start: number; zone: string; direction: number }) {
  return <div className="big-time">
    <AnimatePresence initial={false} mode="popLayout" custom={direction}>
      <motion.h2 key={start} custom={direction}
        variants={{
          enter: (by: number) => ({ opacity: 0, y: by * 38, filter: 'blur(6px)' }),
          shown: { opacity: 1, y: 0, filter: 'blur(0px)' },
          leave: (by: number) => ({ opacity: 0, y: by * -38, filter: 'blur(6px)' })
        }}
        initial="enter" animate="shown" exit="leave" transition={spring}>
        {clock(start, zone)}
      </motion.h2>
    </AnimatePresence>
    <p>{dayLabel(localDate(start, zone), 'long')}, {range(start, zone)}</p>
  </div>;
}

function Stepper({ previous, next, onStep, disabled }: {
  previous: number | null; next: number | null; onStep: (start: number, direction: 1 | -1) => void; disabled: boolean;
}) {
  return <div className="stepper">
    <button className="btn-icon" aria-label="Earlier start" disabled={disabled || previous === null}
      onClick={() => previous !== null && onStep(previous, -1)}><LeftIcon /></button>
    <button className="btn-icon" aria-label="Later start" disabled={disabled || next === null}
      onClick={() => next !== null && onStep(next, 1)}><RightIcon /></button>
  </div>;
}

function Pipeline({ time, search }: { time: Choice; search: Search | null }) {
  return <ol className="pipeline" aria-label="From lineup to scrim">
    {pipeline(time, search).map((step) => <li key={step.key} data-state={step.state}>
      <span className="pipeline-dot" aria-hidden="true">
        {step.state === 'done' && <motion.span initial={{ scale: 0 }} animate={{ scale: 1 }} transition={spring}><CheckIcon /></motion.span>}
      </span>
      <strong>{step.label}</strong>
      <small>{step.detail}</small>
    </li>)}
  </ol>;
}

function Names({ title, names }: { title: string; names: string[] }) {
  if (!names.length) return null;
  return <div className="people">
    <h3>{title}</h3>
    <ul>
      <AnimatePresence initial={false}>
        {names.map((name) => <motion.li key={name} layout initial={{ opacity: 0, scale: .7 }}
          animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: .7 }}>{name}</motion.li>)}
      </AnimatePresence>
    </ul>
  </div>;
}

export interface StageProps {
  board: Board;
  time: Choice;
  direction: number;
  previous: number | null;
  next: number | null;
  busy: boolean;
  profileLink: string;
  search: Search | null;
  onStep: (start: number, direction: 1 | -1) => void;
  onVote: (intent: 'join' | 'leave') => void;
  onCopy: () => void;
}

export function Stage({ board, time, direction, previous, next, busy, profileLink, search, onStep, onVote, onCopy }: StageProps) {
  const details = board.selected?.start === time.start ? board.details : undefined;
  const seated = details?.seated ?? [];
  const lineup = seats(seated, freeCounts(time, seated));
  const mine = time.myRole ? `You’re in as ${ROLE_LABELS[time.myRole]}` : 'You’re waiting for a seat';
  return <section className="sky stage" aria-labelledby="stage-state" id={`slot-${time.start}`}>
    <div className="row row-between">
      <span id="stage-state" className={`chip${time.ready || time.confirmed ? ' chip-gold' : ''}`}>{headline(time)}</span>
      <Stepper previous={previous} next={next} onStep={onStep} disabled={busy} />
    </div>
    <BigTime start={time.start} zone={board.timeZone} direction={direction} />
    <Constellation seats={lineup} label={`Lineup for ${clock(time.start, board.timeZone)}`} />
    <div className="stage-action">
      <AnimatePresence mode="popLayout" initial={false}>
        {time.joined && <motion.p key="mine" className="joined-line" role="status"
          initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -8 }}>
          <CheckIcon />{mine}
        </motion.p>}
      </AnimatePresence>
      {time.confirmed
        ? !time.joined && <p className="muted">This scrim’s lineup is set.</p>
        : time.joined
          ? <button className="btn-wide" disabled={busy} onClick={() => onVote('leave')}>Leave this time</button>
          : board.canJoin
            ? <motion.button className="btn-primary btn-wide btn-large btn-join" disabled={busy}
                whileHover={{ scale: 1.015 }} whileTap={{ scale: .97 }} onClick={() => onVote('join')}>
                <PlusIcon />Join at {clock(time.start, board.timeZone)}
              </motion.button>
            : <Link className="btn btn-primary btn-wide btn-large" to={profileLink}>Set up my profile to join</Link>}
      <div className="row row-between">
        <button className="btn-quiet btn-small" onClick={onCopy}><CopyIcon />Copy for Discord</button>
        {!time.fits && board.hasSchedule && <span className="chip">Outside your usual hours</span>}
      </div>
    </div>
    <Pipeline time={time} search={search} />
    <div className="stage-people">
      <Names title="Waiting for a seat" names={(details?.waiting ?? []).map((person) => person.self ? 'You' : person.name)} />
      {!time.confirmed && <Names title="Free but not in" names={(details?.available ?? []).map((person) => person.name)} />}
      {time.opponents.length > 0 && <div className="people">
        <h3>Teams looking at this time</h3>
        <ul>{time.opponents.map((advert) => <li key={advert.messageId}>
          <a href={advert.url} target="_blank" rel="noreferrer">
            {advert.rankMinimum === advert.rankMaximum ? advert.rankMinimum : `${advert.rankMinimum} to ${advert.rankMaximum}`}
          </a>
        </li>)}</ul>
      </div>}
    </div>
  </section>;
}

/** A start that cannot field a full team yet: who is missing, and whether it is you. */
export function Peek({ slot, viewer, zone, game, guild, onBack }: {
  slot: SkySlot; viewer: Role | null; zone: string; game: string; guild: string; onBack: (() => void) | null;
}) {
  const counts = totals(slot, viewer);
  const gaps = missing(counts);
  const needsViewer = Boolean(viewer) && !slot.me && missing(slot.others).join() === viewer;
  const hours = coveringSlots(slot.start, zone);
  const needed = SCRIM_ROLES.map((role) => [role, gaps.filter((gap) => gap === role).length] as const)
    .filter(([, count]) => count > 0);
  return <section className="sky stage" aria-live="polite">
    <div className="row row-between">
      <span className={`chip${needsViewer ? ' chip-gold' : ''}`}>
        {needsViewer ? 'You’re the missing star' : `${6 - gaps.length} of 6 seats coverable`}
      </span>
      {onBack && <button className="btn-small" onClick={onBack}>Back to full-team times</button>}
    </div>
    <div className="big-time">
      <motion.h2 key={slot.start} initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }}>{clock(slot.start, zone)}</motion.h2>
      <p>{dayLabel(localDate(slot.start, zone), 'long')}, {range(slot.start, zone)}</p>
    </div>
    <Constellation seats={seats([], counts)} label="Who could play" />
    <div className="stage-action">
      <ul className="missing" aria-label="Still needed">
        {needed.map(([role, count]) => <li key={role} className="role-chip" data-role={role}>
          <RoleGlyph role={role} />Needs {count} {ROLE_LABELS[role]}
        </li>)}
      </ul>
      {needsViewer && <Link className="btn btn-primary btn-wide btn-large btn-gold"
        to={`/profile/${game}?edit=hours&team=${guild}&add=${hours.join(',')}`}>
        <PlusIcon />Add these hours to my week
      </Link>}
      <p className="muted small">Times open for joining once two mains of every role are free.</p>
    </div>
  </section>;
}
