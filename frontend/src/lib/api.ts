/** Talking to the backend, which the web server puts on this same origin. */
import type { ActionData } from './types.ts';

export class ApiError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

const SILENT = 'RIONNAG didn’t answer. Try again in a moment.';

type Answer = { redirect?: string; data?: ActionData; error?: string; message?: string };

async function read(response: Response) {
  const body = (await response.json().catch(() => null)) as Answer | null;
  if (body === null) throw new ApiError(response.status, SILENT);
  return body;
}

export async function get<T>(path: string, signal?: AbortSignal): Promise<T> {
  const response = await fetch(path, { signal, headers: { accept: 'application/json' } });
  const body = await read(response);
  if (!response.ok) throw new ApiError(response.status, body.error ?? body.message ?? SILENT);
  return body as T;
}

/** A path on this site, or null for anything that would leave it. */
export function localPath(value: string): string | null {
  if (!value.startsWith('/')) return null;
  const base = 'https://frontend.invalid';
  try {
    return new URL(value, base).origin === base ? value : null;
  } catch {
    return null;
  }
}

export type Outcome =
  | { redirect: string; data?: undefined; failed?: undefined }
  | { redirect?: undefined; data: ActionData; failed: boolean };

/** Sends a form action. A refusal that explains itself is returned rather than thrown. */
export async function submit(
  path: string, fields: FormData | Record<string, string>, action = 'default'
): Promise<Outcome> {
  let body: FormData;
  if (fields instanceof FormData) body = fields;
  else {
    body = new FormData();
    for (const [name, value] of Object.entries(fields)) body.set(name, value);
  }
  const url = action === 'default' ? path : `${path}?action=${encodeURIComponent(action)}`;
  const response = await fetch(url, { method: 'POST', body, headers: { accept: 'application/json' } });
  const answer = await read(response);
  if (answer.redirect !== undefined) {
    const redirect = localPath(answer.redirect);
    if (!redirect) throw new ApiError(502, SILENT);
    return { redirect };
  }
  const data = answer.data ?? {};
  if (!response.ok && !data.message && !data.errors) {
    throw new ApiError(response.status, answer.error ?? answer.message ?? SILENT);
  }
  return { data, failed: !response.ok };
}
