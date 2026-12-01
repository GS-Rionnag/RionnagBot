/** Every team on the platform, for the site's owner to block or unblock. */
import '../styles/pages.css';
import { motion } from 'motion/react';
import { useState } from 'react';
import { useLoaderData } from 'react-router';
import type { OwnerLoad } from '../loaders.ts';
import type { OwnerPage } from '../lib/types.ts';
import { AlertIcon, CheckIcon, CloseIcon } from '../ui/icons.tsx';
import { ConfirmDialog } from './parts.tsx';

const PATH = '/api/v1/site/owner';

type Listed = OwnerPage['teams'][number];

export function Component() {
  const { page } = useLoaderData() as OwnerLoad;
  const [chosen, setChosen] = useState<Listed | null>(null);
  const blocked = page.teams.filter((team) => team.blocked).length;
  const verb = chosen?.blocked ? 'Unblock' : 'Block';
  const name = chosen?.name ?? 'team';

  return <div className="own">
    <header className="page-head">
      <div>
        <h1>Platform teams</h1>
        <p>Blocking a team stops its opponent outreach and takes its times off the scrim advert.</p>
      </div>
      {page.teams.length > 0 && <p>
        {page.teams.length} {page.teams.length === 1 ? 'team' : 'teams'}, {blocked} blocked
      </p>}
    </header>

    {page.teams.length ? <ul className="own-list">
      {page.teams.map((team) => <li key={team.guildId} className={`card own-team${team.blocked ? ' own-blocked' : ''}`}>
        <div className="own-who">
          <h2>{team.name}</h2>
          <div className="row">
            <motion.span key={String(team.blocked)} className={`chip${team.blocked ? ' own-chip-blocked' : ''}`}
              initial={{ opacity: 0, scale: .7 }} animate={{ opacity: 1, scale: 1 }}>
              {team.blocked ? <CloseIcon /> : <CheckIcon />}{team.blocked ? 'Blocked' : 'Not blocked'}
            </motion.span>
            <span className="chip">
              {!team.present && <AlertIcon />}{team.present ? 'Bot in server' : 'Bot not in server'}
            </span>
          </div>
        </div>
        <dl className="own-facts">
          <div><dt>Opponent ranks</dt><dd>{team.rankMin} to {team.rankMax}</dd></div>
          <div><dt>Players</dt><dd>{team.members}</dd></div>
          <div><dt>Times on the advert</dt><dd>{team.listed}</dd></div>
        </dl>
        <details className="own-id">
          <summary>Server ID</summary>
          <code>{team.guildId}</code>
        </details>
        <button type="button" className={team.blocked ? 'own-act' : 'own-act btn-danger'} onClick={() => setChosen(team)}>
          {team.blocked ? 'Unblock' : 'Block'}<span className="visually-hidden"> {team.name}</span>
        </button>
      </li>)}
    </ul> : <p className="card">No team has finished setup yet.</p>}

    <ConfirmDialog open={chosen !== null} title={`${verb} ${name}?`} onClose={() => setChosen(null)}
      path={PATH} action={chosen?.blocked ? 'unblock' : 'block'} fields={{ guild: chosen?.guildId ?? '' }}
      confirm={`${verb} ${name}`} danger={!chosen?.blocked}
      success={`${name} is ${chosen?.blocked ? 'unblocked' : 'blocked'}.`}>
      <p>{chosen?.blocked
        ? <><strong>{name}</strong> can have its times listed on the scrim advert again, and RIONNAG can contact opponents for it.</>
        : <><strong>{name}</strong> comes off the scrim advert and its open opponent outreach ends. Nothing new is sent for it until you unblock it.</>}</p>
    </ConfirmDialog>
  </div>;
}
