/**
 * The main role as three seats: open and dashed until chosen, then lit in the role's color, as
 * in a lineup. A second role is optional.
 */
import { motion } from 'motion/react';
import type { Role } from '../lib/types.ts';
import { CheckIcon, RoleGlyph } from '../ui/icons.tsx';
import type { Draft, Game } from './draft.ts';

export function RoleStep({ game, draft, cleared, onMain, onSecond }: {
  game: Game;
  draft: Draft;
  /** The second role was just cleared because it became the main one. */
  cleared: boolean;
  onMain: (role: string) => void;
  onSecond: (role: string) => void;
}) {
  const { second_role: secondField } = game.fields;
  return <div className="stack">
    <fieldset>
      <legend className="visually-hidden">{game.fields.best_role.label}</legend>
      <div className="sky pf-roles">
        {game.roles.map((role) => {
          const chosen = draft.best === role.key;
          return <label key={role.key} className="pf-role" data-role={role.key}>
            <input type="radio" name="main-role" value={role.key} checked={chosen} onChange={() => onMain(role.key)} />
            <motion.span className="pf-seat" initial={false} animate={{ scale: chosen ? 1.08 : 1 }}
              transition={{ type: 'spring', stiffness: 420, damping: 14 }}>
              <RoleGlyph role={role.key as Role} />
            </motion.span>
            <span className="pf-role-words">
              <strong>{role.label}</strong>
              <span className="muted">{role.hint}</span>
              <span className="pf-role-state" aria-hidden="true">
                {chosen && <motion.span initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }}>
                  <CheckIcon />Main role
                </motion.span>}
              </span>
            </span>
          </label>;
        })}
      </div>
    </fieldset>
    {draft.best && <motion.div className="card" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }}>
      <fieldset aria-describedby="pf-second-help">
        <legend>{secondField.label}</legend>
        <p className="small muted" id="pf-second-help">{secondField.help}</p>
        <div className="pf-groups">
          {[{ key: '', label: 'None' }, ...game.roles.filter((role) => role.key !== draft.best)].map((role) =>
            <label key={role.key} className="pf-option" data-role={role.key || undefined}>
              <input type="radio" name="second-role" value={role.key} checked={draft.second === role.key}
                onChange={() => onSecond(role.key)} />
              {role.key && <RoleGlyph role={role.key as Role} />}
              {role.label}
              {draft.second === role.key && <CheckIcon />}
            </label>)}
        </div>
      </fieldset>
    </motion.div>}
    <p className="small pf-quiet-line" role="status">
      {cleared ? 'Your second role was cleared because it is now your main role.' : ''}
    </p>
  </div>;
}
