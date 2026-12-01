import { AnimatePresence, motion } from 'motion/react';
import { useEffect, useState } from 'react';
import { timeLeft } from '../lib/format.ts';

/** Time until a start, updated each second; "Happening now" once it begins. */
export function Countdown({ start, end }: { start: number; end: number }) {
  const [now, setNow] = useState(() => Date.now() / 1000);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now() / 1000), 1000);
    return () => clearInterval(timer);
  }, []);
  if (now >= end) return <p className="countdown-done">Finished</p>;
  if (now >= start) return <p className="countdown-done">Happening now</p>;
  const parts = timeLeft(start - now);
  const spoken = parts.map(([value, unit]) => `${value} ${unit}`).join(' ');
  return <div className="countdown" role="timer" aria-label={`Starts in ${spoken}`}>
    {parts.map(([value, unit]) => <span key={unit} className="countdown-part" aria-hidden="true">
      <span className="countdown-value">
        <AnimatePresence initial={false} mode="popLayout">
          <motion.span key={value} initial={{ y: '-100%', opacity: 0 }} animate={{ y: 0, opacity: 1 }}
            exit={{ y: '100%', opacity: 0 }} transition={{ type: 'spring', stiffness: 360, damping: 34 }}>
            {String(value).padStart(2, '0')}
          </motion.span>
        </AnimatePresence>
      </span>
      <small>{unit}</small>
    </span>)}
  </div>;
}
