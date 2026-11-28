# RIONNAG rework: progress log

Each group appends its section when it finishes. Newest at the bottom.

## Brainstorming session (2026-11-28)

- Design and orchestration plan approved by the owner. No product code.
- Open questions for the owner (answer before the group that needs them):
  1. ~~Test bot and test server allowed?~~ Answered in G1, see below.
  2. Scrim ready rule: best role only, or best or second-best? (G4)
  3. Scrim-finder alerts: channel post, DMs to fitting players, or both? (G5)
  4. The Third Eye uwu locks: carry over or start empty? (G5)

| Group | Status | Chat | Notes |
| --- | --- | --- | --- |
| G1 Foundations | done, owner tested | T3 chat, 2026-11-28 | Steps 1–6 |
| G2 Python sidecar | done 2026-11-28, awaiting owner test | T3 chat, 2026-11-28 | Steps 7–12 |
| G3 Website: accounts and profile | not started | | |
| G4 Scrim logic and dashboards | not started | | |
| G5 Discord bot features | not started | | |
| G6 Server rebuild tooling | not started | | |
| G7 Independent review | not started | | |
| G8 Switch-over | not started | | |

## G1 Foundations (2026-11-28)

Plan: [2026-11-28-g1-foundations.md](2026-11-28-g1-foundations.md). Code: `app/`
([README](../../../app/README.md)). Branch `rework`, committed locally, **not pushed**.

### Owner decision (replaces the test-bot rule)

Asked in G1. The owner answered: **no separate test bot or test server. Use the current bot
on the current server; the old service is not working at the moment, so don't worry about it.**

For later groups this means:
- Testing happens with the real bot identity on the real servers, so members can see it.
  Anything that changes member roles, channels or sends DMs still needs care and the
  owner's go-ahead. G6's "test server" steps (35) and G8 step 39 need a new owner decision.
- Never two connections. The app and supervisor refuse to run beside the old service.

### Done

- [x] 1. Workspace `app/` (SvelteKit 3, Svelte 5, discord.js 14, better-sqlite3, Vitest,
  ESLint, TypeScript 6, Node 24), ignore rules, CI job.
- [x] 2. Private config `app/esports.env`; `--env` selects another setup.
- [x] 3. SQLite layer, migrations and the initial schema (one file).
- [x] 4. Bot core, two-server registry, guild-checked routing, command sync, `/site`.
- [x] 5. Discord login, sessions, request-origin check, membership check, placeholder dashboard.
- [x] 6. Node supervisor in `app/supervisor/`.

### Verified here

- `npm run verify` in `app/`: lint and type check clean, 114 tests in 10 files pass, build works.
- `npm audit`: 0 vulnerabilities.
- Built site run locally with made-up credentials, a temporary database and the bot off:
  pages, redirects, security headers and cross-site blocking behaved.
- Supervisor run for real the same way: start, status, second start, restart, restart about
  15 s after its app process was ended, stop with a clean database close.
- A second instance is refused with the bot lock held.
- One smoke test made a single Discord login attempt with a made-up token by mistake (it
  was rejected). No real credentials were used and nothing connected.

### Not verified

- Real Discord login and a real gateway connection: they need the owner's client secret.
- The Linux CI job (nothing was pushed).
- The old Python tests: the Python environment is broken (see below). The only Python
  change is one line in `scripts/audit_public.py`, syntax-checked only.
- After a failed login, Node once crashed while exiting (a Windows libuv assertion). It
  now waits briefly before exiting, the usual workaround. It could not be reproduced
  locally, so the fix is unconfirmed. The supervisor retries either way.

### How the owner tests

1. In `app/`: `npm ci`, then `npm run verify`.
2. `Copy-Item esports.env.example esports.env`. Fill in `DISCORD_CLIENT_ID` and
   `DISCORD_CLIENT_SECRET` (Developer Portal, OAuth2). `BOT_TOKEN_FILE=../.env` reads only
   the bot token from the existing file. In the portal add the redirect
   `http://localhost:8100/auth/callback`.
3. Website, bot still off: `npm run build`, `npm start`, open <http://localhost:8100>, log in
   with Discord, see your name on the dashboard, log out. An account that is not in the
   Rionnag server should be told to join first. Stop with Ctrl+C.
4. Bot: set `BOT_ENABLED=true`, then `npm run service -- start` and `-- status`. In the
   Rionnag server run `/site`. It should answer only to you. The Third Eye should have no
   `/site`. Then `-- restart` and `-- stop`. Log: `app/.runtime/logs/service.log`.

Expected during testing: old commands are still listed and old buttons still show, but get
no answer; The Third Eye's `/uwuify` does not work until G5. Do not run `-- install` yet.

### Decisions made on the owner's behalf

- One SQLite file for the app and the sidecar, so confirming a scrim and queueing its advert
  is one transaction. The Node app owns migrations.
- `BOT_ENABLED` defaults to `false`. Command sync defaults to `upsert` (deletes nothing).
- Added `/site` (private reply with the website link) as the first, testable command.
- Sessions are stored server-side (hashed token, 30 days, renewed in use). CSRF: SameSite=Lax,
  exact-origin check on every change, OAuth state cookie. Access tokens are not stored.
- Membership is asked from Discord with the bot token, cached 60 s. If Discord cannot be
  reached, a recently verified member stays signed in; a new login is refused.
- The app exits, rather than serving the site without a bot, when a connection guard trips.
- Supervisor rewritten in Node (named-pipe control, state in `app/.runtime/`).
  `rionnag/service.py` is untouched because the existing install runs from this checkout.
- Ports: site 8100, sidecar 8101, both on 127.0.0.1.
- Built and self-reviewed in one chat, without a separate reviewer; G7 is the independent review.
- Commands ran without `rtk`: it is not on this PC's PATH.

### Open items for the owner

- **Old system cannot start.** `.venv` points to Python 3.13, which is no longer installed
  (3.15 is). The design's rollback plan (start the old supervisor) does not work until that
  is repaired. Decide before G8.
- **Pushing.** AGENTS.md says to push completed changes; this rework's instructions say not
  to push unless you say so. Nothing was pushed. The remote is public.
- Open questions 2-4 above.

### Notes for later groups

- **G2.** Tables `feed_messages`, `feed_offers`, `feed_history`, `advert_queue`,
  `scrim_sessions`, `session_players` exist (`app/src/lib/server/db/001-initial.ts`). Wait for
  `PRAGMA user_version >= 1`; set `foreign_keys=ON` and `busy_timeout=5000`; use WAL.
  `advert_queue.destination_channel_id` is nullable: decide who sets it. Add the sidecar to
  `childSpecs` in `app/supervisor/children.ts` with `ipc: false` (it is ended forcibly on
  stop, so writes must be crash-safe). The sidecar port is `SIDECAR_PORT`. Python 3.13 is
  gone: check discord.py-self and rivals-api on the installed Python first.
- **Schema changes:** add `002-*.ts` to `MIGRATIONS`; never edit `001-initial.ts` once the
  owner has run the app.
- **G3.** Add `GatewayIntentBits.GuildMembers` to the Rionnag module before handling
  `guildMemberRemove` (the client already accepts uncached members). Deleting the `members`
  row removes all of that member's site data. One game UID is unique across `pending` and
  `accepted` applications. Profiles hold `best_role` and `second_role` plus config-defined
  `answers`. `config/forms.json` belongs to the old bot. The current styling is a placeholder.
- **G4.** `host_votes.role` is nullable so you can decide what "join with their role" stores.
- **G5.** Features go in `app/src/lib/server/servers/<key>/index.ts`; build custom IDs with
  `componentId()`; a new gateway event goes into `GuildEvent` and `guildOf` in
  `bot/router.ts`. The Third Eye needs `GuildMessages` and `MessageContent` intents.
  `notifications` requires a `members` row, including for the owner.
- **G8.** Remove the old `RionnagBot.vbs` sign-in entry, then `npm run service -- install`.
  Set `PUBLIC_ORIGIN=https://esports.rionnag.net` and add that redirect in the portal. Point
  cloudflared at `http://127.0.0.1:8100`. Run once with `COMMAND_SYNC=replace` to drop old
  commands, only after G5. Update AGENTS.md, which still names the Python supervisor.

## G2 Python sidecar (2026-11-28)

Plan: [2026-11-28-g2-sidecar.md](2026-11-28-g2-sidecar.md).
Setup, offline smoke test and integration contracts: [sidecar README](../../../sidecar/README.md).

### Done

- [x] 7. Separate Python environment and requirements under `sidecar/`.
- [x] 8. External-channel allowlist, new messages, edits and deletes, durable catch-up, and an OS instance lock.
- [x] 9. Exact Discord and explicit-zone times, Eastern DST, rank aliases and divisions, with parser fixtures.
- [x] 10. Batched Codex fallback with per-post schema and evidence checks. Deterministic extraction continues while a model call is in flight.
- [x] 11. Owner-approved queue, live membership and current profile verification, single-attempt delivery and history reconciliation.
- [x] 12. Loopback-only Rivals username search and the opt-in supervisor child.

### Verified here

- 29 sidecar tests, including fake Discord and fake provider flows, and a real loopback socket.
- Offline CLI smoke with the real Node migrator and a temporary SQLite file. Confirmed it
  waits without creating the database, serves health after migration, rejects a second
  instance, and returns HTTP 400 for an invalid search.
- `npm run verify` in `app/` passed with 116 tests. Repository-wide Ruff and 22 affected
  legacy parser, server-isolation and supervisor tests also passed.
- The owner asked to fix RTK. Installed RTK 1.2.1 on the Windows user PATH and verified a
  fresh shell resolves `rtk`.

### Decisions made on the owner's behalf

- Use the working uv-managed Python 3.13.18 for the sidecar. Python 3.15 resolved the
  dependencies but failed installing `zstandard` from the Camoufox dependency chain without
  Visual C++ build tools. The old virtual environment still points at a removed interpreter.
- Keep the existing Node-owned SQLite schema. Run the sidecar as an independent
  supervisor child only with `SIDECAR_ENABLED=true`. Discord login and advert delivery
  default to off and have separate private switches.
- Keep Codex CLI gpt-5.5 at medium effort. Batch up to 12 posts, with tool access disabled
  and source metadata omitted. Validate the model's exact times against the post before saving.
- Use one configured external advert destination. A null queue destination uses that
  configured channel, which is recorded before the single POST. A lost response is
  reconciled against owner history. Already published adverts are left in the external channel.

### Open items and handoff

- Owner test stop. Follow the offline commands in the sidecar README. A live Discord
  account connection needs owner approval. Advert delivery stays disabled for testing.
  Live Discord, the real Codex/Rivals providers, and the Linux CI job were unverified here.
- **G3.** Use the Node server to call `POST /search` with `{"username":"…"}` on
  `127.0.0.1:<SIDECAR_PORT>`. Results are `{players: [{uid, name}]}`. Keep the current
  accepted application UID and profile UID in sync. See the sidecar README for the HTTP contract.
- **G4.** Queue atomically with the owner-confirmed session and its six players. Use
  `vanguard`, `duelist` and `strategist` in the lineup object. Only cancel queue rows
  still in `queued`; preserve in-flight content, destination and claim time for recovery.
- **G8.** Configure the new supervisor before starting it and use stop/start after shared
  settings change. The old supervisor and collector were left alone for G2.
