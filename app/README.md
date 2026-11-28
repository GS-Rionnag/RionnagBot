# RIONNAG eSports app

The RIONNAG eSports website and shared Discord bot run in one Node process. See the
[design](../docs/superpowers/specs/2026-11-28-rework-design.md) and the
[progress log](../docs/superpowers/plans/rework-progress.md).

## Setup

Needs Node 24. All commands run in `app/`.

```powershell
npm ci
Copy-Item esports.env.example esports.env   # then fill it in
npm run verify                              # lint, types, tests, build
```

`esports.env` is ignored by Git. In the Discord Developer Portal add the exact redirect
`<PUBLIC_ORIGIN>/auth/callback` to the application's OAuth2 settings. Use
`https://esports.rionnag.net/auth/callback` in production and
`http://localhost:8100/auth/callback` for local testing at that origin.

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
`npm run service -- install` adds the Windows sign-in entry and starts the supervisor.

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

The bot connects when `BOT_ENABLED=true`. The Node and legacy launchers share a gateway lock,
and the Node bot verifies its application ID before login. Use the installed supervisor for
live operation.

## Server rebuild (RIONNAG only)

`npm run rebuild -- <command>` reorganizes the RIONNAG server from `config/rionnag-layout.json`.
It uses the bot token over the REST API only (no gateway connection), so it can run while the
app is on or off without becoming a second bot connection. It reads the token from
`esports.env` (`DISCORD_TOKEN` or `BOT_TOKEN_FILE`), or from `DISCORD_TOKEN` in the repository
`.env` when `esports.env` does not exist. Private output goes to `data/servers/rionnag/rebuild/`.

| Command | What it does |
| --- | --- |
| `inventory` | Read-only: every channel with its category, message count, threads and last activity; every role with its member count. No message content is saved. `--cap` limits counting per channel (default 5000). |
| `plan` | Read-only: the new layout as a tree and the numbered list of every change, with a hash. |
| `apply --confirm <hash>` | Re-reads the server, recomputes the plan and runs it only if its hash is the reviewed one. Saves the old layout (`before-*.json`), IDs it created (`created.json`) and an ID-only mapping (`mapping-*.json`). |
| `reset-roles [--confirm <hash>]` | The final role and member site-data reset. A preview makes no changes. Confirmation requires the app to be stopped and the layout to be current. |

Rules the tool keeps:

- No channel is ever deleted. Channels the layout does not name go to the hidden Archive
  category (owner and bot only), keeping their history. Only categories left empty may be deleted.
- Each channel's permissions are replaced by one of six presets (`public`, `readonly`, `game`,
  `roster`, `staff`, `hidden`), which drops old per-member entries such as ticket access.
  `@everyone` gains View Channel last, after every channel has its new permissions.
- Planning again after a run lists only what is left; a run that stopped half-way never
  creates a role or channel twice.
- `reset-roles` lists the member and role IDs and the site data manifest in the private
  `role-reset-details.json`. The owner keeps the protected Rionnag role. Managed roles and bot
  accounts are excluded. The tool deletes `finalDeleteRoles` only after removing them from
  members, when no channel permission or bot uses them. It records each member's reviewed
  removals in `role-reset-*.json` before sending them.
- The same confirmation wipes member site data for everyone, including the owner, from the new
  site database. Stop the app and sidecar through the supervisor before taking the final preview.
  The app stays locked out during confirmation. A changed site manifest requires a fresh preview.
  The site wipe commits before Discord role changes. If Discord stops the run partway through,
  preview and approve the remaining work. The bot cleans up tracked review posts and DMs after
  restart. Resolve any externally posted adverts by hand before discarding their booking records.

## Layout

| Path | Contents |
| --- | --- |
| `config/games.json` | Sign-up forms, one entry per game |
| `config/rionnag-layout.json` | The RIONNAG server's target channels, categories and roles |
| `tools/rebuild.ts` | The server rebuild tool (logic in `src/lib/server/servers/rionnag/rebuild/`) |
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

Code under `src/lib/` (except components), `supervisor/` and `tools/` also runs under plain Node, so import with
`.ts` extensions and avoid TypeScript syntax that needs compiling (enums, namespaces,
constructor parameter properties).
