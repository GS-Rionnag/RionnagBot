/** The signed-in start page: the next scrim, each team's best time and the player's profile. */
import '../styles/pages.css';
import { motion } from 'motion/react';
import { Link, useLoaderData, useRevalidator } from 'react-router';
import { DAY_NAMES } from '../../../app/src/lib/availability.ts';
import { ROLE_LABELS } from '../../../app/src/lib/scrims.ts';
import { zoneLabel } from '../../../app/src/lib/time.ts';
import { freeCounts } from '../board/model.ts';
import type { DashboardLoad, TeamTime } from '../loaders.ts';
import { dayLabel, localDate, range } from '../lib/format.ts';
import { seats } from '../lib/lineup.ts';
import type { DashboardPage } from '../lib/types.ts';
import { TeamIcon } from '../ui/TeamIcon.tsx';
import { Constellation } from '../ui/Constellation.tsx';
import { Countdown } from '../ui/countdown.tsx';
import { AlertIcon, CheckIcon, RoleGlyph } from '../ui/icons.tsx';
import {
  fullTeamStarts, nextConfirmed, promisingTime, roleFromLabel, timeLink, timeStatus, type NextScrim
} from './model.ts';

type Game = DashboardPage['games'][number];
/** False while the player has no time zone saved, so the server answered in UTC. */
type Zoned = (gameKey: string) => boolean;

export function Component() {
  const { page, teams } = useLoaderData() as DashboardLoad;
  const now = Date.now() / 1000;
  const next = nextConfirmed(teams, now);
  const promising = next ? null : promisingTime(teams, now);
  const zoned: Zoned = (key) => page.games.some((game) => game.key === key && game.profile);
  const zone = page.games.find((game) => game.profile)?.profile?.timeZone;
  const toSetUp = page.games.filter((game) => !game.profile && page.canSearch);
  const toFinish = page.games.filter((game) => game.profile && game.missing.length);
  const profiles = page.games.filter((game) => game.profile || !page.canSearch);

  return <div className="home">
    <header className="page-head">
      <div>
        <h1>Hi, {page.name}</h1>
        {teams.length > 0 && <p>{zone ? `Times are on your clock, ${zoneLabel(zone)}.`
          : 'Times are in UTC until you save your time zone.'}</p>}
      </div>
    </header>

    {page.notice && <motion.p className="notice home-saved" role="status"
      initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }}><CheckIcon /><span>{page.notice}</span></motion.p>}

    {toSetUp.map((game) => <section key={game.key} className="sky home-setup" aria-labelledby={`setup-${game.key}`}>
      <div>
        <h2 id={`setup-${game.key}`}>Take your seat</h2>
        <p>Pick your {game.name} account, your role and your usual hours. One profile covers all your teams.</p>
      </div>
      <Link className="btn btn-sky btn-large" to={`/profile/${game.key}`}>Set up my profile</Link>
    </section>)}

    {toFinish.map((game) => <div key={game.key} className="notice home-finish">
      <AlertIcon />
      <div>
        <p><strong>Your {game.name} profile needs an update:</strong> {game.missing.join(', ')}.</p>
        <Link className="btn btn-primary" to={`/profile/${game.key}`}>Finish my profile</Link>
      </div>
    </div>)}

    {next ? <NextHero next={next} now={now} />
      : promising ? <PromisingHero {...promising} zoned={zoned} />
        : <EmptyHero teams={teams} game={page.games.find((game) => game.profile)} />}

    {teams.length > 0 && <section aria-labelledby="home-teams">
      <h2 id="home-teams">Your teams</h2>
      <ul className="home-teams">
        {teams.map((entry) => <TeamCard key={entry.team.guildId} entry={entry} zoned={zoned} />)}
      </ul>
    </section>}

    {profiles.length > 0 && <section className="stack" aria-labelledby="home-profile">
      <h2 id="home-profile">Your profile</h2>
      {profiles.map((game) => <Profile key={game.key} game={game} />)}
    </section>}
  </div>;
}

function When({ start, end, zone, utc }: { start: number; end?: number; zone: string; utc?: boolean }) {
  return <p className="home-when">
    <time dateTime={new Date(start * 1000).toISOString()}>
      <strong>{dayLabel(localDate(start, zone), 'long')}</strong>
      <span>{range(start, zone, end)}{utc && ' UTC'}</span>
    </time>
  </p>;
}

function NextHero({ next: { team, timeZone, booking }, now }: { next: NextScrim; now: number }) {
  const { startsAt, endsAt, role } = booking;
  return <section className="sky home-hero" aria-labelledby="home-hero">
    <div className="home-hero-text">
      <h2 id="home-hero">Your next scrim</h2>
      <p className="home-team-name"><TeamIcon name={team.name} url={team.iconUrl} size={28} />{team.name}</p>
      <When start={startsAt} end={endsAt} zone={timeZone} />
      <div className="row">
        <span className="chip chip-gold"><CheckIcon />Confirmed</span>
        <span className="role-chip" data-role={role}><RoleGlyph role={role} />You play {ROLE_LABELS[role]}</span>
      </div>
      {/* A start that has passed can no longer be asked for by time. */}
      <Link className="btn btn-sky btn-large" to={timeLink(team.guildId, startsAt > now ? startsAt : undefined)}>
        Open scrim
      </Link>
    </div>
    <div className="home-countdown">
      <motion.span className="home-seat" data-role={role} aria-hidden="true" initial={{ opacity: 0, scale: .4 }}
        animate={{ opacity: 1, scale: 1 }} transition={{ type: 'spring', stiffness: 220, damping: 16, delay: .15 }}>
        <RoleGlyph role={role} />
      </motion.span>
      <Countdown start={startsAt} end={endsAt} />
    </div>
  </section>;
}

function PromisingHero({ team, board, time, zoned }: NonNullable<ReturnType<typeof promisingTime>> & { zoned: Zoned }) {
  const seated = board.details?.seated ?? [];
  return <section className="sky home-hero" aria-labelledby="home-hero">
    <div className="home-hero-text">
      <h2 id="home-hero">{time.filled ? 'Closest to a full team' : 'A time your team could fill'}</h2>
      <p className="home-team-name">{team.name}</p>
      <When start={time.start} zone={board.timeZone} utc={!zoned(board.gameKey)} />
      <p>{timeStatus(time)}</p>
      {time.joined && <span className="chip chip-gold"><CheckIcon />You’ve joined this time</span>}
      <Link className="btn btn-sky btn-large" to={timeLink(team.guildId, time.start)}>See this time</Link>
    </div>
    <figure className="home-figure">
      <Constellation seats={seats(seated, freeCounts(time, seated))} label={`${team.name} lineup for this time`} />
      <figcaption>Lit seats have joined. Ringed seats could play.</figcaption>
    </figure>
  </section>;
}

function EmptyHero({ teams, game }: { teams: TeamTime[]; game: Game | undefined }) {
  const { revalidate, state } = useRevalidator();
  const unread = teams.length > 0 && teams.every(({ board }) => !board);
  const [title, text] = !teams.length
    ? ['Open your team’s invite link', 'Ask your team manager for the website invite link. Your teams and their times appear here once you join.']
    : unread
      ? ['Times didn’t load', 'Your teams’ times couldn’t be read just now.']
      : ['No open time yet', 'Nothing is open to join across your teams right now. Browse a team below, or add more hours so more times can fill.'];
  return <section className="sky home-hero home-empty" aria-labelledby="home-hero">
    <div className="home-hero-text">
      <h2 id="home-hero">{title}</h2>
      <p>{text}</p>
      {unread ? <button type="button" className="btn-sky btn" disabled={state !== 'idle'} onClick={() => void revalidate()}>
        {state === 'idle' ? 'Try again' : 'Trying…'}
      </button>
        : teams.length > 0 && game && <Link className="btn btn-sky" to={`/profile/${game.key}`}>Update my hours</Link>}
    </div>
  </section>;
}

function TeamCard({ entry: { team, board }, zoned }: { entry: TeamTime; zoned: Zoned }) {
  const time = board?.selected;
  const seated = board?.details?.seated ?? [];
  return <li className="card home-team">
    <div className="sky home-team-sky">
      {board
        ? <Constellation mini seats={time ? seats(seated, freeCounts(time, seated)) : seats([])}
          label={`${team.name} lineup`} />
        : <span className="home-team-unread" aria-hidden="true"><AlertIcon /></span>}
    </div>
    <div className="home-team-body">
      <h3 className="home-team-title"><TeamIcon name={team.name} url={team.iconUrl} size={30} />{team.name}</h3>
      {!board ? <p>This team’s times couldn’t be read just now.</p>
        : !time ? <p>No upcoming time has two mains of each role.</p>
          : <>
            <When start={time.start} zone={board.timeZone} utc={!zoned(board.gameKey)} />
            <p>{timeStatus(time)}{time.joined && '. You’ve joined'}</p>
          </>}
      {board && time && <p className="muted small">{fullTeamStarts(board.matchCount)}</p>}
      <Link className="btn" to={timeLink(team.guildId, time?.start)}>
        {time ? 'See this time' : 'Open scrims'}<span className="visually-hidden"> for {team.name}</span>
      </Link>
    </div>
  </li>;
}

function Profile({ game }: { game: Game }) {
  const { profile, week } = game;
  if (!profile) {
    return <p className="card">Join a team to set up your {game.name} profile.</p>;
  }
  const main = roleFromLabel(profile.bestRole);
  const second = roleFromLabel(profile.secondRole);
  return <article className="card home-profile">
    <div className="home-profile-who">
      {main && <span className="home-profile-glyph" data-role={main}><RoleGlyph role={main} /></span>}
      <div>
        <h3>{profile.accountName ?? 'No game account'}</h3>
        <p className="muted">{game.name}</p>
      </div>
      <div className="row">
        <span className="role-chip" data-role={main ?? undefined}>
          {main && <RoleGlyph role={main} />}Main: {profile.bestRole}
        </span>
        {profile.secondRole && <span className="role-chip" data-role={second ?? undefined}>
          {second && <RoleGlyph role={second} />}Second: {profile.secondRole}
        </span>}
      </div>
      {profile.answers.length > 0 && <dl className="home-answers">
        {profile.answers.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>}
      <Link className="btn" to={`/profile/${game.key}`}>Edit profile</Link>
    </div>
    <div>
      <h4>Usual hours</h4>
      <p className="muted small">{zoneLabel(profile.timeZone)}</p>
      {week.length ? <dl className="home-week">
        {week.map(({ day, ranges }) => <div key={day}>
          <dt>{DAY_NAMES[day]}</dt>
          <dd>{ranges.map((hours) => <span key={hours}>{hours}</span>)}</dd>
        </div>)}
      </dl> : <p>No weekly hours saved.</p>}
    </div>
  </article>;
}
