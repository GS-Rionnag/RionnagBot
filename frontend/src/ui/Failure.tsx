import { isRouteErrorResponse, Link, useRouteError } from 'react-router';
import { ApiError } from '../lib/api.ts';

function explain(error: unknown) {
  const status = error instanceof ApiError ? error.status : isRouteErrorResponse(error) ? error.status : 0;
  if (status === 404) return { title: 'Page not found', text: error instanceof ApiError ? error.message : 'There is no page here.', status };
  if (status === 401) return { title: 'Sign in to continue', text: 'Your sign-in has ended.', status };
  if (status === 403) return { title: 'Not for your tier', text: (error as Error).message, status };
  return { title: 'This page didn’t load', text: error instanceof ApiError ? error.message : 'Check your connection and try again.', status };
}

/** A page that could not be shown, with the way forward. */
export function Failure() {
  const { title, text, status } = explain(useRouteError());
  return <section className="card stack failure">
    <h1>{title}</h1>
    <p role="alert">{text}</p>
    <div className="row">
      {status === 401 ? <a className="btn btn-primary" href="/auth/login">Sign in with Discord</a>
        : status === 404 || status === 403 ? <Link className="btn btn-primary" to="/dashboard">Go home</Link>
          : <button className="btn-primary" onClick={() => window.location.reload()}>Try again</button>}
    </div>
  </section>;
}

export function NotFound() {
  return <section className="card stack failure">
    <h1>Page not found</h1>
    <p>There is no page here.</p>
    <div className="row"><Link className="btn btn-primary" to="/">Back to RIONNAG</Link></div>
  </section>;
}
