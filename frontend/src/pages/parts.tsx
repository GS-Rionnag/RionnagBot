/** Small pieces the pages in this folder share. */
import { useState, type ReactNode } from 'react';
import type { Outcome } from '../lib/api.ts';
import { ActionForm, Hidden } from '../ui/action.tsx';
import { Dialog } from '../ui/dialog.tsx';
import { initial } from './model.ts';

/** A member's Discord picture, or their initial when there is none or it will not load. */
export function Avatar({ name, url, size = 44 }: { name: string; url?: string | null; size?: number }) {
  const [broken, setBroken] = useState<string | null>(null);
  const style = { width: size, height: size };
  return url && url !== broken
    ? <img className="pg-avatar" src={url} alt="" style={style} width={size} height={size}
      loading="lazy" onError={() => setBroken(url)} />
    : <span className="pg-avatar" style={{ ...style, fontSize: size * .42 }} aria-hidden="true">{initial(name)}</span>;
}

/** One action behind a question that names what it will change. */
export function ConfirmDialog({ open, title, onClose, path, action, fields = {}, confirm, danger, success, onDone, children }: {
  open: boolean;
  title: string;
  onClose: () => void;
  path: string;
  action: string;
  fields?: Record<string, string>;
  /** The words on the button that goes ahead. */
  confirm: string;
  danger?: boolean;
  success?: string;
  onDone?: (outcome: Outcome) => void;
  /** What will happen. */
  children: ReactNode;
}) {
  return <Dialog open={open} title={title} onClose={onClose}>
    {children}
    <ActionForm path={path} action={action} className="pg-confirm" success={success} onDone={(outcome) => {
      onDone?.(outcome);
      // A refusal stays open, with the server's explanation under the buttons.
      if (!outcome.failed) onClose();
    }}>
      {(pending) => <>
        <Hidden fields={fields} />
        <div className="row">
          <button className={danger ? 'btn-danger' : 'btn-primary'}>{pending ? 'Working…' : confirm}</button>
          <button type="button" className="btn-quiet" onClick={onClose}>Cancel</button>
        </div>
      </>}
    </ActionForm>
  </Dialog>;
}
