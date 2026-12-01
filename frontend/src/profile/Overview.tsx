/** A saved profile at a glance, each part with its own way in. */
import { motion } from 'motion/react';
import type { Ref } from 'react';
import { Link } from 'react-router';
import type { Role } from '../lib/types.ts';
import { RoleGlyph, UserIcon } from '../ui/icons.tsx';
import type { Draft, Game, Section } from './draft.ts';
import { WeekCount, type Count } from './WeekCount.tsx';
import { WeekSummary } from './WeekSummary.tsx';

export function Overview({ game, draft, missing, team, count, heading, onEdit }: {
  game: Game;
  draft: Draft;
  /** What the saved profile no longer answers. */
  missing: readonly string[];
  team: { guildId: string; name: string } | null;
  count: Count;
  heading: Ref<HTMLHeadingElement>;
  onEdit: (section: Section) => void;
}) {
  const label = (key: string) => game.roles.find((role) => role.key === key)?.label;
  const main = label(draft.best);
  const second = label(draft.second);
  return <div className="stack">
    <div className="page-head">
      <div>
        <h1 ref={heading} tabIndex={-1}>Your {game.name} profile</h1>
        <p>{team ? `Playing with ${team.name}. ` : ''}One profile for all your {game.name} teams.</p>
      </div>
      {team && <Link className="btn" to={`/team/${team.guildId}/scrims`}>Back to {team.name} scrims</Link>}
    </div>
    {missing.length > 0 && <p className="notice">Your profile needs an update: {missing.join(', ')}.</p>}

    <section className="sky pf-hero" aria-label="Account and roles">
      <motion.span className="pf-seat pf-seat-lit" data-role={draft.best || undefined}
        initial={{ scale: .4, opacity: 0, rotate: -40 }} animate={{ scale: 1, opacity: 1, rotate: 0 }}
        transition={{ type: 'spring', stiffness: 260, damping: 18, delay: .08 }}>
        {main ? <RoleGlyph role={draft.best as Role} /> : <UserIcon />}
      </motion.span>
      <div className="pf-hero-who">
        <h2>{draft.accountName || 'No account chosen'}</h2>
        {draft.accountUid && <p className="small muted">ID {draft.accountUid}</p>}
        <div className="row">
          {main ? <span className="role-chip" data-role={draft.best}><RoleGlyph role={draft.best as Role} />{main} main</span>
            : <span className="chip">No main role chosen</span>}
          {second && <span className="role-chip" data-role={draft.second}><RoleGlyph role={draft.second as Role} />{second} second</span>}
        </div>
      </div>
      <div className="pf-hero-actions">
        <button type="button" onClick={() => onEdit('account')}>Change account</button>
        <button type="button" onClick={() => onEdit('role')}>Edit roles</button>
      </div>
    </section>

    <section className="card stack" aria-label="Weekly hours">
      <WeekSummary slots={draft.slots} zone={draft.zone} />
      {count.full !== null && <WeekCount {...count} />}
      <div className="row">
        <button type="button" className="btn-primary" onClick={() => onEdit('hours')}>Edit weekly hours</button>
      </div>
    </section>

    {game.questions.length > 0 && <section className="card stack" aria-labelledby="pf-details-title">
      <h2 id="pf-details-title">Details</h2>
      <dl className="pf-answers">
        {game.questions.map((question) => <div key={question.key}>
          <dt>{question.label}</dt>
          <dd>{draft.answers[question.key] || <span className="muted">Not answered</span>}</dd>
        </div>)}
      </dl>
      <div className="row"><button type="button" onClick={() => onEdit('details')}>Edit details</button></div>
    </section>}

    <p><Link to="/account">Manage or delete your site account</Link></p>
  </div>;
}
