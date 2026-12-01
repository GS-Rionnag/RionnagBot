/** Looking up a player's game account. Only ever on an explicit Search. */

export interface Player {
  uid: string;
  name: string;
  /** Sent back as the `account` field to claim this account. */
  token: string;
}

export type SearchResult =
  | { players: Player[]; message?: undefined }
  | { message: string; players?: undefined };

type Send = (url: string, init: RequestInit) => Promise<Response>;

const FAILED = 'Couldn’t search for accounts. Check your connection and try again.';

const isPlayer = (value: unknown): value is Player => {
  const player = value as Partial<Player> | null;
  return typeof player?.uid === 'string' && typeof player.name === 'string' && typeof player.token === 'string';
};

/** Null when the search was replaced or abandoned, which needs no message. */
export async function searchAccounts(
  username: string, signal: AbortSignal, send: Send = (url, init) => fetch(url, init)
): Promise<SearchResult | null> {
  try {
    const response = await send('/api/rivals-search', {
      method: 'POST', signal,
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ username: username.trim() })
    });
    const body = (await response.json().catch(() => null)) as { players?: unknown; message?: unknown } | null;
    if (signal.aborted) return null;
    if (response.ok && Array.isArray(body?.players)) return { players: body.players.filter(isPlayer) };
    return { message: !response.ok && typeof body?.message === 'string' ? body.message : FAILED };
  } catch {
    return signal.aborted ? null : { message: FAILED };
  }
}

export const searchSummary = (count: number) =>
  count ? `${count} ${count === 1 ? 'account' : 'accounts'} found. Pick yours below.`
    : 'No matching accounts. Check the spelling or try part of the name.';
