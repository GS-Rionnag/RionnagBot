/**
 * Game account search through the Python sidecar on this computer. The provider behind it
 * is slow and rate limited, so searches run one at a time and results are remembered.
 */
import type { Account } from '../forms/signup.ts';
import type { Logger } from '../log.ts';

export type SearchResult =
	| { ok: true; players: Account[] }
	| { ok: false; reason: 'invalid' | 'busy' | 'unavailable' };

export type RivalsSearch = (discordId: string, username: string) => Promise<SearchResult>;

const CACHE_MS = 5 * 60_000;
const CACHE_ENTRIES = 200;
/** One search running plus five waiting. */
const MAX_IN_LINE = 6;

/** The same names the sidecar accepts: printable, with plain spaces only. */
const searchable = (name: string) =>
	name.length > 0 && [...name].length <= 64 && !/(?! )[\p{C}\p{Z}]/u.test(name);

function readPlayers(body: unknown): Account[] | null {
	const rows = (body as { players?: unknown } | null)?.players;
	if (!Array.isArray(rows)) return null;
	const players: Account[] = [];
	for (const row of rows.slice(0, 10)) {
		const { uid, name } = (row ?? {}) as Record<string, unknown>;
		if (typeof uid !== 'string' || !/^\d{1,20}$/.test(uid)) return null;
		if (typeof name !== 'string' || !name || name.length > 100) return null;
		players.push({ uid, name });
	}
	return players;
}

export function createRivalsSearch(options: {
	port: number;
	log: Logger;
	fetchFn?: typeof fetch;
	now?: () => number;
	timeoutMs?: number;
}): RivalsSearch {
	const { port, log, fetchFn = fetch, now = Date.now, timeoutMs = 30_000 } = options;
	const cache = new Map<string, { players: Account[]; at: number }>();
	const searching = new Set<string>();
	let line: Promise<unknown> = Promise.resolve();
	let inLine = 0;

	const remembered = (query: string): SearchResult | null => {
		const known = cache.get(query);
		return known && now() - known.at < CACHE_MS ? { ok: true, players: known.players } : null;
	};

	async function ask(query: string): Promise<SearchResult> {
		const unavailable = (why: string): SearchResult => {
			// Never the response text: it holds player names.
			log.warn(`Account search failed: ${why}`);
			return { ok: false, reason: 'unavailable' };
		};
		try {
			const response = await fetchFn(`http://127.0.0.1:${port}/search`, {
				method: 'POST',
				headers: { 'content-type': 'application/json' },
				body: JSON.stringify({ username: query }),
				redirect: 'error',
				signal: AbortSignal.timeout(timeoutMs)
			});
			if (!response.ok) {
				const body = (await response.json().catch(() => null)) as { error?: unknown } | null;
				if (response.status === 503 && body?.error === 'search_busy') {
					return { ok: false, reason: 'busy' };
				}
				return unavailable(`the sidecar answered ${response.status}`);
			}
			const players = readPlayers(await response.json());
			if (!players) return unavailable('unexpected answer');
			if (players.length) {
				cache.delete(query);
				cache.set(query, { players, at: now() });
				if (cache.size > CACHE_ENTRIES) cache.delete(cache.keys().next().value!);
			}
			return { ok: true, players };
		} catch (error) {
			return unavailable(
				`no usable answer from the sidecar (${error instanceof Error ? error.name : 'error'}). ` +
					'Is SIDECAR_ENABLED=true and the sidecar running?'
			);
		}
	}

	return async (discordId, username) => {
		const query = username.trim();
		if (!searchable(query)) return { ok: false, reason: 'invalid' };
		const known = remembered(query);
		if (known) return known;
		if (searching.has(discordId) || inLine >= MAX_IN_LINE) return { ok: false, reason: 'busy' };
		searching.add(discordId);
		inLine++;
		const turn = line.then(() => remembered(query) ?? ask(query));
		line = turn;
		try {
			return await turn;
		} finally {
			inLine--;
			searching.delete(discordId);
		}
	};
}
