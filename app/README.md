# RIONNAG eSports app

The new website (esports.rionnag.net) and Discord bot in one Node process. It is being
built on the `rework` branch and has not replaced the Python bot yet. See the
[design](../docs/superpowers/specs/2026-11-28-rework-design.md) and the
[progress log](../docs/superpowers/plans/rework-progress.md).

## Setup

Needs Node 24. All commands run in `app/`.

```powershell
npm ci
Copy-Item esports.env.example esports.env   # then fill it in
npm run verify                              # lint, types, tests, build
```

`esports.env` is ignored by Git. In the Discord Developer Portal add the redirect
`<PUBLIC_ORIGIN>/auth/callback` to the application's OAuth2 settings.

## Run

```powershell
npm run build
npm start                    # foreground; Ctrl+C stops it
npm run service -- start     # supervised, in the background
npm run service -- status
npm run service -- restart
npm run service -- stop
```

Add `--env other.env` to `npm start` or `npm run service` for a separate setup.
`npm run service -- install` adds the Windows sign-in entry; do that only at switch-over.

The supervisor logs to `app/.runtime/logs/service.log`, restarts a crashed process after
15 seconds, and ends only the processes it started.

For the optional Python child and its offline test instructions, see the
[sidecar README](../sidecar/README.md).

`npm run dev` serves the site with live reload and never connects the bot. It listens on
port 5173, so set `PUBLIC_ORIGIN=http://localhost:5173` while using it.

## Website

Members log in with Discord, sign up on one page and see their status on the dashboard.

- **Account search** needs the sidecar: set `SIDECAR_ENABLED=true` (its Discord session stays
  off unless `sidecar/sidecar.env` enables it).
- **Forms** are defined in [config/games.json](config/games.json). Keep question keys stable;
  rebuild after a change. Members see which required answers are now missing.
- **Weekly times** are stored per weekday in the member's own time zone. Turn them into real
  time with `availabilityIntervals` in `src/lib/availability.ts`.
- **Leaving the Rionnag server** deletes the member's data. This needs the bot running with
  *Server Members Intent* enabled in the Developer Portal.

## Discord

While the bot is on, one loop keeps the RIONNAG server matching the database, every 15 seconds
and as soon as something changes.

| Feature | Behaviour |
| --- | --- |
| Application review | One post per waiting application in the game's review channel, updated when the applicant edits. The game's managers and the server owner decide; nobody else, and only the owner may review themselves. The owner's own application is accepted at once. |
| Roles | Accepting gives the tryout role. `/promote` moves tryout to team, then team to manager (managers keep the team role). Role IDs are in `config/games.json`. |
| Joining | Nothing happens and there is no gate. What newcomers see is set by the server's `@everyone` permissions. |
| DMs | One per member per scrim time, deleted when the session ends: opponent found, confirmed, cancelled, and for the owner a ready or short team. Changes edit it, except that confirmed, cancelled, ready and short replace it with a new DM so Discord notifies. One short DM per application decision. |
| The Third Eye | `/uwuify member` (Manage Messages) toggles a lock, as described in [its README](../docs/servers/third_eye/README.md). Locked IDs are in `data/servers/third_eye/uwu-locks.sqlite3`, copied once from the Python bot's `locks.sqlite3`, which is only read. |

Settings in `esports.env`:

- `MARVEL_RIVALS_REVIEW_CHANNEL_ID`: without it, applications wait and the log says so.
- `DM_RECIPIENTS`: `off` (default), `all`, or a list of user IDs. DMs that were held back are
  sent with the current state once allowed.

The bot needs the *Server Members* and *Message Content* intents. In RIONNAG it needs Manage
Roles, with its own role above the tryout, team and manager roles, and access to the review
channel. In The Third Eye it needs View Channel, Send Messages (also in threads), Manage
Messages and Manage Webhooks.

## One connection per bot

The bot connects only when `BOT_ENABLED=true`. It refuses to start while the old Python
service reports itself running, or while another copy of this app holds the same bot.

## Layout

| Path | Contents |
| --- | --- |
| `config/games.json` | Sign-up forms, one entry per game |
| `src/lib/` | Time zone and availability logic, page components |
| `src/lib/server/config.ts` | Private config; secrets never print |
| `src/lib/server/db/` | SQLite, migrations, schema (add migrations, never edit old ones) |
| `src/lib/server/bot/` | Client, server registry, guild-checked routing, command sync |
| `src/lib/server/servers/<key>/` | One module per Discord server |
| `src/lib/server/servers/rionnag/` | Review, roles, scrim rules, DMs; `discord.ts` is its only way to Discord |
| `src/lib/server/servers/third_eye/` | The uwu lock; its port of uwuify is checked by `tests/fixtures/generate-uwu.py` |
| `src/lib/server/web/` | Discord login, sessions, membership, request checks |
| `src/lib/server/forms/` | Reading and checking the sign-up form |
| `src/lib/server/profiles/` | Saved profiles, times and applications |
| `src/lib/server/rivals/` | Game account search through the sidecar |
| `src/routes/` | Website pages |
| `supervisor/` | Start, stop, restart and crash recovery |
| `tests/` | Vitest suite using temporary data only |

Code under `src/lib/` (except components) and `supervisor/` also runs under plain Node, so import with
`.ts` extensions and avoid TypeScript syntax that needs compiling (enums, namespaces,
constructor parameter properties).
