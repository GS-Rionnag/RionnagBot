# Website (React)

What people see at esports.rionnag.net: React 19, React Router and Motion, built with Vite. It
talks only to the [API](../app/README.md#api), on the same origin so sign-in cookies work.

Needs Node 24. Install the app's dependencies too: the type check reads the API's own types.

```powershell
rtk proxy npm.cmd --prefix app ci
rtk proxy npm.cmd --prefix frontend ci
rtk proxy npm.cmd --prefix frontend test
rtk proxy npm.cmd --prefix frontend run build
```

## Try it without Discord

Build, then from `app/` start the preview: the real website and API with a stand-in for Discord,
no bot and no sidecar, in a temporary folder that is deleted on exit.

```powershell
rtk proxy node tests/browser-fixture.ts 5201
rtk proxy node tests/browser-fixture.ts 5201 --copy ../data/esports.sqlite3
```

The second form works on a private copy of an existing database (the source is only read, and
its sign-ins are removed from the copy). Open `http://127.0.0.1:5201/__fixture` and pick who to
sign in as.

For live reload, run the API (`rtk proxy npm.cmd --prefix app run dev`) with `PUBLIC_ORIGIN`
set to `http://localhost:5173`, then start Vite with `FRONTEND_API_ORIGIN=http://127.0.0.1:8103`.

## Layout

| Path | Contents |
| --- | --- |
| `server.ts`, `start.ts` | Serves the build and forwards `/api` and `/auth` |
| `src/main.tsx`, `src/loaders.ts` | Routes and what each page reads |
| `src/board/` | The scrim board: constellation stage, two-week map, filters, manager tools |
| `src/profile/` | Account, roles and the weekly hour painter |
| `src/pages/` | Landing, home, team settings, account, platform owner |
| `src/ui/` | Shell, constellation, dialogs, toasts and form actions |
| `src/lib/` | Tested logic with no screen (`tests/`) |
| `src/styles/` | The purple design system and per-area styles |

The design is described in
[Constellation](../docs/superpowers/specs/2026-12-01-constellation-design.md).
