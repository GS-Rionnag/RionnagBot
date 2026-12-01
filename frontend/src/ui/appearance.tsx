import { useId, useSyncExternalStore } from 'react';

const CHOICES = [
  ['system', 'Match my device', 'Follows your phone or computer, day and night.'],
  ['light', 'Light', 'Pale lavender pages, always.'],
  ['dark', 'Dark', 'Deep night purple, always.']
] as const;
type Choice = (typeof CHOICES)[number][0];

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

/** Light, dark or whatever the device uses. Kept on this device; it changes at once. */
export function AppearanceChoices() {
  const name = useId();
  const value = useSyncExternalStore((listener) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  }, current);
  return <fieldset className="appearance-choices">
    <legend>Appearance</legend>
    <div className="appearance-grid">
      {CHOICES.map(([choice, label, help]) => <label key={choice} className="appearance-choice" data-choice={choice}>
        <input type="radio" name={name} checked={choice === value} onChange={() => choose(choice)} />
        <span className="appearance-swatch" aria-hidden="true" />
        <span><strong>{label}</strong><small>{help}</small></span>
      </label>)}
    </div>
  </fieldset>;
}
