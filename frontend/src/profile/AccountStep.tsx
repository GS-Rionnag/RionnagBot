/** Finding the player's game account, only when they press Search, and picking it from the list. */
import { motion } from 'motion/react';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CheckIcon, SearchIcon } from '../ui/icons.tsx';
import type { Draft, Game, Saved } from './draft.ts';
import { searchAccounts, searchSummary, type Player } from './search.ts';

/** The search lives with the editor, so going back finds the name and matches still there. */
export function useAccountSearch() {
  const [query, setQuery] = useState('');
  const [result, setResult] = useState<{ pending: boolean; failed: boolean; status: string; players: Player[] }>(
    { pending: false, failed: false, status: '', players: [] }
  );
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);

  async function find(event: FormEvent) {
    event.preventDefault();
    const name = query.trim();
    if (!name) return;
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setResult({ pending: true, failed: false, status: `Searching for ${name}…`, players: [] });
    const answer = await searchAccounts(name, controller.signal);
    if (!answer) return;
    setResult(answer.players
      ? { pending: false, failed: false, status: searchSummary(answer.players.length), players: answer.players }
      : { pending: false, failed: true, status: answer.message, players: [] });
  }

  return { query, setQuery, find, ...result };
}

export function AccountStep({ game, draft, saved, canSearch, search, onPick, onKeep }: {
  game: Game;
  draft: Draft;
  saved: Saved['account'];
  canSearch: boolean;
  search: ReturnType<typeof useAccountSearch>;
  onPick: (player: Player) => void;
  onKeep: () => void;
}) {
  return <div className="stack">
    {draft.account && <motion.div key={draft.account} className="sky pf-picked"
      initial={{ opacity: 0, scale: .95 }} animate={{ opacity: 1, scale: 1 }}>
      <motion.span className="pf-tick" initial={{ scale: 0, rotate: -60 }} animate={{ scale: 1, rotate: 0 }}
        transition={{ type: 'spring', stiffness: 380, damping: 18, delay: .08 }}><CheckIcon /></motion.span>
      <p className="grow">
        <span className="small muted">{draft.account === 'keep' ? 'Your saved account' : 'Selected account'}</span>
        <strong>{draft.accountName}</strong>
        <span className="small muted">ID {draft.accountUid}</span>
      </p>
    </motion.div>}
    {saved && draft.account !== 'keep' && <div className="row">
      <button type="button" onClick={onKeep}>Keep {saved.name}, your saved account</button>
    </div>}
    {canSearch ? <div className="card stack">
      <form className="pf-search" onSubmit={search.find} aria-busy={search.pending}>
        <label className="field grow">Your in-game name
          <input type="search" value={search.query} maxLength={64} required autoComplete="off"
            autoCapitalize="none" spellCheck={false} enterKeyHint="search"
            aria-describedby="pf-search-help"
            onChange={(event) => search.setQuery(event.target.value)} />
        </label>
        <button className={draft.account ? undefined : 'btn-primary'} disabled={search.pending}>
          <SearchIcon />{search.pending ? 'Searching…' : 'Search'}
        </button>
      </form>
      <p className="small muted pf-quiet-line" id="pf-search-help">{game.account.help}</p>
      <p className={search.failed ? 'notice notice-error' : 'pf-quiet-line'} role="status">{search.status}</p>
      {search.players.length > 0 && <ul className="pf-results">
        {search.players.map((player, index) => <motion.li key={player.uid}
          initial={{ opacity: 0, y: 12 }} animate={{ opacity: 1, y: 0 }}
          transition={{ delay: Math.min(index, 8) * .045 }}>
          <button type="button" aria-pressed={draft.accountUid === player.uid && draft.account !== ''}
            onClick={() => onPick(player)}>
            <span className="pf-initial" aria-hidden="true">{player.name.slice(0, 1).toUpperCase()}</span>
            <span className="grow">
              <span className="visually-hidden">Use </span>
              <strong>{player.name}</strong>
              <span className="small muted">ID {player.uid}</span>
            </span>
            {draft.accountUid === player.uid && draft.account !== '' && <CheckIcon />}
          </button>
        </motion.li>)}
      </ul>}
    </div> : <p className="notice">To search for a different account, join a team with its invite link first.</p>}
  </div>;
}
