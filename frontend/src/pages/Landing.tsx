/** The front door: what RIONNAG is, and where a team's invite link leads. */
import '../styles/pages.css';
import { motion, useReducedMotion } from 'motion/react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useLoaderData } from 'react-router';
import type { HomeLoad } from '../loaders.ts';
import { seats } from '../lib/lineup.ts';
import type { HomePage } from '../lib/types.ts';
import { Constellation } from '../ui/Constellation.tsx';
import { AlertIcon, CalendarIcon, ClockIcon, LinkIcon, UserIcon } from '../ui/icons.tsx';
import { SignInButton } from '../ui/SignInButton.tsx';
import { countRoles, exampleLineup, initial, inviteHref, needsText } from './model.ts';

const SOURCE = 'https://github.com/GS-Rionnag/RionnagBot';

export function Component() {
  const { page } = useLoaderData() as HomeLoad;
  return page.view === 'about'
    ? <About problem={page.problem} returning={page.returning} />
    : <Invite page={page} />;
}

function About({ problem, returning }: { problem: string | null; returning: boolean }) {
  return <div className="landing">
    <div className="stack">
      {problem && <p className="notice notice-error" role="alert"><AlertIcon /><span>{problem}</span></p>}
      <Hero returning={returning} />
    </div>
    <HowItWorks />
    <Features />
    <p className="landing-source"><a href={SOURCE} rel="noreferrer">Source code on GitHub</a></p>
  </div>;
}

/** The page's one set piece: six example players join until the figure closes, then it rests. */
function useJoining() {
  const reduced = useReducedMotion();
  const [joined, setJoined] = useState(0);
  const shown = reduced ? 6 : joined;
  useEffect(() => {
    if (reduced || joined >= 6) return;
    const timer = setTimeout(() => setJoined(joined + 1), joined ? 750 : 550);
    return () => clearTimeout(timer);
  }, [joined, reduced]);
  return { joined: shown, replay: reduced ? null : () => setJoined(0) };
}

function Hero({ returning }: { returning: boolean }) {
  const { joined, replay } = useJoining();
  const lineup = exampleLineup(joined);
  const full = joined === 6;
  const state = full ? 'Full lineup' : needsText(countRoles(lineup));
  return <section className={`sky landing-hero${full ? ' is-full' : ''}`} aria-labelledby="landing-title">
    <div className="landing-pitch">
      <h1 id="landing-title">Find the hour your <span className="landing-mark">six line up</span></h1>
      <p>
        RIONNAG finds when your Marvel Rivals team can field two Vanguard, two Duelist and two
        Strategist mains for a two-hour practice match (scrim), then helps you find an opponent.
      </p>
      {returning
        ? <SignInButton />
        : <p className="landing-ask"><LinkIcon /><strong>Ask your team manager for the website invite link.</strong></p>}
    </div>
    <figure className="landing-figure">
      <Constellation seats={seats(lineup)} label="Example lineup" />
      <figcaption>
        <span className="chip">Example lineup</span>
        <span>Saturday, 8:00 – 10:00 PM</span>
        <motion.strong key={state} className="landing-state"
          initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }}>{state}</motion.strong>
        {/* Always there, so nothing moves and keyboard focus stays put while it replays. */}
        {replay && <button type="button" className="btn-quiet landing-replay" aria-disabled={!full}
          onClick={() => full && replay()}>Play the example again</button>}
      </figcaption>
    </figure>
  </section>;
}

const STEPS: readonly (readonly [string, ReactNode])[] = [
  ['Add the bot', <>A manager adds the bot to your Discord server and runs <code>/setup</code>.</>],
  ['Share the link', <>The manager runs <code>/team-invite</code> and shares that private website link with players.</>],
  ['Add your hours', 'Each player adds their game account, their role and the hours they are usually free each week.'],
  ['Line up and play', 'When six mains line up, players join, the team is listed or an opponent is contacted automatically, and a manager confirms.']
];

function HowItWorks() {
  return <section aria-labelledby="landing-how">
    <h2 id="landing-how">How it works</h2>
    <ol className="landing-steps" role="list">
      {STEPS.map(([title, text], index) => <li key={title}>
        <span className="landing-number" aria-hidden="true">{index + 1}</span>
        <div>
          <h3>{title}</h3>
          <p>{text}</p>
        </div>
      </li>)}
    </ol>
  </section>;
}

function Features() {
  return <section className="landing-features" aria-labelledby="landing-features">
    <h2 id="landing-features">What your team gets</h2>
    <dl>
      <div>
        <dt><CalendarIcon />A two-week night map</dt>
        <dd>See the next 14 nights at once, and how many of the six seats saved hours could fill at each time.</dd>
      </div>
      <div>
        <dt><ClockIcon />Paint your hours</dt>
        <dd>Drag, tap or use arrow keys to mark your usual week. Highlighted hours show where adding you would complete a lineup.</dd>
      </div>
      <div>
        <dt><UserIcon />Discord stays in the loop</dt>
        <dd>The bot sends scrim messages on Discord and keeps a team log in your server.</dd>
      </div>
    </dl>
  </section>;
}

/** One focused moment: a single thing to do with an invite link. */
function Gate({ emblem, title, children }: { emblem: ReactNode; title: string; children: ReactNode }) {
  return <section className="gate sky">
    <motion.span className="gate-emblem" aria-hidden="true" initial={{ opacity: 0, scale: .6 }}
      animate={{ opacity: 1, scale: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 20 }}>
      {emblem}
    </motion.span>
    <h1>{title}</h1>
    {children}
  </section>;
}

function Invite({ page }: { page: Exclude<HomePage, { view: 'about' }> }) {
  if (page.view === 'bad_invite') {
    return <Gate emblem={<LinkIcon />} title="This invite link isn’t valid">
      <p>It may have been replaced. Ask a team manager for a new link.</p>
      <div className="gate-actions"><Link className="btn" to="/">Back to RIONNAG</Link></div>
    </Gate>;
  }
  if (page.view === 'sign_in') {
    return <Gate emblem={<UserIcon />} title="You’re invited to join a team">
      {page.problem && <p className="notice notice-error" role="alert"><AlertIcon /><span>{page.problem}</span></p>}
      <p>A team manager sent you this link. Here’s what happens next:</p>
      <ol className="gate-steps">
        <li><strong>Sign in with Discord.</strong> RIONNAG only sees your Discord name, picture and ID, and never your messages.</li>
        <li><strong>Check your server.</strong> If you aren’t in the team’s Discord server yet, we show you how to join it.</li>
        <li><strong>Set up your profile once.</strong> Your game account, main role and usual hours, for every team you play with.</li>
      </ol>
      <div className="gate-actions">
        <SignInButton invite={page.code}>Continue with Discord</SignInButton>
      </div>
    </Gate>;
  }
  if (page.view === 'join_server') {
    return <Gate emblem={page.iconUrl ? <img className="team-icon" src={page.iconUrl} alt="" width="64" height="64" /> : initial(page.server)} title={`Join ${page.server} on Discord first`}>
      <p>{page.discordInvite
        ? 'Join the server, then come back here and check your membership.'
        : 'Ask your team manager for the Discord server invite, then come back here and check your membership.'}</p>
      <div className="gate-actions">
        {page.discordInvite && <a className="btn btn-sky btn-large" href={page.discordInvite} rel="noreferrer">
          Join the Discord server
        </a>}
        <a className="btn btn-large" href={inviteHref(page.code)}>Check membership again</a>
      </div>
    </Gate>;
  }
  return <Gate emblem={<AlertIcon />} title="Discord didn’t answer">
    <p>Your membership couldn’t be checked. Try again in a minute.</p>
    <div className="gate-actions"><a className="btn btn-sky btn-large" href={inviteHref(page.code)}>Try again</a></div>
  </Gate>;
}
