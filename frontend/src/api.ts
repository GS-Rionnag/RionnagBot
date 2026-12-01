import { localRedirect, type ActionData } from './model.ts';

export class RequestError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

function errorMessage(payload: { message?: string; error?: string } | null, fallback: string) {
  return payload?.message ?? payload?.error ?? fallback;
}

export function follow(value: string) {
  const location = localRedirect(value);
  if (!location) throw new RequestError(502, 'The server returned an invalid destination.');
  const current = new URL(window.location.href);
  const next = new URL(location, current);
  if (current.pathname === next.pathname && current.search === next.search) {
    if (current.hash !== next.hash) window.history.replaceState(null, '', location);
    window.location.reload();
    return;
  }
  window.location.assign(location);
}

export async function json<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, headers: { Accept: 'application/json', ...init?.headers } });
  const data = await response.json().catch(() => null);
  if (!response.ok || data === null) {
    throw new RequestError(response.status, errorMessage(data, 'Could not load this page. Please try again.'));
  }
  return data as T;
}

export async function submitAction(path: string, action: string, form: FormData): Promise<ActionData> {
  const url = new URL(path, window.location.origin);
  if (action !== 'default') url.searchParams.set('action', action);
  const response = await fetch(url, { method: 'POST', body: form, headers: { Accept: 'application/json' } });
  const payload = await response.json().catch(() => null);
  if (!payload) throw new RequestError(response.status, 'Could not save. Please try again.');
  const data = payload.data ?? {};
  const redirect = payload.redirect;
  if (typeof redirect === 'string') follow(redirect);
  if (!response.ok && !data.message && !data.errors) {
    throw new RequestError(response.status, errorMessage(payload, 'Could not save. Please try again.'));
  }
  return data;
}
