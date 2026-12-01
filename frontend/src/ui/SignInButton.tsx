/**
 * "Sign in with Discord", in a small window so the page behind it stays where it is. The window
 * reports back by message (or a broadcast, where a browser has cut the two apart), and this page
 * carries on. If the browser blocks the window, the sign-in happens in this tab instead.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import {
  afterSignIn, FAILURE_TEXT, parseSignIn, popupFeatures, readSignInMessage, SIGN_IN_CHANNEL,
  signInUrl, type SignInResult
} from '../lib/signin.ts';
import { AlertIcon } from './icons.tsx';

export function SignInButton({ invite, className = 'btn btn-sky btn-large', children = 'Sign in with Discord' }: {
  invite?: string;
  className?: string;
  children?: ReactNode;
}) {
  const navigate = useNavigate();
  const [waiting, setWaiting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const popup = useRef<Window | null>(null);

  useEffect(() => {
    const done = (result: SignInResult) => {
      popup.current = null;
      setWaiting(false);
      if (result.ok) void navigate(afterSignIn(result.invite ?? invite), { replace: true });
      else setProblem(FAILURE_TEXT[result.error]);
    };
    const onMessage = (event: MessageEvent) => {
      const result = readSignInMessage(event, popup.current, window.location.origin);
      if (result) done(result);
    };
    const channel = new BroadcastChannel(SIGN_IN_CHANNEL);
    channel.onmessage = (event) => {
      const result = parseSignIn(event.data);
      if (result) done(result);
    };
    window.addEventListener('message', onMessage);
    return () => {
      window.removeEventListener('message', onMessage);
      channel.close();
    };
  }, [invite, navigate]);

  // Closing the window without finishing puts the button back.
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => {
      if (popup.current?.closed) {
        popup.current = null;
        setWaiting(false);
      }
    }, 700);
    return () => clearInterval(timer);
  }, [waiting]);

  function open() {
    setProblem(null);
    const opened = window.open(signInUrl({ invite, popup: true }), 'rionnag-sign-in', popupFeatures(window));
    if (!opened) {
      window.location.assign(signInUrl({ invite }));
      return;
    }
    popup.current = opened;
    setWaiting(true);
    opened.focus();
  }

  return <div className="signin">
    <button type="button" className={className} disabled={waiting} onClick={open}>
      {waiting ? 'Waiting for Discord…' : children}
    </button>
    <p className="small muted signin-note" role="status">
      {waiting
        ? 'Finish signing in in the Discord window. This page continues by itself.'
        : 'A small Discord window opens. Approve it there and you come straight back.'}
    </p>
    {waiting && <p className="small"><a href={signInUrl({ invite })}>The window didn’t open? Sign in in this tab</a></p>}
    {problem && <p className="notice notice-error" role="alert"><AlertIcon /><span>{problem}</span></p>}
  </div>;
}
