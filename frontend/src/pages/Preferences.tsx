/** Settings that belong to this device, for anyone, signed in or not. */
import '../styles/pages.css';
import { AppearanceChoices } from '../ui/appearance.tsx';

export function Component() {
  return <div className="stack prefs">
    <header className="page-head">
      <div>
        <h1>Settings</h1>
        <p>These stay on this device.</p>
      </div>
    </header>
    <section className="card"><AppearanceChoices /></section>
  </div>;
}
