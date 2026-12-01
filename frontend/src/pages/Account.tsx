/** The player's teams, leaving them, signing out and deleting the account. */
import '../styles/pages.css';
import { useState } from 'react';
import { Link, useLoaderData } from 'react-router';
import type { AccountLoad } from '../loaders.ts';
import type { AccountPage } from '../lib/types.ts';
import { ActionForm } from '../ui/action.tsx';
import { TeamIcon } from '../ui/TeamIcon.tsx';
import { AppearanceChoices } from '../ui/appearance.tsx';
import { Dialog } from '../ui/dialog.tsx';
import { AlertIcon, CheckIcon, ShieldIcon, SlidersIcon } from '../ui/icons.tsx';
import { timeLink } from './model.ts';
import { Avatar, ConfirmDialog } from './parts.tsx';

const PATH = '/api/v1/site/account';

type Membership = AccountPage['teams'][number];

export function Component() {
  const { layout, page } = useLoaderData() as AccountLoad;
  const name = layout.user?.displayName ?? 'you';
  const [leaving, setLeaving] = useState<Membership | null>(null);
  const [deleting, setDeleting] = useState(false);

  return <div className="acct">
    <header className="acct-head">
      <Avatar name={name} url={layout.user?.avatarUrl} size={72} />
      <div className="grow">
        <h1>Your account</h1>
        <p className="muted">Signed in with Discord as <strong>{name}</strong></p>
      </div>
      {/* Phones have no side rail, so signing out lives here too. */}
      <form method="post" action="/auth/logout"><button>Sign out</button></form>
    </header>

    {page.left && <p className="notice" role="status">
      <CheckIcon /><span>You left the team. Your game profile is still saved.</span>
    </p>}

    <section className="card" aria-labelledby="acct-look"><h2 id="acct-look" className="visually-hidden">Appearance</h2><AppearanceChoices /></section>

    <section className="card" aria-labelledby="acct-teams">
      <h2 id="acct-teams">Your teams</h2>
      {page.teams.length ? <ul className="acct-teams">
        {page.teams.map((team) => <li key={team.guildId}>
          <TeamIcon name={team.name} url={team.iconUrl} size={48} />
          <div className="acct-team grow">
            <h3>{team.active ? <Link to={timeLink(team.guildId)}>{team.name}</Link> : team.name}</h3>
            <div className="row">
              <span className="chip">{team.tier}</span>
              {!team.active && <span className="chip"><AlertIcon />Inactive</span>}
            </div>
            {team.onlyManager && <p className="small">
              You are the only manager. Make someone else a manager before you leave.
            </p>}
          </div>
          <div className="row">
            {team.active && team.tier === 'Manager' &&
              <Link className="btn" to={`/team/${encodeURIComponent(team.guildId)}/settings`}>
                <SlidersIcon />Settings<span className="visually-hidden"> for {team.name}</span>
              </Link>}
            {!team.onlyManager && <button type="button" onClick={() => setLeaving(team)}>
              Leave<span className="visually-hidden"> {team.name}</span>
            </button>}
          </div>
        </li>)}
      </ul> : <p>You are not on a team. Ask your team manager for the website invite link.</p>}
    </section>

    {(layout.profileGame || layout.owner) && <div className="row">
      {layout.profileGame &&
        <Link className="btn" to={`/profile/${layout.profileGame}`}>Your game profile</Link>}
      {layout.owner && <Link className="btn" to="/owner"><ShieldIcon />Manage platform teams</Link>}
    </div>}

    <section className="card acct-delete" id="delete" aria-labelledby="acct-delete">
      <div className="grow">
        <h2 id="acct-delete">Delete your account</h2>
        <p>
          This deletes your game profiles and schedules, removes you from every team on this site
          and signs you out. Your Discord account is never deleted.
        </p>
      </div>
      <button type="button" className="btn-danger" onClick={() => setDeleting(true)}>Delete account…</button>
    </section>

    <ConfirmDialog open={leaving !== null} title={`Leave ${leaving?.name ?? 'team'}?`}
      onClose={() => setLeaving(null)} path={PATH} action="leave" fields={{ guild: leaving?.guildId ?? '' }}
      confirm={`Leave ${leaving?.name ?? 'team'}`} danger success={`You left ${leaving?.name ?? 'the team'}.`}>
      <p>Your game profile stays saved. To come back you will need the team’s website invite link.</p>
    </ConfirmDialog>

    <Dialog open={deleting} title="Delete your site account?" onClose={() => setDeleting(false)}>
      <DeleteForm onCancel={() => setDeleting(false)} />
    </Dialog>
  </div>;
}

/** Mounted only while the dialog is open, so the box starts unticked every time. */
function DeleteForm({ onCancel }: { onCancel: () => void }) {
  const [agreed, setAgreed] = useState(false);
  return <>
    <p>
      Your game profiles and schedules are deleted, you are removed from every team on this site and
      you are signed out. This cannot be undone. Your Discord account is not touched.
    </p>
    <ActionForm path={PATH} action="delete" className="pg-confirm" success="Your site account is deleted.">
      {(pending) => <>
        <label className="check">
          <input type="checkbox" name="confirm" value="yes" required checked={agreed}
            onChange={(event) => setAgreed(event.target.checked)} />
          Yes, delete my site account
        </label>
        <div className="row">
          <button className="btn-danger" disabled={!agreed}>{pending ? 'Deleting…' : 'Delete my account'}</button>
          <button type="button" className="btn-quiet" onClick={onCancel}>Cancel</button>
        </div>
      </>}
    </ActionForm>
  </>;
}
