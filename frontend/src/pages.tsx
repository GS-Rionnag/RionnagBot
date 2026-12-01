import { useRef, useState } from 'react';
import { DAY_NAMES } from '../../app/src/lib/availability.ts';
import type { Layout, Team } from './model.ts';
import { Action, Hidden } from './ui.tsx';

export type PublicData =
  | { view: 'about'; problem: string | null; returning: boolean }
  | { view: 'bad_invite' }
  | { view: 'sign_in'; problem: string | null; code: string }
  | { view: 'join_server'; server: string; discordInvite: string | null; code: string }
  | { view: 'unavailable'; code: string };

export function PublicHome({ data }: { data: PublicData }) {
  if (data.view === 'about') return <>
    <div className="columns landing">
      <section>
        {data.problem && <p className="notice error" role="alert">{data.problem}</p>}
        <h1>Practice matches for Marvel Rivals teams</h1>
        <p className="intro">Share your usual hours, find a lineup and join a practice match with your Discord team.</p>
        {data.returning ? <a className="button primary" href="/auth/login">Sign in with Discord</a> :
          <p><strong>Ask your team manager for the website invite link.</strong></p>}
      </section>
      <section className="sheet example"><p className="state">Example practice time</p><h2>Sunday · 7–9 PM</h2>
        <dl>{['Vanguard', 'Duelist', 'Strategist'].map((role, index) => <div className="ruled-row" key={role}>
          <dt>{role}</dt><dd>{index === 2 ? '1 of 2 · Open seat' : '2 of 2'}</dd></div>)}</dl>
      </section>
    </div>
    <details className="disclosure"><summary>How teams get started</summary>
      <ol><li>Add the bot to your Discord server and run <code>/setup</code>.</li>
        <li>Run <code>/team-invite</code> to get a private website link and share it with players.</li>
        <li>Players add their hours and choose a practice to join. A Manager can confirm a full lineup.</li></ol>
    </details>
    <p><a href="https://github.com/GS-Rionnag/RionnagBot" rel="noreferrer">Source code on GitHub</a></p>
  </>;
  if (data.view === 'bad_invite') return <><h1>This invite link isn't valid</h1><p>Ask a team Manager for a new link.</p><a href="/">Back to RIONNAG</a></>;
  if (data.view === 'sign_in') return <><h1>Join your team</h1>{data.problem && <p className="notice error" role="alert">{data.problem}</p>}
    <a className="button primary" href={`/auth/login?invite=${encodeURIComponent(data.code)}`}>Sign in with Discord</a></>;
  return <>
    <h1>{data.view === 'join_server' ? `Join ${data.server} on Discord first` : "Discord didn't answer"}</h1>
    {data.view === 'join_server' ? <p>{data.discordInvite ? 'Join the server, then come back and check your membership.' : 'Ask your team manager for the Discord server invite.'}</p> : <p>Please try again in a minute.</p>}
    <div className="input-row">
      {data.view === 'join_server' && data.discordInvite && <a className="button primary" href={data.discordInvite} rel="noreferrer">Join {data.server} on Discord</a>}
      <a className="button" href={`/?invite=${encodeURIComponent(data.code)}`}>{data.view === 'join_server' ? 'Check membership again' : 'Try again'}</a>
    </div>
  </>;
}

export type DashboardData = {
  name: string; canSearch: boolean; notice: string | null;
  games: { key: string; name: string; missing: string[]; week: { day: number; ranges: string[] }[];
    profile: { accountName: string | null; bestRole: string; secondRole: string | null; timeZone: string } | null }[];
};
export function Dashboard({ data, teams }: { data: DashboardData; teams: Team[] }) {
  return <>
    <h1>Welcome, {data.name}</h1>
    {data.notice && <p className="notice" role="status">{data.notice}</p>}
    <div className="columns">
      <section id="profiles"><h2>Your game profiles</h2>
        {data.games.map((game) => <article className="sheet" key={game.key}><h3>{game.name}</h3>
          {game.profile ? <>
            <p><strong>{game.profile.accountName ?? 'No game account'}</strong> · {game.profile.bestRole}{game.profile.secondRole && ` / ${game.profile.secondRole}`}</p>
            <p className="muted">{game.profile.timeZone.replaceAll('_', ' ')}</p>
            {game.week.map(({ day, ranges }) => <div key={day} className="week-row"><strong>{DAY_NAMES[day]}</strong><span>{ranges.join(', ')}</span></div>)}
            {!!game.missing.length && <p className="notice">Update {game.missing.join(', ')}.</p>}
            <p><a href={`/profile/${game.key}`}>{game.missing.length ? 'Finish setup' : 'View profile'}</a></p>
          </> : data.canSearch ? <a className="button primary" href={`/profile/${game.key}`}>Set up my profile</a> : <p>Join a team to set up your profile.</p>}
        </article>)}
      </section>
      <section><h2>Your teams</h2>{teams.length ? teams.map((team) => <a className="ruled-row team-link" href={`/team/${team.guildId}/scrims`} key={team.guildId}>
        {team.name}<span aria-hidden="true">→</span></a>) : <p>Ask your team manager for the website invite link.</p>}
        <p><a href="/account">Manage account</a></p>
      </section>
    </div>
  </>;
}

export type AccountData = { left: boolean; teams: (Team & { active: boolean; onlyManager: boolean; tier: string })[] };
export function Account({ data, layout, path }: { data: AccountData; layout: Layout; path: string }) {
  return <><h1>Your account</h1><p>Signed in as <strong>{layout.user?.displayName}</strong></p>
    {data.left && <p className="notice" role="status">You left the team. Your game profile is still saved.</p>}
    <section className="sheet"><h2>Team memberships</h2>
      {!data.teams.length && <p>You’re currently on no teams.</p>}
      {data.teams.map((team) => <article className="record" key={team.guildId}>
        <h3>{team.active ? <a href={`/team/${team.guildId}/scrims`}>{team.name}</a> : team.name}</h3>
        <p className="muted">{team.tier}{!team.active && ' · Inactive'}</p>
        {team.onlyManager ? <p>Make someone else a Manager in team settings before leaving.</p> :
          <details className="disclosure"><summary>Leave {team.name}</summary>
            <p>Your game profile stays saved. You’ll need a website invite to return.</p>
            <Action path={path} name="leave"><Hidden fields={{ guild: team.guildId }} /><button>Leave {team.name}</button></Action>
          </details>}
      </article>)}
    </section>
    <details className="disclosure" id="delete"><summary>Delete site account</summary>
      <p>This deletes your game profiles and schedules, removes you from every team on this site and signs you out.</p>
      <Action path={path} name="delete">
        <label className="check"><input type="checkbox" name="confirm" value="yes" required /> Yes, delete my site account</label>
        <button className="danger">Delete my site account</button>
      </Action>
    </details>
  </>;
}

export type SettingsData = {
  notice: string | null; range: { min: string; max: string }; inviteLink: string; ranks: string[];
  tiers: { value: string; label: string }[]; me: string;
  members: { discordId: string; name: string; account: string | null; tier: string; avatarUrl: string | null }[];
};
export function Settings({ data, team, path }: { data: SettingsData; team: Team; path: string }) {
  const invite = useRef<HTMLInputElement>(null);
  const [copy, setCopy] = useState('');
  return <>
    <div className="heading"><h1>{team.name} settings</h1><a href={`/team/${team.guildId}/scrims`}>Back to scrims</a></div>
    {data.notice && <p className="notice" role="status">{data.notice}</p>}
    <div className="columns">
      <div>
        <section className="sheet"><h2>Team invite</h2>
          <label>Website invite link<input ref={invite} readOnly value={data.inviteLink} onFocus={(event) => event.currentTarget.select()} /></label>
          <button onClick={async () => {
            try { await navigator.clipboard.writeText(data.inviteLink); setCopy('Invite copied.'); }
            catch { invite.current?.focus(); setCopy('Select and copy the invite link.'); }
          }}>Copy invite</button><p role="status">{copy}</p>
          <details className="disclosure"><summary>Replace invite</summary><p>The current link will stop working.</p>
            <Action path={path} name="invite"><label className="check"><input type="checkbox" required /> Replace the invite for {team.name}</label><button>Replace invite</button></Action>
          </details>
        </section>
        <section className="sheet"><h2>Opponent rank range</h2><Action path={path} name="range">
          <div className="input-row">{(['min', 'max'] as const).map((bound) => <label key={bound}>{bound === 'min' ? 'Lowest rank' : 'Highest rank'}
            <select name={bound} defaultValue={data.range[bound]}>{data.ranks.map((rank) => <option key={rank}>{rank}</option>)}</select>
          </label>)}</div><button className="primary">Save rank range</button>
        </Action></section>
      </div>
      <section className="sheet"><h2>Roster</h2>
        {data.members.map((member) => <article className="record" key={member.discordId}>
          <div className="identity">{member.avatarUrl && <img src={member.avatarUrl} alt="" width="36" height="36" loading="lazy" />}
            <div><h3>{member.name}{member.discordId === data.me && ' (you)'}</h3><p className="muted">{member.account ?? 'No game profile'}</p></div></div>
          <Action path={path} name="tier"><Hidden fields={{ member: member.discordId }} />
            <div className="input-row"><label>Tier of {member.name}<select name="tier" defaultValue={member.tier}>
              {data.tiers.map((tier) => <option key={tier.value} value={tier.value}>{tier.label}</option>)}</select></label><button>Save tier</button></div>
          </Action>
          <details className="disclosure"><summary>Remove {member.name}</summary>
            <p>Remove {member.name} from {team.name}. Their profile stays saved.</p>
            <Action path={path} name="remove"><Hidden fields={{ member: member.discordId }} /><button className="danger">Remove {member.name}</button></Action>
          </details>
        </article>)}
      </section>
    </div>
  </>;
}

export type OwnerData = { teams: (Team & { blocked: boolean; present: boolean; rankMin: string; rankMax: string; members: number; listed: number })[] };
export function Owner({ data, path }: { data: OwnerData; path: string }) {
  return <><h1>Platform teams</h1><p>Blocking pauses a team’s opponent outreach and advert listings.</p>
    {!data.teams.length && <p>No team has completed setup.</p>}
    {data.teams.map((team) => <article className="ruled-row" key={team.guildId}>
      <div><h2>{team.name}</h2><p>{team.rankMin}–{team.rankMax} · {team.members} members · {team.listed} listed times</p>
        <p className="muted">{team.present ? 'Bot present' : 'Bot absent'} · {team.blocked ? 'Outreach blocked' : 'Outreach enabled'}</p>
        <details><summary>Server ID</summary><code>{team.guildId}</code></details></div>
      <Action path={path} name={team.blocked ? 'unblock' : 'block'}><Hidden fields={{ guild: team.guildId }} />
        <button>{team.blocked ? 'Unblock' : 'Block'} {team.name}</button></Action>
    </article>)}
  </>;
}
