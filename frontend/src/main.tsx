import { lazy, Suspense, useEffect, useState, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { follow, json, RequestError } from './api.ts';
import type { Board, Layout, ProfileData, Team } from './model.ts';
import { Account, Dashboard, Owner, PublicHome, Settings, type AccountData, type DashboardData, type OwnerData, type PublicData, type SettingsData } from './pages.tsx';
import { Shell } from './ui.tsx';
import './match-sheet.css';

const Profile = lazy(() => import('./profile.tsx').then(({ Profile }) => ({ default: Profile })));
const Scrims = lazy(() => import('./board.tsx').then(({ Scrims }) => ({ default: Scrims })));
type Site<T> = { layout: Layout; page: T } | { redirect: string };
type Screen = { layout: Layout; content: ReactNode; title: string };

async function screen(signal: AbortSignal): Promise<Screen | null> {
  const { pathname, search } = window.location;
  const path = pathname.replace(/\/$/, '') || '/';
  const api = `/api/v1/site${path === '/' ? '' : path}${search}`;
  const teamMatch = /^\/team\/([^/]+)\/(scrims|settings)$/.exec(path);
  if (teamMatch?.[2] === 'scrims') {
    const [site, board] = await Promise.all([
      json<Site<DashboardData>>('/api/v1/site/dashboard', { signal }),
      json<Board>(`/api/v1/teams/${teamMatch[1]}/scrims${search}`, { signal })
    ]);
    if ('redirect' in site) { follow(site.redirect); return null; }
    const team = site.layout.teams.find(({ guildId }) => guildId === teamMatch[1]);
    if (!team) throw new RequestError(404, 'This page could not be found.');
    return { layout: { ...site.layout, currentTeam: team }, content: <Scrims team={team} initial={board} />, title: `Scrims · ${team.name}` };
  }
  const site = await json<Site<unknown>>(api, { signal });
  if ('redirect' in site) { follow(site.redirect); return null; }
  const { layout, page } = site;
  if (path === '/') return { layout, content: <PublicHome data={page as PublicData} />, title: '' };
  if (path === '/dashboard') return { layout, content: <Dashboard teams={layout.teams} data={page as DashboardData} />, title: 'Home' };
  if (path === '/account') return { layout, content: <Account data={page as AccountData} layout={layout} path={api} />, title: 'Account' };
  if (path === '/owner') return { layout, content: <Owner data={page as OwnerData} path={api} />, title: 'Platform teams' };
  if (/^\/profile\/[^/]+$/.test(path)) {
    const data = page as ProfileData;
    return { layout, content: <Profile data={data} path={api} />, title: `Your ${data.game.name} profile` };
  }
  if (teamMatch?.[2] === 'settings') {
    const data = page as SettingsData & { team?: Team };
    const team = data.team ?? layout.currentTeam ?? layout.teams.find(({ guildId }) => guildId === teamMatch[1]);
    if (!team) throw new RequestError(404, 'This page could not be found.');
    return { layout, content: <Settings data={data} team={team} path={api} />, title: `${team.name} settings` };
  }
  throw new RequestError(404, 'This page could not be found.');
}

function App() {
  const [loaded, setLoaded] = useState<Screen | null>(null);
  const [failure, setFailure] = useState<Error | null>(null);
  useEffect(() => {
    const controller = new AbortController();
    void screen(controller.signal).then((result) => {
      if (controller.signal.aborted || !result) return;
      document.title = [result.title, 'RIONNAG eSports'].filter(Boolean).join(' · ');
      setLoaded(result);
    }).catch((error: Error) => { if (!controller.signal.aborted) setFailure(error); });
    return () => controller.abort();
  }, []);
  const status = failure instanceof RequestError ? failure.status : 0;
  return <Shell layout={loaded?.layout}>
    {failure ? <><h1>{status === 404 ? 'Page not found' : status === 401 ? 'Sign in to continue' : 'Couldn’t load this page'}</h1>
      <p role="alert">{failure.message}</p><a className="button" href={status === 401 ? '/auth/login' : '/'}>{status === 401 ? 'Sign in with Discord' : 'Back to RIONNAG'}</a></> :
      <Suspense fallback={<p role="status">Loading…</p>}>{loaded?.content ?? <p role="status">Loading…</p>}</Suspense>}
  </Shell>;
}

createRoot(document.getElementById('root')!).render(<App />);
