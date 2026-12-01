import { useRef, useState, type FormEvent, type ReactNode } from 'react';
import { submitAction } from './api.ts';
import type { ActionData, Layout } from './model.ts';

export function Shell({ layout, children }: { layout?: Layout; children: ReactNode }) {
  const [theme, setTheme] = useState(() => document.documentElement.dataset.appearance ?? 'system');
  const appearance = <fieldset className="appearance"><legend>Appearance</legend>
    {['system', 'light', 'dark'].map((choice) => <label key={choice}>
      <input type="radio" name="theme" checked={choice === theme} onChange={() => {
        setTheme(choice);
        document.documentElement.dataset.appearance = choice;
        try { localStorage.setItem('rionnag-appearance', choice); } catch { /* Browser storage is optional. */ }
      }} /> {choice}
    </label>)}
  </fieldset>;
  return <>
    <a className="skip" href="#main">Skip to content</a>
    <header className="masthead">
      <div className="frame header-row">
        <a className="brand" href="/"><span aria-hidden="true">✦</span> RIONNAG <small>ESPORTS</small></a>
        {layout?.user && <nav aria-label="Main navigation">
          <a href="/dashboard">Home</a>
          <a href={layout.profileGame ? `/profile/${layout.profileGame}` : '/dashboard#profiles'}>Profile</a>
          {layout.teams.length > 0 && <details className="menu"><summary>{layout.currentTeam?.name ?? 'Teams'}</summary>
            <div>{layout.teams.map((team) => <a key={team.guildId} href={`/team/${team.guildId}/scrims`}>{team.name}</a>)}</div>
          </details>}
        </nav>}
        <details className="menu account-menu"><summary>{layout?.user ? 'Account' : 'Appearance'}</summary>
          <div>{layout?.user && <>
            <a href="/account">Manage account</a>
            {layout.owner && <a href="/owner">Platform teams</a>}
            <form method="POST" action="/auth/logout"><button className="quiet">Sign out</button></form>
          </>}{appearance}</div>
        </details>
      </div>
    </header>
    <main id="main" className="frame entrance" tabIndex={-1}>{children}</main>
  </>;
}

export const Hidden = ({ fields }: { fields: Record<string, string | number | undefined | null> }) =>
  Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value ?? ''} />);

export function Action({ path, name = 'default', children, onResult, prepare, disabled, onPending }: {
  path: string; name?: string;
  children: ReactNode | ((pending: boolean) => ReactNode);
  onResult?: (data: ActionData) => void;
  prepare?: (form: FormData) => void;
  disabled?: boolean;
  onPending?: (pending: boolean) => void;
}) {
  const lock = useRef(false);
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (lock.current || disabled) return;
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const form = new FormData(event.currentTarget, submitter);
    prepare?.(form);
    lock.current = true;
    setPending(true);
    onPending?.(true);
    setMessage(null);
    try {
      const result = await submitAction(path, name, form);
      setMessage(result.message ?? null);
      onResult?.(result);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not save. Please try again.');
    } finally {
      lock.current = false;
      setPending(false);
      onPending?.(false);
    }
  }
  return <form method="POST" onSubmit={submit} aria-busy={pending}>
    <fieldset className="action-fields" disabled={pending || disabled}>{typeof children === 'function' ? children(pending) : children}</fieldset>
    {message && <p className="notice error" role="alert">{message}</p>}
  </form>;
}
