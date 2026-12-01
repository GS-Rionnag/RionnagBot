import { useState, useSyncExternalStore } from 'react';

const CHOICES = ['system', 'light', 'dark'] as const;
type Choice = (typeof CHOICES)[number];
const LABELS: Record<Choice, string> = { system: 'Auto', light: 'Light', dark: 'Dark' };

const listeners = new Set<() => void>();
const current = (): Choice => (document.documentElement.dataset.appearance as Choice | undefined) ?? 'system';

function choose(choice: Choice) {
  if (choice === 'system') delete document.documentElement.dataset.appearance;
  else document.documentElement.dataset.appearance = choice;
  try {
    localStorage.setItem('rionnag-appearance', choice);
  } catch {
    // The choice still holds until the page closes.
  }
  for (const listener of listeners) listener();
}

/** Auto, light or dark. The rail, the top bar and the visitor bar share one choice. */
export function Appearance() {
  const [name] = useState(() => `appearance-${Math.random().toString(36).slice(2, 8)}`);
  const value = useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, current);
  return <fieldset className="appearance">
    <legend className="visually-hidden">Appearance</legend>
    {CHOICES.map((choice) => <label key={choice}>
      <input type="radio" name={name} checked={choice === value} onChange={() => choose(choice)} />
      {LABELS[choice]}
    </label>)}
  </fieldset>;
}
