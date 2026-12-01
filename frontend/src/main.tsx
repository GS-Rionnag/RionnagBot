import '@fontsource-variable/bricolage-grotesque/standard.css';
import '@fontsource-variable/figtree';
import './styles/base.css';
import './styles/shell.css';
import './styles/constellation.css';
import { MotionConfig } from 'motion/react';
import { createRoot } from 'react-dom/client';
import { createBrowserRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import * as loaders from './loaders.ts';
import { Failure, NotFound } from './ui/Failure.tsx';
import { Star } from './ui/icons.tsx';
import { Shell } from './ui/Shell.tsx';
import { Toasts } from './ui/toast.tsx';

// A new build replaces the files an open tab expects: load the page again rather than fail.
window.addEventListener('vite:preloadError', (event) => {
  event.preventDefault();
  const last = Number(sessionStorage.getItem('rionnag-reloaded') ?? 0);
  if (Date.now() - last > 10_000) {
    sessionStorage.setItem('rionnag-reloaded', String(Date.now()));
    window.location.reload();
  }
});

const Splash = () => <div className="splash" role="status"><Star /><span className="visually-hidden">Loading</span></div>;

const page = (title: string) => ({ handle: { title } });

const router = createBrowserRouter([{
  element: <Shell />,
  HydrateFallback: Splash,
  children: [{
    errorElement: <Failure />,
    children: [
      { path: '/', loader: loaders.home, lazy: () => import('./pages/Landing.tsx'), ...page('') },
      { path: '/dashboard', loader: loaders.dashboard, lazy: () => import('./pages/Home.tsx'), ...page('Home') },
      { path: '/settings', lazy: () => import('./pages/Preferences.tsx'), ...page('Settings') },
      { path: '/signed-in', lazy: () => import('./pages/SignedIn.tsx'), ...page('Signed in') },
      { path: '/account', loader: loaders.account, lazy: () => import('./pages/Account.tsx'), ...page('Account') },
      { path: '/owner', loader: loaders.owner, lazy: () => import('./pages/Owner.tsx'), ...page('Platform') },
      { path: '/profile/:game', loader: loaders.profile, lazy: () => import('./profile/ProfilePage.tsx'), ...page('My hours') },
      { path: '/team/:guild/scrims', loader: loaders.scrims, lazy: () => import('./board/BoardPage.tsx'), ...page('Scrims') },
      { path: '/team/:guild/settings', loader: loaders.settings, lazy: () => import('./pages/Settings.tsx'), ...page('Team settings') },
      { path: '*', element: <NotFound /> }
    ]
  }]
}]);

// The tab's title follows the page.
router.subscribe(({ matches, navigation }) => {
  if (navigation.state !== 'idle') return;
  const title = (matches.at(-1)?.route.handle as { title?: string } | undefined)?.title;
  document.title = [title, 'RIONNAG esports'].filter(Boolean).join(' · ');
});

createRoot(document.getElementById('root')!).render(
  // Reduced motion keeps color and opacity changes and drops movement.
  <MotionConfig reducedMotion="user">
    <Toasts>
      <RouterProvider router={router} />
    </Toasts>
  </MotionConfig>
);
