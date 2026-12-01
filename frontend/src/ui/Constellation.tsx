/**
 * The product's picture: six seats set out like a team on the field. Vanguards in front,
 * Duelists on the flanks, Strategists at the back. Lit stars are players who joined, ringed
 * ones could play, dashed ones are open. Lines draw between joined neighbours, and the figure
 * closes in gold when all six are in. Every point of light is a seat or a person.
 */
import { AnimatePresence, motion } from 'motion/react';
import { ROLE_LABELS } from '../../../app/src/lib/scrims.ts';
import type { Seat } from '../lib/lineup.ts';
import { RoleGlyph } from './icons.tsx';

const WIDTH = 400;
const HEIGHT = 340;
/** In the order `seats()` gives: two Vanguards, two Duelists, two Strategists. */
const PLACES: readonly (readonly [number, number])[] = [
  [136, 62], [264, 48],
  [62, 170], [338, 158],
  [140, 272], [268, 262]
];
/** The ring that joins neighbours. */
const EDGES: readonly (readonly [number, number])[] = [[0, 1], [1, 3], [3, 5], [5, 4], [4, 2], [2, 0]];

const percent = (value: number, of: number) => `${(value / of) * 100}%`;

function describe(seats: readonly Seat[]) {
  return seats.map((seat) => {
    const who = seat.state === 'joined' ? `${seat.player.name}${seat.player.self ? ' (you)' : ''}`
      : seat.state === 'free' ? 'free, not joined' : 'open';
    return `${ROLE_LABELS[seat.role]}: ${who}`;
  }).join('; ');
}

export function Constellation({ seats, mini = false, label = 'Lineup' }: {
  seats: readonly Seat[];
  /** A small mark without names, for cards. */
  mini?: boolean;
  label?: string;
}) {
  const complete = seats.length === 6 && seats.every((seat) => seat.state === 'joined');
  return <div className={`constellation${mini ? ' constellation-mini' : ''}${complete ? ' complete' : ''}`}
    role="img" aria-label={`${label}. ${describe(seats)}.`}>
    <svg viewBox={`0 0 ${WIDTH} ${HEIGHT}`} aria-hidden="true">
      {EDGES.map(([from, to]) => {
        const states = [seats[from]?.state, seats[to]?.state];
        const lit = states.every((state) => state === 'joined');
        const could = !lit && states.every((state) => state !== 'open');
        return <g key={`${from}-${to}`}>
          <line className={could ? 'edge edge-could' : 'edge'}
            x1={PLACES[from][0]} y1={PLACES[from][1]} x2={PLACES[to][0]} y2={PLACES[to][1]} />
          <AnimatePresence>
            {lit && <motion.line className="edge edge-lit"
              x1={PLACES[from][0]} y1={PLACES[from][1]} x2={PLACES[to][0]} y2={PLACES[to][1]}
              initial={{ pathLength: 0, opacity: 0 }} animate={{ pathLength: 1, opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: .45, delay: .12 + from * .05, ease: [.22, .8, .24, 1] }} />}
          </AnimatePresence>
        </g>;
      })}
      <AnimatePresence>
        {complete && <motion.circle className="burst" cx={WIDTH / 2} cy={HEIGHT / 2 - 8} r={150}
          initial={{ opacity: .9, scale: .35 }} animate={{ opacity: 0, scale: 1.18 }} exit={{ opacity: 0 }}
          transition={{ duration: 1.1, delay: .45, ease: 'easeOut' }} />}
      </AnimatePresence>
    </svg>
    <AnimatePresence initial={!mini} mode="popLayout">
      {seats.map((seat, index) => {
        const [x, y] = PLACES[index];
        // A player keeps their star while the viewer moves between times, so it glides.
        const key = seat.state === 'joined' ? `player-${seat.player.name}` : `${seat.state}-${index}`;
        return <motion.span key={key} className={`seat seat-${seat.state}`} data-role={seat.role}
          style={{ x: '-50%', y: '-50%' }}
          initial={{ opacity: 0, scale: .2, left: percent(x, WIDTH), top: percent(y, HEIGHT) }}
          animate={{ opacity: 1, scale: 1, left: percent(x, WIDTH), top: percent(y, HEIGHT) }}
          exit={{ opacity: 0, scale: .4 }}
          transition={{ type: 'spring', stiffness: 300, damping: 24, delay: mini ? 0 : index * .035 }}
          aria-hidden="true">
          <span className="star"><RoleGlyph role={seat.role} /></span>
          {!mini && <span className="seat-name">
            {seat.state === 'joined' ? seat.player.self ? 'You' : seat.player.name
              : seat.state === 'free' ? 'Free' : ROLE_LABELS[seat.role]}
          </span>}
        </motion.span>;
      })}
    </AnimatePresence>
  </div>;
}
