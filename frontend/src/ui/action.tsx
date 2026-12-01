import { useCallback, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useLocation, useNavigate, useRevalidator } from 'react-router';
import { submit, type Outcome } from '../lib/api.ts';
import { useToast } from './toast.tsx';

/**
 * Runs one form action at a time. A redirect is followed and the page's data read again; a
 * failure that carries no message of its own is shown as a toast. Resolves to null when the
 * action did not finish.
 */
export function useAction() {
  const navigate = useNavigate();
  const location = useLocation();
  const { revalidate } = useRevalidator();
  const toast = useToast();
  const lock = useRef(false);
  const [pending, setPending] = useState(false);

  const run = useCallback(async (
    path: string, fields: FormData | Record<string, string>, action?: string,
    /** `stay` reads the data again where the viewer is instead of following a redirect. */
    options: { stay?: boolean } = {}
  ): Promise<Outcome | null> => {
    if (lock.current) return null;
    lock.current = true;
    setPending(true);
    try {
      const outcome = await submit(path, fields, action);
      if (outcome.redirect !== undefined && options.stay && !outcome.redirect.startsWith('/auth/')) {
        await revalidate();
      } else if (outcome.redirect !== undefined) {
        const next = new URL(outcome.redirect, window.location.origin);
        // Sign-in routes belong to the server.
        if (next.pathname.startsWith('/auth/')) window.location.assign(outcome.redirect);
        else if (next.pathname === location.pathname && next.search === location.search) await revalidate();
        else await navigate(outcome.redirect, { replace: next.pathname === location.pathname, preventScrollReset: next.pathname === location.pathname });
      }
      return outcome;
    } catch (error) {
      toast(error instanceof Error ? error.message : 'That didn’t work. Try again.', 'error');
      return null;
    } finally {
      lock.current = false;
      setPending(false);
    }
  }, [navigate, location, revalidate, toast]);

  return { run, pending };
}

/**
 * A form that posts to `path`. Hidden inputs and the pressed button's name and value are sent.
 * `onDone` receives the outcome; a message the server explains is shown under the form.
 */
export function ActionForm({ path, action, children, onDone, className, success }: {
  path: string;
  action?: string;
  children: ReactNode | ((pending: boolean) => ReactNode);
  onDone?: (outcome: Outcome) => void;
  className?: string;
  /** Shown as a toast after the action succeeds. */
  success?: string;
}) {
  const { run, pending } = useAction();
  const toast = useToast();
  const [message, setMessage] = useState<string | null>(null);
  async function send(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const submitter = (event.nativeEvent as SubmitEvent).submitter;
    const outcome = await run(path, new FormData(event.currentTarget, submitter), action);
    if (!outcome) return;
    setMessage(outcome.data?.message ?? null);
    if (success && !outcome.failed) toast(success);
    onDone?.(outcome);
  }
  return <form method="post" className={className} onSubmit={send} aria-busy={pending}>
    <fieldset disabled={pending} style={{ display: 'contents' }}>
      {typeof children === 'function' ? children(pending) : children}
    </fieldset>
    {message && <p className="notice notice-error" role="alert">{message}</p>}
  </form>;
}

export const Hidden = ({ fields }: { fields: Record<string, string | number | null | undefined> }) =>
  Object.entries(fields).map(([name, value]) => <input key={name} type="hidden" name={name} value={value ?? ''} />);
