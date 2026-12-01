import { AnimatePresence, motion } from 'motion/react';
import { createContext, useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { AlertIcon, CheckIcon } from './icons.tsx';

type Tone = 'done' | 'error';
type Toast = { id: number; text: string; tone: Tone };

const Context = createContext<(text: string, tone?: Tone) => void>(() => {});

/** Says what just happened: `const toast = useToast(); toast('Invite copied.')`. */
export const useToast = () => useContext(Context);

export function Toasts({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([]);
  const next = useRef(0);
  const region = useRef<HTMLDivElement>(null);
  const latest = toasts.at(-1)?.id;
  // Shown in the browser's top layer, and raised again for each message, so an open dialog
  // cannot hide it.
  useLayoutEffect(() => {
    const element = region.current;
    if (!element?.showPopover || latest === undefined) return;
    if (element.matches(':popover-open')) element.hidePopover();
    element.showPopover();
  }, [latest]);
  const show = useCallback((text: string, tone: Tone = 'done') => {
    const id = ++next.current;
    setToasts((list) => [...list.slice(-2), { id, text, tone }]);
    setTimeout(() => setToasts((list) => list.filter((toast) => toast.id !== id)), tone === 'error' ? 8000 : 4500);
  }, []);
  return <Context.Provider value={show}>
    {children}
    <div ref={region} popover="manual" className="toasts" aria-live="polite">
      <AnimatePresence mode="popLayout">
        {toasts.map((toast) => <motion.div
          key={toast.id} layout className={`toast${toast.tone === 'error' ? ' toast-error' : ''}`}
          initial={{ opacity: 0, y: 24, scale: .94 }} animate={{ opacity: 1, y: 0, scale: 1 }}
          exit={{ opacity: 0, x: 60 }} transition={{ type: 'spring', stiffness: 420, damping: 32 }}>
          {toast.tone === 'error' ? <AlertIcon /> : <CheckIcon />}<span>{toast.text}</span>
        </motion.div>)}
      </AnimatePresence>
    </div>
  </Context.Provider>;
}
