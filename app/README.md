# RIONNAG eSports backend

The website's API and the Discord bot, two separate Node processes over one SQLite database. The
website itself is the React app in [frontend/](../frontend/README.md). The product is a
multi-team scrim platform: see the
[design](../docs/superpowers/specs/2026-11-28-multiteam-design.md).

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

The database is `data/esports.sqlite3` in the repository root.

## Run

```powershell
npm --prefix ../frontend run build   # the website
npm start                    # the API alone, in the foreground
npm run start:bot            # the bot alone (needs BOT_ENABLED=true)
npm run service -- start     # website, API, bot and sidecar, supervised in the background
npm run service -- status
npm run service -- restart
npm run service -- stop
```

Add `--env other.env` to `npm start` or `npm run service` for a separate setup. The API and
bot run from source: there is nothing to build in `app/`.
`npm run service -- install` adds the Windows sign-in entry and starts the supervisor.
See [operations](../docs/operations.md) for the processes and ports.

The supervisor logs to `app/.runtime/logs/service.log`, restarts a crashed process after
15 seconds, and ends only the processes it started.

For the optional Python child and its offline test instructions, see the
[sidecar README](../sidecar/README.md).

`npm run dev` runs the API with live reload and never connects the bot. See the
[website README](../frontend/README.md#try-it-without-discord) to try everything without Discord.

## API

People log in with Discord, set up one profile per game and join their teams' scrims. The API
answers only data; it is reached through the website's own server, on the same origin as
sign-in.

| Request | Endpoint and response |
| --- | --- |
| Read page data | `GET /api/v1/site` for home, or append `/dashboard`, `/account`, `/owner`, `/profile/:game` or `/team/:guild/settings`. Returns `{layout, page}`. |
| Submit a form | `POST` to the same endpoint with form data. Use `?action=name` for named actions. |
| Scrim board | `GET /api/v1/teams/:guild/scrims`; `POST` takes the board form with its `intent` field. |
| Team sky | `GET /api/v1/teams/:guild/sky`: per upcoming start, how many teammates by main role could play. No names. |
| Account search | `POST /api/rivals-search` |
| Sign-in | `GET /auth/login`, `GET /auth/callback`, `POST /auth/logout` |
| Health | `GET /api/health` |

JSON navigation responses carry `{redirect}`. Form actions return `{data}` and keep validation
status codes, for example 400 and 409. Every change must come from `PUBLIC_ORIGIN`.

- **Account search** needs the sidecar: set `SIDECAR_ENABLED=true` (its Discord session stays
  off unless `sidecar/sidecar.env` enables it).
- **Forms** are defined in [config/games.json](config/games.json). Keep question keys stable;
  restart the API after a change. Members see which required answers are now missing.
- **Weekly times** are stored per weekday in the member's own time zone. Turn them into real
  time with `availabilityIntervals` in `src/lib/availability.ts`.

## Discord

Commands are global. `/uwuify member` (Manage Messages) toggles a lock in the current server
that reposts that member's messages through a webhook. In a channel the bot needs View Channel,
Send Messages (also in threads), Manage Messages and Manage Webhooks. The bot needs the
*Message Content* intent.

The bot runs the team scrim and DM rounds in `src/lib/server/features/scrims/`.

`COMMAND_SYNC=upsert` (default) adds and updates the global commands. `replace` makes the global
list exactly the bot's and removes commands registered to single servers. `DM_RECIPIENTS` is
`off` (default), `all`, or a list of user IDs.

## One connection per bot

The bot connects when `BOT_ENABLED=true`. One gateway lock guards the connection, and the bot
verifies its application ID before login. Use the installed supervisor for live operation.

## Server rebuild (RIONNAG only, until cutover)

`npm run rebuild -- <command>` reorganizes the RIONNAG server from `config/rionnag-layout.json`.
It uses the bot token over the REST API only (no gateway connection), so it can run while the
app is on or off without becoming a second bot connection. It reads the token from
`esports.env` (`DISCORD_TOKEN` or `BOT_TOKEN_FILE`), or from `DISCORD_TOKEN` in the repository
`.env` when `esports.env` does not exist. Private output goes to `data/servers/rionnag/rebuild/`.
Its site reset acts on the old database `data/servers/rionnag/esports.sqlite3`.

| Command | What it does |
| --- | --- |
| `inventory` | Read-only: every channel with its category, message count, threads and last activity; every role with its member count. No message content is saved. `--cap` limits counting per channel (default 5000). |
| `plan` | Read-only: the new layout as a tree and the numbered list of every change, with a hash. |
| `apply --confirm <hash>` | Re-reads the server, recomputes the plan and runs it only if its hash is the reviewed one. Saves the old layout (`before-*.json`), IDs it created (`created.json`) and an ID-only mapping (`mapping-*.json`). |
| `reset-roles [--confirm <hash>]` | The final role and member site-data reset. A preview makes no changes. Confirmation requires all supervised children to be stopped and the layout to be current. |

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
- The same confirmation wipes member site data for everyone, including the owner, from the old
  site database. Stop the app and sidecar through the supervisor before taking the final preview.
  A changed site manifest requires a fresh preview. The site wipe commits before Discord role
  changes. If Discord stops the run partway through, preview and approve the remaining work.
  Resolve any externally posted adverts by hand before discarding their booking records.

## Layout

| Path | Contents |
| --- | --- |
| `config/games.json` | Profile forms, one entry per game |
| `config/rionnag-layout.json` | The RIONNAG server's target channels, categories and roles |
| `tools/rebuild.ts` | The server rebuild tool (logic in `src/lib/server/servers/rionnag/rebuild/`) |
| `src/api/`, `src/main.ts` | The HTTP API |
| `src/bot-main.ts` | The Discord bot process |
| `src/lib/` | Time zone, availability and scrim rules shared with the website |
| `src/lib/server/config.ts` | Private config; secrets never print |
| `src/lib/server/db/` | SQLite, migrations, schema (add migrations, never edit old ones) |
| `src/lib/server/bot/` | Client, feature loading, routing, global command sync |
| `src/lib/server/features/uwuify/` | The uwu lock; its port of uwuify is checked against `tests/fixtures/uwu.json` |
| `src/lib/server/features/scrims/` | Team votes, lineups, bookings, opponent matching and DMs |
| `src/lib/server/web/` | Discord login, sessions, membership, request checks and page data |
| `src/lib/server/forms/` | Reading and checking the profile form |
| `src/lib/server/profiles/` | Saved profiles and weekly times |
| `src/lib/server/rivals/` | Game account search through the sidecar |
| `supervisor/` | Start, stop, restart and crash recovery |
| `tests/` | Vitest suite using temporary data only |

All code runs under plain Node, so import with `.ts` extensions and avoid TypeScript syntax
that needs compiling (enums, namespaces, constructor parameter properties).
