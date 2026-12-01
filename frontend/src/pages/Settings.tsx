/** A team's invite link, opponent rank range and roster, for its managers. */
import '../styles/pages.css';
import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useRef, useState } from 'react';
import { TeamIcon } from '../ui/TeamIcon.tsx';
import { Link, useLoaderData, useParams, useSearchParams } from 'react-router';
import type { SettingsLoad } from '../loaders.ts';
import type { Outcome } from '../lib/api.ts';
import type { SettingsPage } from '../lib/types.ts';
import { ActionForm, Hidden } from '../ui/action.tsx';
import { AlertIcon, CheckIcon, CopyIcon, LeftIcon, SearchIcon } from '../ui/icons.tsx';
import { useToast } from '../ui/toast.tsx';
import { filterMembers, rangeSummary, rankGroups, savedToast } from './model.ts';
import { Avatar, ConfirmDialog } from './parts.tsx';

type Member = SettingsPage['members'][number];

/** Says what was saved, wherever on the page the player is. */
function useAnnounce() {
  const toast = useToast();
  return (outcome: Outcome) => {
    const said = savedToast(outcome.redirect);
    if (said) toast(said.text, said.tone);
  };
}

export function Component() {
  const { layout, page } = useLoaderData() as SettingsLoad;
  const { guild = '' } = useParams();
  const [search] = useSearchParams();
  const team = layout.team?.name ??
    layout.teams.find((entry) => entry.guildId === guild)?.name ?? 'Your team';
  const path = `/api/v1/site/team/${encodeURIComponent(guild)}/settings`;
  const warning = search.get('saved') === 'roles';

  return <div className="set">
    <header className="page-head">
      <div className="page-head-title">
        <TeamIcon name={team} url={layout.team?.iconUrl ?? layout.teams.find((entry) => entry.guildId === guild)?.iconUrl} size={64} />
        <div><h1>{team} settings</h1>
        <p>Invite players, choose opponent ranks and look after the roster.</p></div>
      </div>
      <Link className="btn" to={`/team/${encodeURIComponent(guild)}/scrims`}><LeftIcon />Back to scrims</Link>
    </header>

    {page.notice && <motion.p key={page.notice} className={`notice${warning ? ' notice-error' : ''}`} role="status"
      initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}>
      {warning ? <AlertIcon /> : <CheckIcon />}<span>{page.notice}</span>
    </motion.p>}

    <div className="set-grid">
      <div className="stack">
        <Invite link={page.inviteLink} path={path} />
        {/* A saved range starts the form again from what the server holds. */}
        <RankRange key={`${page.range.min}|${page.range.max}`} ranks={page.ranks} range={page.range} path={path} />
      </div>
      <Roster members={page.members} me={page.me} tiers={page.tiers} team={team} path={path} />
    </div>
  </div>;
}

function Invite({ link, path }: { link: string; path: string }) {
  const toast = useToast();
  const announce = useAnnounce();
  const field = useRef<HTMLInputElement>(null);
  const [copied, setCopied] = useState(false);
  const [replacing, setReplacing] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 3000);
    return () => clearTimeout(timer);
  }, [copied]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      toast('Invite copied.');
    } catch {
      field.current?.focus();
      field.current?.select();
      toast('Copying didn’t work. The link is selected, so you can copy it yourself.', 'error');
    }
  }

  return <section className="card stack" aria-labelledby="set-invite">
    <div>
      <h2 id="set-invite">Invite players</h2>
      <p className="muted">Share this private link. People in your Discord server who open it join the team.</p>
    </div>
    <div className="field">
      <label htmlFor="set-link">Website invite link</label>
      <input id="set-link" ref={field} readOnly value={link} onFocus={(event) => event.currentTarget.select()} />
    </div>
    <div className="row row-between">
      <button type="button" className="btn-primary" onClick={() => void copy()}>
        {copied ? <CheckIcon /> : <CopyIcon />}{copied ? 'Copied' : 'Copy invite'}
      </button>
      <button type="button" className="btn-quiet" onClick={() => setReplacing(true)}>Replace link</button>
    </div>
    <ConfirmDialog open={replacing} title="Replace the invite link?" onClose={() => setReplacing(false)}
      path={path} action="invite" confirm="Replace link" danger onDone={announce}>
      <p>The current link stops working. Anyone who still needs to join will need the new one.</p>
    </ConfirmDialog>
  </section>;
}

function RankRange({ ranks, range, path }: { ranks: string[]; range: SettingsPage['range']; path: string }) {
  const announce = useAnnounce();
  const [min, setMin] = useState(range.min);
  const [max, setMax] = useState(range.max);
  const summary = rangeSummary(ranks, min, max);
  const bounds = [
    ['min', 'Lowest rank', min, setMin],
    ['max', 'Highest rank', max, setMax]
  ] as const;

  return <section className="card stack" aria-labelledby="set-ranks">
    <div>
      <h2 id="set-ranks">Opponent ranks</h2>
      <p className="muted">RIONNAG looks for opponents whose adverts overlap this range.</p>
    </div>
    <ActionForm path={path} action="range" className="stack" onDone={announce}>
      <div className="set-bounds">
        {bounds.map(([name, label, value, change]) => <div className="field" key={name}>
          <label htmlFor={`set-${name}`}>{label}</label>
          <select id={`set-${name}`} name={name} value={value} onChange={(event) => change(event.target.value)}>
            {ranks.map((rank) => <option key={rank}>{rank}</option>)}
          </select>
        </div>)}
      </div>
      {/* A picture of the two choices; the sentence below says the same. */}
      <div className="set-track" aria-hidden="true">
        {rankGroups(ranks).map((group) => {
          const within = (index: number) => summary.valid && index >= summary.from && index <= summary.to;
          return <div key={group.name} className={`set-group${group.ranks.some(({ index }) => within(index)) ? ' on' : ''}`}>
            <span className="set-pips">
              {group.ranks.map(({ name, index }) =>
                <span key={name} className={`set-pip${within(index) ? ' on' : ''}`} title={name} />)}
            </span>
            <span className="set-group-name">{group.name}</span>
          </div>;
        })}
      </div>
      <p className={summary.valid ? 'set-summary' : 'set-summary notice notice-error'} role="status">{summary.text}</p>
      <button className="btn-primary" disabled={!summary.valid}>Save rank range</button>
    </ActionForm>
  </section>;
}

function Roster({ members, me, tiers, team, path }: {
  members: Member[]; me: string; tiers: SettingsPage['tiers']; team: string; path: string;
}) {
  const announce = useAnnounce();
  const [query, setQuery] = useState('');
  const [removing, setRemoving] = useState<Member | null>(null);
  const shown = filterMembers(members, query);

  return <section className="card stack set-roster" aria-labelledby="set-roster">
    <div className="row row-between">
      <h2 id="set-roster">Roster</h2>
      <span className="chip">{members.length} {members.length === 1 ? 'player' : 'players'}</span>
    </div>
    <div className="field">
      <label htmlFor="set-search">Search players</label>
      <span className="set-search">
        <SearchIcon />
        <input id="set-search" type="search" value={query} autoComplete="off" placeholder="Discord name or game account"
          onChange={(event) => setQuery(event.target.value)} />
      </span>
    </div>
    <p className="visually-hidden" role="status">
      {query.trim() && `${shown.length} of ${members.length} players shown`}
    </p>
    <ul className="set-members">
      <AnimatePresence initial={false} mode="popLayout">
        {shown.map((member) => <motion.li key={member.discordId} layout="position" className="set-member"
          initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, x: -24 }}>
          <Avatar name={member.name} url={member.avatarUrl} />
          <div className="set-who">
            <h3>{member.name}{member.discordId === me && ' (you)'}</h3>
            <p className="muted small">{member.account ?? 'No game profile yet'}</p>
          </div>
          {/* Keyed by the saved tier, so a save puts the choice back in step. */}
          <TierForm key={member.tier} member={member} self={member.discordId === me} tiers={tiers}
            path={path} onDone={announce} />
          <button type="button" className="btn-quiet set-remove" onClick={() => setRemoving(member)}>
            Remove<span className="visually-hidden"> {member.name}</span>
          </button>
        </motion.li>)}
      </AnimatePresence>
    </ul>
    {!shown.length && (query.trim()
      ? <div className="row">
        <p>No player matches “{query.trim()}”.</p>
        <button type="button" onClick={() => setQuery('')}>Clear search</button>
      </div>
      : <p>Nobody has joined yet. Share the invite link to add players.</p>)}
    <ConfirmDialog open={removing !== null} title={`Remove ${removing?.name ?? 'player'}?`}
      onClose={() => setRemoving(null)} path={path} action="remove"
      fields={{ member: removing?.discordId ?? '' }} confirm={`Remove ${removing?.name ?? 'player'}`}
      danger onDone={announce}>
      <p>
        <strong>{removing?.name}</strong> will be removed from <strong>{team}</strong>. Their game
        profile stays saved.
      </p>
      {removing?.discordId === me && <p className="notice">This is you. You will lose access to this team.</p>}
    </ConfirmDialog>
  </section>;
}

function TierForm({ member, self, tiers, path, onDone }: {
  member: Member; self: boolean; tiers: SettingsPage['tiers']; path: string; onDone: (outcome: Outcome) => void;
}) {
  const [tier, setTier] = useState<string>(member.tier);
  const changed = tier !== member.tier;
  return <ActionForm path={path} action="tier" className="set-tier" onDone={onDone}>
    <Hidden fields={{ member: member.discordId }} />
    <select name="tier" aria-label={`Tier for ${member.name}`} value={tier}
      onChange={(event) => setTier(event.target.value)}>
      {tiers.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
    </select>
    {changed && <motion.button className="btn-primary" initial={{ opacity: 0, scale: .8 }}
      animate={{ opacity: 1, scale: 1 }}>
      Save<span className="visually-hidden"> tier for {member.name}</span>
    </motion.button>}
    {changed && self && member.tier === 'manager' &&
      <p className="set-warning">Saving this ends your access to team settings.</p>}
  </ActionForm>;
}
