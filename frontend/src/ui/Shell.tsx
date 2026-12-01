/** The frame around every page: the purple rail on wide screens, a tab bar on phones. */
import { motion } from 'motion/react';
import { useEffect, useRef } from 'react';
import {
  Link, NavLink, ScrollRestoration, useLocation, useMatches, useNavigation, useOutlet
} from 'react-router';
import type { Layout } from '../lib/types.ts';
import { TeamIcon } from './TeamIcon.tsx';
import { CalendarIcon, ClockIcon, HomeIcon, RightIcon, ShieldIcon, SlidersIcon, Star, UserIcon } from './icons.tsx';

/** The layout of the page being shown; the last one seen when a page fails to load. */
function useLayout(): Layout | undefined {
  const last = useRef<Layout>(undefined);
  for (const match of useMatches()) {
    const data = match.loaderData as { layout?: Layout } | undefined;
    if (data?.layout) last.current = data.layout;
  }
  return last.current;
}

function Item({ to, icon, children, group }: { to: string; icon: React.ReactNode; children: React.ReactNode; group: string }) {
  return <NavLink to={to} end>
    {({ isActive }) => <>
      {isActive && <motion.span className="nav-pill" layoutId={group}
        transition={{ type: 'spring', stiffness: 480, damping: 38 }} />}
      {icon}<span>{children}</span>
    </>}
  </NavLink>;
}

const Brand = () => <Link className="brand" to="/"><Star /><span>RIONNAG <em>esports</em></span></Link>;

const SignOut = () => <form method="post" action="/auth/logout">
  <button className="btn-small btn-wide">Sign out</button>
</form>;

function Rail({ layout }: { layout: Layout }) {
  const profile = layout.profileGame ? `/profile/${layout.profileGame}` : '/dashboard';
  return <aside className="rail">
    <Brand />
    <nav aria-label="Main">
      <Item to="/dashboard" icon={<HomeIcon />} group="rail">Home</Item>
      <Item to={profile} icon={<ClockIcon />} group="rail">My hours</Item>
      {layout.owner && <Item to="/owner" icon={<ShieldIcon />} group="rail">Platform</Item>}
      {layout.teams.length > 0 && <p className="rail-heading">Teams</p>}
      {layout.teams.map((team) => <Item key={team.guildId} to={`/team/${team.guildId}/scrims`} group="rail"
        icon={<TeamIcon name={team.name} url={team.iconUrl} size={30} />}>
        {team.name}
      </Item>)}
    </nav>
    <div className="rail-foot">
      <NavLink to="/account" className="rail-user" end>
        {layout.user?.avatarUrl ? <img src={layout.user.avatarUrl} alt="" width="40" height="40" />
          : <span className="avatar" aria-hidden="true">{layout.user?.displayName.slice(0, 1).toUpperCase()}</span>}
        <span className="rail-user-text">
          <span className="name">{layout.user?.displayName}</span>
          <small>Account and settings</small>
        </span>
        <RightIcon />
      </NavLink>
      <SignOut />
    </div>
  </aside>;
}

function TabBar({ layout }: { layout: Layout }) {
  const team = layout.currentTeam ?? layout.teams[0];
  const profile = layout.profileGame ? `/profile/${layout.profileGame}` : '/dashboard';
  const { pathname } = useLocation();
  const settings = /^\/team\/([^/]+)\/(scrims|settings)$/.exec(pathname);
  return <nav className="tabbar" aria-label="Main">
    <Item to="/dashboard" icon={<HomeIcon />} group="tabs">Home</Item>
    {team && <Item to={`/team/${team.guildId}/scrims`} icon={<CalendarIcon />} group="tabs">Scrims</Item>}
    <Item to={profile} icon={<ClockIcon />} group="tabs">My hours</Item>
    {settings && layout.tier === 'manager' && <Item to={`/team/${settings[1]}/settings`} icon={<SlidersIcon />} group="tabs">Team</Item>}
    <Item to="/account" icon={<UserIcon />} group="tabs">Account</Item>
  </nav>;
}

export function Shell() {
  const layout = useLayout();
  const outlet = useOutlet();
  const { pathname } = useLocation();
  const loading = useNavigation().state !== 'idle';
  const main = useRef<HTMLElement>(null);
  const shown = useRef(pathname);
  const signed = Boolean(layout?.user);

  // A new page takes focus, so keyboard and screen reader users start at its content.
  useEffect(() => {
    if (shown.current === pathname) return;
    shown.current = pathname;
    main.current?.focus({ preventScroll: true });
  }, [pathname]);

  return <div className={`shell${signed ? ' shell-signed' : ''}`}>
    <a className="btn skip" href="#main">Skip to content</a>
    {loading && <motion.div className="loading-bar" initial={{ scaleX: 0 }} animate={{ scaleX: .9 }}
      transition={{ duration: 2.2, ease: 'easeOut' }} />}
    {signed ? <Rail layout={layout!} /> : <header className="visitor-bar"><Brand /></header>}
    <div className="grow">
      {signed && <header className="topbar"><Brand /></header>}
      <motion.main id="main" ref={main} tabIndex={-1} className="page" key={pathname}
        initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }}
        transition={{ duration: .32, ease: [.22, .8, .24, 1] }}>
        {outlet}
      </motion.main>
    </div>
    {!signed && <footer className="visitor-foot"><Link to="/settings">Settings</Link></footer>}
    {signed && <TabBar layout={layout!} />}
    <ScrollRestoration />
  </div>;
}
