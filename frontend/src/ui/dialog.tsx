import { useEffect, useId, useRef, type ReactNode } from 'react';
import { CloseIcon } from './icons.tsx';

/** A modal dialog. The native element traps focus, closes on Escape and returns focus. */
export function Dialog({ open, title, onClose, children }: {
  open: boolean; title: string; onClose: () => void; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const heading = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);
  return <dialog ref={ref} className="sheet-dialog" aria-labelledby={heading} onClose={onClose}
    onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
    {open && <div className="stack">
      <div className="row row-between">
        <h2 id={heading}>{title}</h2>
        <button type="button" className="btn-quiet btn-icon" onClick={onClose} aria-label="Close"><CloseIcon /></button>
      </div>
      {children}
    </div>}
  </dialog>;
}
