/** Where a new player is on the way to a profile. Finished steps can be opened again. */
import { motion } from 'motion/react';
import { CheckIcon } from '../ui/icons.tsx';
import type { Section } from './draft.ts';

const NAMES: Record<Section, string> = {
  account: 'Account', role: 'Main role', hours: 'Weekly hours', details: 'Details'
};

export function Journey({ steps, current, onPick }: {
  steps: readonly Section[];
  current: number;
  onPick: (step: Section) => void;
}) {
  return <nav className="pf-journey" aria-label="Progress">
    <p className="small muted">Step {current + 1} of {steps.length}</p>
    <ol>
      {steps.map((step, index) => {
        const state = index < current ? 'done' : index === current ? 'current' : 'next';
        return <li key={step} data-state={state}>
          {index > 0 && <span className="pf-track" aria-hidden="true">
            <motion.span initial={false} animate={{ scaleX: index <= current ? 1 : 0 }}
              transition={{ duration: .4, ease: [.22, .8, .24, 1] }} />
          </span>}
          <button type="button" disabled={state === 'next'} aria-current={state === 'current' ? 'step' : undefined}
            onClick={() => state === 'done' && onPick(step)}>
            <motion.span className="pf-node" initial={false} animate={{ scale: state === 'current' ? 1.14 : 1 }}
              transition={{ type: 'spring', stiffness: 420, damping: 18 }}>
              {state === 'done' ? <CheckIcon /> : index + 1}
            </motion.span>
            <span>{NAMES[step]}{state === 'done' && <span className="visually-hidden">, done</span>}</span>
          </button>
        </li>;
      })}
    </ol>
  </nav>;
}
