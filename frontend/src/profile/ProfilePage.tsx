/** The player's profile for a game: account, roles and the hours they can usually play. */
import { Link, useLoaderData } from 'react-router';
import type { ProfileLoad } from '../loaders.ts';
import '../styles/profile.css';
import { Editor } from './Editor.tsx';

export function Component() {
  const data = useLoaderData() as ProfileLoad;
  const { page } = data;
  if (!page.canSearch && !page.saved) {
    return <section className="card stack">
      <h1>Join a team first</h1>
      <p>
        Open your team’s invite link to join. Your manager has it. Then come back here to set up
        your {page.game.name} profile.
      </p>
      <div className="row"><Link className="btn btn-primary" to="/dashboard">Go home</Link></div>
    </section>;
  }
  // A different player or game starts a fresh editor.
  return <Editor key={page.editorKey} data={data} />;
}
