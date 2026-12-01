import { motion } from 'motion/react';
import { useId } from 'react';

/** A choice between a few views, with the selection sliding to the chosen one. */
export function Segmented<Value extends string>({ label, value, options, onChange, disabled }: {
  label: string;
  value: Value;
  options: readonly (readonly [Value, string])[];
  onChange: (value: Value) => void;
  disabled?: boolean;
}) {
  const id = useId();
  return <div className="segmented" role="group" aria-label={label}>
    {options.map(([key, text]) => <button key={key} type="button" aria-pressed={key === value}
      disabled={disabled} onClick={() => key !== value && onChange(key)}>
      {key === value && <motion.span className="segmented-pill" layoutId={id}
        transition={{ type: 'spring', stiffness: 500, damping: 38 }} />}
      <span>{text}</span>
    </button>)}
  </div>;
}
