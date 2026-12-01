/** Where the small sign-in window ends: it tells the page that opened it, then closes itself. */
import '../styles/pages.css';
import { useEffect } from 'react';
import { useSearchParams } from 'react-router';
import { afterSignIn, FAILURE_TEXT, SIGN_IN_CHANNEL, SIGN_IN_MESSAGE, type SignInFailure } from '../lib/signin.ts';
import { CheckIcon } from '../ui/icons.tsx';

export function Component() {
  const [params] = useSearchParams();
  const error = params.get('error');
  const invite = params.get('invite') ?? undefined;
  const failure = error ? (error in FAILURE_TEXT ? (error as SignInFailure) : 'unavailable') : null;
  const message = { type: SIGN_IN_MESSAGE, ok: !failure, error: failure ?? undefined, invite };

  useEffect(() => {
    // The opening page may be cut off by the browser, so the broadcast goes out as well.
    const channel = new BroadcastChannel(SIGN_IN_CHANNEL);
    channel.postMessage(message);
    channel.close();
    window.opener?.postMessage(message, window.location.origin);
    window.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return <section className="gate sky">
    <span className="gate-emblem" aria-hidden="true"><CheckIcon /></span>
    <h1>{failure ? 'Sign-in didn’t finish' : 'You’re signed in'}</h1>
    <p role="status">{failure ? FAILURE_TEXT[failure] : 'You can close this window and go back to RIONNAG.'}</p>
    <div className="gate-actions">
      <a className="btn btn-sky btn-large" href={failure ? `/?error=${failure}${invite ? `&invite=${encodeURIComponent(invite)}` : ''}` : afterSignIn(invite)}>
        Continue in this window
      </a>
    </div>
  </section>;
}
