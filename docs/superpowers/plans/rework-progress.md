# RIONNAG rework: progress log

Each group appends its section when it finishes. Newest at the bottom.

## Brainstorming session (2026-11-28)

- Design and orchestration plan approved by the owner. No product code.
- Open questions for the owner (answer before the group that needs them):
  1. ~~Test bot and test server allowed?~~ Answered in G1, see below.
  2. ~~Scrim ready rule: best role only, or best or second-best?~~ Answered in G3/G4.
  3. ~~Scrim-finder alerts~~ Answered: DMs only, joining on the site.
  4. ~~The Third Eye uwu locks~~ Answered: carry over.

| Group | Status | Chat | Notes |
| --- | --- | --- | --- |
| G1 Foundations | done, owner tested | T3 chat, 2026-11-28 | Steps 1–6 |
| G2 Python sidecar | done, owner tested | T3 chat, 2026-11-28 | Steps 7–12 |
| G3 Website: accounts and profile | done, owner tested | T3 chat, 2026-11-28 | Steps 13–18 |
| G4 Scrims and dashboards | done, owner tested | T3 chat, 2026-11-28 | Steps 19–24 |
| G5 Discord bot features | done, owner tested | T3 chat, 2026-11-28 | Steps 25–30 |
| G6 Server rebuild tooling | done, owner tested | T3 chat, 2026-11-28 | Steps 31–35. Approved layout applied live. Role reset pending. |
| G7 Independent review | done, owner tested | T3 chat, 2026-11-28 | Steps 36–38. Launch findings below. |
| G7b Review fixes | done, owner tested | T3 chat, 2026-11-28 | Steps 38a–38d. Owner confirmation relayed to G8. |
| G8 Switch-over | live cutover complete, publication pending | T3 chat, 2026-11-28 | Steps 39–45. Owner review and approval required before merge and push. |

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

## G3 Website: accounts and profile (2026-11-28)

Plan: [2026-11-28-g3-website.md](2026-11-28-g3-website.md). Branch `rework`, committed locally,
**not pushed**. The owner confirmed G2 testing is done.

### Owner decision

Relayed by the coordinating chat during G3: every member picks exactly **one main role
(required)**. The **second role is optional**; when set, it may be used to fill a slot while
forming a scrim team. `profiles.second_role` is now nullable (migration 2). Merging scrim hosting
and the finder is G4's concern.

### Done

- [x] 13. Site style: plain wording, big controls, light and dark, works down to 320px wide.
- [x] 14. Sign-up page from `app/config/games.json`: account search and pick, any IANA time zone
  (device zone preselected), main role, optional second role, extra questions if configured.
- [x] 15. Weekly grid of one-hour squares with a "same hours on several days" shortcut, stored as
  blocks owned by their start day; conversion to real time with clock-change tests.
- [x] 16. Send, edit while pending, edit when accepted, apply again when rejected; status on the
  dashboard; one game account per pending or accepted member.
- [x] 17. Dashboard: status, profile, weekly times and a "Scrims" placeholder.
- [x] 18. Leaving the Rionnag server deletes the member's site data, with a check at bot start and
  hourly for departures the bot missed.

### Verified here

- `npm run verify` in `app/`: lint and type check clean, 188 tests in 16 files pass, build works.
- 31 sidecar tests and `ruff check sidecar` pass.
- Built site run locally with a throwaway database, made-up credentials, stubbed Discord
  membership and a fake search service, driven in headless Chromium: 42 checks of sign-up,
  editing, errors, tapping, keyboard and mouse dragging, phone widths 390/360/320px and desktop.
  No script or content-policy errors. Screenshots were shown in the G3 chat.
- The app's search client against the real sidecar (Discord session off): one search for "test"
  returned 10 accounts.

### Not verified

- Real Discord login with these pages, and a real member leaving the live server.
- A real phone, Safari and Firefox. The Linux CI job (nothing was pushed).

### How the owner tests

1. In `app/`: `npm ci`, then `npm run verify`.
2. In `app/esports.env` (see G1 step 2 if you have not made it) set `SIDECAR_ENABLED=true`. If
   `sidecar/sidecar.env` exists, keep `DISCORD_USER_SESSION_ENABLED=false` and
   `ADVERT_SEND_ENABLED=false`.
3. `npm run build`, `npm run service -- start`, open <http://localhost:8100> and log in. The
   database from earlier tests is upgraded on start.
4. Sign up: search your in-game name, pick your account, pick roles and times, send. Check the
   dashboard, then edit and save. For a phone view use the browser's F12 device toolbar (the site
   only listens on this PC until switch-over).
5. Leaving (optional, uses the real server): first enable **Server Members Intent** in the
   Developer Portal (Bot page), then set `BOT_ENABLED=true` and `npm run service -- restart`.
   With a second account, sign up, then leave the server. The log
   (`app/.runtime/logs/service.log`) should say a departed member's data was deleted, and after
   rejoining and logging in the account shows "Not signed up".
6. `npm run service -- stop`.

Expected: every application stays "Waiting for review", including yours, until G5 adds the
Discord review.

### Decisions made on the owner's behalf

- One-hour squares. Each grid column runs 6 AM to 6 AM, so a late night stays with its evening;
  hours after midnight that start there are stored on the next weekday.
- Account search is by in-game name only (the old bot also took a typed UID). Results show the ID.
- "Account already used" does not name the other member (the old bot did).
- Rejected members can edit and apply again at once. Accepted members edit freely without review.
- If a manager decides while someone is editing, the save is refused once and the page shows the
  new status.
- Search results are signed per member, so the form cannot name an arbitrary account.
- Saving rechecks membership with Discord. The site needs JavaScript.
- Missed departures are checked at start and hourly. Nothing is deleted when Discord cannot
  answer, or when three or more checked members all appear gone.
- A departed member's ID is also removed from queued advert lineups.
- Built and self-reviewed in one chat, without a separate reviewer; G7 is the independent review.

### Open items for the owner

- Enable Server Members Intent before running the bot (the old bot used it, so it is probably on).
  Without it the bot cannot log in.
- Resolved before G4. The design and orchestration edits are in `ac827b5`.

### Notes for later groups

- **G4.** Replace `app/src/lib/components/ScrimsCard.svelte` on the dashboard.
  `availabilityIntervals(blocks, zone, fromS, toS)` in `app/src/lib/availability.ts` returns merged
  Unix-second intervals; a time fits when one interval covers it. `getProfile` and
  `getApplication` are in `server/profiles/store.ts`; `secondRole` may be null; only
  `status='accepted'` members join. `requireMember` is in `server/web/guard.ts`. The next
  migration is `003-*.ts`. A departure cascades away `session_players` and `host_votes` at once:
  to alert the owner about a broken team, act inside `servers/rionnag/departures.ts` before the
  delete (the periodic check uses the same function).
- **G5.** Pending applications with a null `review_message_id` need a review post; applying again
  clears it. A pending edit raises `updated_at`, so update the post, and check `updated_at` before
  recording a decision. Saves happen in `routes/profile/[game]/+page.server.ts` (add the notify
  call there, and also catch up at bot start). The owner's auto-accept is not built. Deleting a
  member removes `review_message_id`: read it first and delete the review post too, because it
  holds their answers. `rionnagModule(config, db, log)` is the new signature.
- **G8.** `SIDECAR_ENABLED=true` is required for account search. The sidecar's search runs even
  with its Discord session off.

## G4 Scrims and dashboards (2026-11-28)

Plan — [2026-11-28-g4-scrims.md](2026-11-28-g4-scrims.md). The owner confirmed G3 testing was complete.

### Done

- [x] 19. Half-hour candidate starts for two-hour sessions, 14 days ahead. Accepted members can
  join or leave a time. The board defaults to Fits me.
- [x] 20. Exactly two Vanguard, two Duelist and two Strategist, minimizing second-role placements
  across the six starters.
- [x] 21. Match opponent adverts that cover a full time. A missing end means one hour. SQLite
  revision triggers invalidate the match index when the sidecar changes offers.
- [x] 22. One Scrims page with a date picker, role counts, each member's placement and opponent links.
  The member dashboard links to it and lists the member's bookings.
- [x] 23. Owner dashboard with ready rosters, manual opponent confirmation, anonymous advert
  queueing, delivery status and cancellation consent.
- [x] 24. Members can withdraw from confirmed bookings. Withdrawals and departures update the
  roster and record the owner's broken-team event in the same transaction.

### Verified here

- In `app/`, `rtk proxy npm.cmd run verify` passed lint, type checking, all 209 tests and the build.
  The suite includes the existing guild-isolation tests.
- At the repository root, 31 sidecar tests passed with fake sends, and `rtk proxy ruff check sidecar`
  passed.
- The built site passed a loopback HTTP smoke test with six fake members, a fake guild owner,
  a temporary SQLite database and both Discord processes disabled. The test exercised rendered
  pages, unauthorized owner access, CSRF, join, manual confirmation, advert queueing, withdrawal
  and cancellation.

### How the owner tests

From `app/` on `rework`, run `rtk proxy npm.cmd run verify`. To replay the Scrims scenarios
alone, run:

```powershell
rtk proxy npm.cmd test -- tests/scrims.test.ts tests/scrim-pages.test.ts
```

The tests create accepted profiles and an owner with fake identities, then cover Fits me,
second-role assignments, both confirmation paths, cancellation and withdrawal. At the repository
root, run `rtk proxy sidecar/.venv/Scripts/python.exe -m unittest discover -s sidecar/tests -q`
to check the queue contract. Keep `ADVERT_SEND_ENABLED=false` through testing. The live bot,
collector, private configuration and databases were left alone. Owner browser and live Discord
verification are pending.

### Decisions made on the owner's behalf

- Group candidate times by date in the saved time zone, with UTC when there is no profile.
  An accepted member can join a specific time outside their recurring availability through All times.
- Extra volunteers wait for a role. Confirmation freezes six starters and clears the votes for that
  time. Stale owner submissions must be reviewed again if the selected players or roles changed.
- Rank range is optional for our advert. Both ranks must be present and ascending if entered.
- Cancel or break the lineup before delivery and any unclaimed advert is cancelled. The sidecar
  retains claimed delivery state for reconciliation and leaves posted adverts in the external channel.

### G5 handoff

- In `app/src/lib/server/servers/rionnag/scrims/opponents.ts`, `opponentSnapshot(db, nowS)`
  returns a cached map from UTC starts to adverts. Poll it from the RIONNAG runtime and compare
  message IDs per start to detect newly attached adverts. Limit this to `candidateStarts(nowS)`
  from `app/src/lib/scrims.ts`. Cache identity changes with the feed revision or UTC day.
- `opponentAudience(db, start, nowS)` in `scrims/booking.ts` returns `{filled, discordIds}` for
  accepted members whose availability covers the full session and who have not joined. It returns
  `null` for full or confirmed teams, expired starts and starts without an attached advert.
  Link eligible members to `/scrims?at=<start>#slot-<start>`.
- Migration 003 records `scrim_owner_events` with `ready` once per candidate start and
  `team_broken` once per confirmed session. Read the latest lineup from `readyTimes` or
  `ownerBookings` before sending. Skip notices for ended sessions and stale readiness.
  Use the existing `notifications` DM tracking with a stable subject keyed by the scrim start
  across opponent, confirmation, withdrawal and cancellation states. The owner may need a member
  row before their first login. Discord delivery, edits and cleanup are G5 work.
- `scrim_sessions` and `session_players` persist confirmation and cancellation. Withdrawn
  participants keep their row with `status='withdrawn'`. Departed members cascade out after
  the owner event is saved. `opponent_url` exists only for manually arranged opponents.

## G5 Discord bot features (2026-11-28)

Plan: [2026-11-28-g5-discord.md](2026-11-28-g5-discord.md). Behaviour and settings:
[app README, Discord](../../../app/README.md#discord). Branch `rework`, committed locally,
**not pushed**. The owner confirmed G4 testing was complete.

### Done

- [x] 25. Review posts with Accept and Reject, updated on edits, decided by the game's managers
  or the owner, never by oneself except the owner; the owner is accepted automatically.
- [x] 26. Tryout role on accept (retried until Discord allows it) and `/promote`.
- [x] 27. One DM per member per scrim time, edited and later deleted; decision DMs; no mentions.
- [x] 28. "Opponent found" DMs to eligible members who fit and have not joined.
- [x] 29. Joining: no gate and no join handler. Community access comes from `@everyone` (G6).
- [x] 30. `/uwuify` in the Node app; uwuify 1.3.1 ported; locks copied once into a new file.

### Verified here

- `rtk proxy npm.cmd run verify` in `app/`: lint and type check clean, 449 tests in 25 files
  pass, build works. 31 sidecar tests and `ruff check .` pass.
- The uwuify port and URL-only rule match outputs recorded from the Python library
  (`app/tests/fixtures/generate-uwu.py`).
- Offline smoke: both modules and the runtime under plain Node with a fake Discord; the built site
  with the bot off, temporary data and made-up credentials.
- No real Discord connection, DM, role change or post was made. `data/`, `.env`, logs and live
  processes were not touched.

### Not verified

- Anything against real Discord: posting, buttons, role changes, DMs, webhooks, intents.
- The old Python tests (that environment is still broken), `scripts/audit_public.py` (it reads
  `.env`; run it before any push) and the Linux CI job.

### How the owner tests

**Offline** (in `app/`): `rtk proxy npm.cmd run verify`. The Discord features alone:
`rtk proxy npm.cmd test -- tests/review.test.ts tests/roles.test.ts tests/notify.test.ts tests/runtime.test.ts tests/uwu.test.ts tests/uwu-locks.test.ts`

**Live** (real servers, so each step below is your go-ahead). As soon as the bot starts:

- Members still uwu locked in The Third Eye have their new messages rewritten again.
- If you set a review channel, every waiting application is posted there, including test ones.
- Your own waiting application is accepted, and you get the tryout role if you hold none of
  tryout, team or manager.

1. Developer Portal, Bot page: Server Members and Message Content intents on. Check the bot's
   permissions listed in the app README.
2. Create a channel in RIONNAG that `@everyone` cannot see, visible to managers and the bot.
   In `app/esports.env` set `MARVEL_RIVALS_REVIEW_CHANNEL_ID`, `DM_RECIPIENTS=<your ID>,<second
   account ID>` and `BOT_ENABLED=true`. Keep `ADVERT_SEND_ENABLED=false` in the sidecar.
3. `npm run build`, `npm run service -- start`, `npm run service -- status`. The log
   (`app/.runtime/logs/service.log`) should show commands synced for both servers, the gateway
   connection and "Rionnag runtime started: DMs go only to 2 listed members".
4. Second account: sign up on the site. A post appears. Edit the sign-up: the post changes.
   Accept: tryout role, one DM, the post shows who decided. For Reject, apply again afterwards.
5. `/promote` the second account twice: team, then manager. Try it from an account that is
   neither manager nor owner.
6. The Third Eye: `/uwuify member` on, send text (also in a thread, with an attachment, and a
   bare link), then run it again to turn it off.
7. Leaving: with the second account signed up and waiting, leave the server; its post and DMs go.
8. `npm run service -- stop`.

Scrim DMs need six accepted players (confirmation) or collected adverts (opponent alerts, which
need the collector's Discord session, with your approval), so they are covered by the tests only.

### Decisions made on the owner's behalf

- Nothing is posted until a review channel is set, and no DM is sent unless `DM_RECIPIENTS`
  allows it (default off). A channel `@everyone` can see is refused.
- One review post per applicant: applying again replaces the old one; leaving deletes it. Decided
  posts stay otherwise. A button on an out-of-date post is refused (a revision number per save,
  rather than `updated_at`, which has only one-second precision).
- Accept adds tryout only to someone with no ladder role. `/promote` is for managers and the
  owner, and needs an accepted application.
- A first DM is sent only for: opponent found, confirmed, cancelled (to that roster), and owner
  ready or short team. Joining alone sends none. A DM that is refused or has vanished is not
  sent again.
- A replacement DM (see the owner decisions below) is sent once per piece of news: once per
  booking for confirmed, cancelled and short team (further drop-outs only edit it), and once per
  time for a ready team. The old DM is deleted only after the new one is sent. The owner gets no
  new DM for their own confirmation or cancellation.
- An advert with only a start time between two half hours attaches to the next half hour. One
  that states an end less than two hours later still attaches nowhere.
- Opponent alerts: only when an advert newly appears; one per overlapping two-hour window; none
  for members who joined or are booked in an overlapping time.
- A decision DM is dropped if the application changed before it could be sent.
- uwu locks live in `uwu-locks.sqlite3`; if the old file cannot be read, only `/uwuify` is off
  (nothing is marked as copied, so it is retried after a restart).
- Built and self-reviewed in one chat, without a separate reviewer; G7 is the independent review.

### Owner decisions after the build (2026-11-28)

Both were raised at the end of G5 and the owner took the recommendation. Built in this chat.

1. An advert with only a start time attaches to the two-hour session beginning then. This
   changes G4's matching, which counted it as one hour, so it never appeared.
2. Discord does not notify for edits: confirmed, cancelled, ready-team and short-team news now
   replaces the member's DM with a new one. Other changes still edit it.

### Open items for the owner

- Python rollback environment and pushing are still open (see G1).

### Notes for later groups

- **G6.** Put community permissions on `@everyone` and keep roster and staff channels hidden;
  there is no default community role. Create the private review channel and set its ID (waiting
  posts move by themselves). The bot's role must stay above the three ladder roles. The role
  removal pass does not change applications: anyone accepted before it stays accepted (and can
  join scrims) without a role, and is not given it again. Decide how to handle that.
- **G7.** All Discord effects of RIONNAG go through `servers/rionnag/discord.ts`; the loop is
  `runtime.ts`. `notifications` rows are the DM outbox and `discord_trash` the deletion queue.
- **G8.** Set `MARVEL_RIVALS_REVIEW_CHANNEL_ID` and `DM_RECIPIENTS=all`. DMs held back until
  then are sent at once with their current state, possibly several per member if adverts have
  accumulated. The new database holds test sign-ups from G3–G5; removing them needs the owner's
  authorization. Migration 4 has run once the owner starts this version, so older code will
  refuse that database. Update AGENTS.md and the server docs.

## G6 Server rebuild tooling (2026-11-28)

Plan: [2026-11-28-g6-rebuild.md](2026-11-28-g6-rebuild.md). Tool and rules:
[app README, Server rebuild](../../../app/README.md#server-rebuild-rionnag-only). Branch `rework`,
committed locally, **not pushed**. The coordinating chat relayed that the owner finished testing G5.

### Done

- [x] 31. `npm run rebuild -- inventory`: read-only, every channel with category, messages,
  threads and last activity; every role with members. Saved to `data/servers/rionnag/rebuild/`.
- [x] 32. `config/rionnag-layout.json` plus the proposal: every existing channel gets exactly one
  place; unnamed ones go to a hidden Archive with plain names; six permission presets.
- [x] 33. `plan` (dry run with a hash) and `apply --confirm <hash>` (re-reads the server, runs only
  the reviewed list, saves the old layout and an ID-only mapping, resumes safely).
- [x] 34. `reset-roles`: preview at any time; runs only after the layout is applied, with its own
  hash. Leaves the owner, bot accounts and managed roles; deletes `finalDeleteRoles`. `--site`
  resets the website for everyone but the owner.
- [x] 35. Live dry run on RIONNAG (read-only, nothing changed): inventory, plan (31 changes, hash
  `919f67d4db37`) and the role reset preview. The owner approved the layout and asked to apply
  it now: applied 2026-11-28 (31 changes, all succeeded; `plan` afterwards: nothing to change).

### Verified here

- `rtk proxy npm.cmd run verify` in `app/`: lint and type check clean, 496 tests in 31 files pass
  (47 new), build works.
- The tests run every plan against an in-memory server: applying a plan and planning again gives
  no changes; a run stopped part-way resumes without creating anything twice; no channel is ever
  deleted; a stale hash is refused with nothing sent; the role reset leaves the owner, bots and
  managed roles alone and refuses while the layout is pending.
- Live, read-only, through the bot's REST API (no gateway connection): `inventory`, `plan` and the
  `reset-roles` preview. No write was sent to Discord. `.env` was only read for its token, by the
  same rule the app uses; no `esports.env` exists yet.

### Not verified

- `reset-roles --confirm` against real Discord: it is G8's last step.
- The Linux CI job (nothing was pushed).

### After the build

- The shared log filter hid any word after "Bot " (the apply log showed "Bot [redacted]" for the
  Bot Testing channel). It now hides only token-length values; `tests/log.test.ts` covers it.

### What the live inventory showed

- 25 members, 24 channels, 8 roles. The old ticket channels are already gone; Applications is
  empty. Most channels are quiet; the main chat has 462 messages.
- The bot has Administrator and also holds the top `Rionnag` role (with the owner), so it can
  manage every role below it. It cannot rename `Rionnag` itself, which is already a plain name.
- `@everyone` has no View Channel today; Visitors get access through their role.
- A decorated role `(ﾐⓛᆽⓛﾐ)✧` (1556089403221344368) grants **Administrator** to one member who
  is not the owner.
- `server-hub` (1569527931896856625) has a channel type (20) the tool does not manage; it is
  left exactly as it is. Once `@everyone` can view channels it becomes visible to everyone.
- `gs-mods` is a forum with two posts.

### The proposed layout (owner to approve)

- **Information** (everyone reads, managers post): welcome, rules, announcements (new), changelog
  (the GitHub webhook channel; webhooks keep working after a rename or move).
- **Community** (everyone chats): general, introductions, highlights-and-clips, media, Lounge.
- **Marvel Rivals** (everyone reads, roster chats): discussion, team-chat (new, roster only),
  gs-mods (read-only forum), Scrim voice (everyone, as Visitors had).
- **Staff** (managers): staff-chat (new), applications (new, the review channel), bot-testing,
  Bot Testing voice.
- **Archive** (owner and bot only): old-tryouts, old-scrim-controls, old-scrim-logs,
  old-host-scrims, old-scrim-opportunities.
- Roles: `Marvel Rivals` becomes `Marvel Rivals Team`; Tryout is shown separately. Colours stay.
  `@everyone` gains View Channel. The final pass deletes Visitor and `(ﾐⓛᆽⓛﾐ)✧`.
- Every old category is reused, so nothing is deleted at all.

### Decisions made on the owner's behalf

- The tool uses REST only, never the gateway, so it is not a second bot connection and can run
  with the app on or off. `loadBotAccess` reads only the token (from `esports.env`, or from the
  repository `.env` when `esports.env` does not exist).
- Permissions are replaced, not merged: each channel gets exactly its preset, which drops old
  per-member entries. `@everyone` gains View Channel only after every channel is set.
- Every real run needs `--confirm <hash>` of the reviewed list and recomputes it first.
- The role reset deletes roles only when no channel permission uses them, and saves each
  member's removed roles first so they can be restored by hand.
- The proposed names, presets, new channels (announcements, team-chat, staff-chat, applications)
  and the Archive names above.
- Proposal for accepted site applications (below) is behind `--site`, off unless given.

### Owner answers (2026-11-28)

- Layout: approved as proposed, applied now (see Done, step 35).
- The `(ﾐⓛᆽⓛﾐ)✧` Administrator role: the owner deleted it themselves; it is no longer in
  `finalDeleteRoles`.
- Site applications at the role reset (question 2 below): **still open**; answer before G8.

### Questions for the owner (as asked)

1. Approve the layout and its 31 changes (or ask for changes). Apply now or in G8?
2. Accepted site applications at the role reset: recommended `--site` (everyone but the owner goes
   back to "not sent"; profiles and times stay so they resend in one step; their review posts are
   deleted; upcoming confirmed scrims with them are cancelled). Alternatives: delete all their
   site data, or leave the site alone (they would stay accepted without a role).
3. Delete the `(ﾐⓛᆽⓛﾐ)✧` Administrator role in the final pass (recommended), or keep it?

### Notes for later groups

- **G7.** The rebuild code is `src/lib/server/servers/rionnag/rebuild/` and `tools/rebuild.ts`;
  tests are `tests/rebuild-*.ts` with an in-memory server in `tests/rebuild-fake.ts`.
- **G8.** The layout is already applied. Run `npm run rebuild -- plan`: it must say nothing to
  change (if it lists changes, someone edited the server; review them with the owner). Set
  `MARVEL_RIVALS_REVIEW_CHANNEL_ID=1576311463562322030` (the new `#applications` in Staff; also
  in `data/servers/rionnag/rebuild/created.json`), then `reset-roles` (with `--site` only if the owner approved),
  review, `reset-roles --confirm <hash>`, as the very last step. If the layout was already applied
  earlier, `plan` must still show nothing to change. The hash changes when anyone joins or leaves,
  so review and confirm close together. Rollback for the layout is manual from `before-*.json`.

## G7 Independent review (2026-11-28)

Plan in [G7 review](2026-11-28-g7-review.md). The owner confirmed G6 testing was complete.
G6 had already applied the approved layout to the live RIONNAG server. The role reset remains pending.

### Done and verified

- [x] 36. Reviewed the branch diff against `main`, including both guild routes, the supervisor,
  Discord REST effects, data and logging boundaries, and the Node/sidecar database contracts.
- [x] 37. Checked design goals and anti-goals. The remaining gaps and launch decisions are below.
- [x] 38. Added offline regressions and fixed the focused issues below.
- Message cleanup verifies the recorded target is a RIONNAG text channel or a DM and that the
  message belongs to this bot. It uses stored message IDs and never scans DM history.
- Review writes check channel audience for the selected game's manager role and the bot.
  Unexpected role and member grants cause the write to be skipped. The server owner and members
  with Administrator can still see private channels through Discord's permission model.
- The rebuild CLI requires the canonical guild. App config rejects swapping the two known guilds.
  Layout and role-reset hashes bind the guild. Role-reset previews save an exact role/member manifest
  under the private rebuild directory. Execution removes roles by reviewed member/role pair, preserves
  the protected Rionnag role, and refuses to delete a role held by the owner or a bot.
- Logs keep error type and safe status/code fields. Error messages can quote external request data.
- The sidecar's expiry for a start-only offer now uses the same half-hour rounding and two-hour
  session as the Node board.
- `rtk proxy npm.cmd run verify` in `app/` passed lint, type checking, 506 tests in 32 files and
  the production build. At the root, `rtk proxy sidecar/.venv/Scripts/python.exe -m unittest discover -s sidecar/tests -q`
  passed 32 tests, and `rtk proxy ruff check .` passed. The fake requests and database fixtures use temporary state.
- Git-only audit checked the rework commit range and index for private paths and common credential
  patterns. The credential comparison in `scripts/audit_public.py` reads private env files and was
  deferred to G8. Before an approved public push, extend its comparison to `sidecar/sidecar.env`
  and the selected private env files, then run it without logging their values. Rework history
  contains guild/channel/role mappings and aggregate inventory metadata. Review that metadata with
  the owner before publishing.

### Ranked findings for the owner

1. **High · one gateway across cutover and rollback.** The new app has one Discord client and an
   OS lock keyed by the configured application ID. The old bot holds a different file lock.
   The Node side checks a legacy heartbeat, while the old side has no reciprocal guard.
   A stale heartbeat, a restarted old launcher or a mismatched application ID can bypass the
   overlap protection. The application ID mismatch is detected after login.
   See `app/src/lib/server/instance.ts`, `app/src/lib/server/services.ts`,
   `app/src/lib/server/bot/bot.ts` and `rionnag/app.py`.
   **Recommended fix:** acquire a common OS lock in both launch paths, and verify the bot identity
   before login. For G8, disable the legacy sign-in entry as part of the cutover and confirm both
   owned legacy children are stopped before starting the new supervisor. Rehearse stopping the
   new service and starting the old one with a repaired Python environment before relying on rollback.
2. **High · optional site reset approval covers counts.** The hash confirms three counts.
   A different application, vote, or scrim can replace one in the reviewed set with the same
   count. Discord writes run before the tool re-queries the website rows to delete or cancel.
   A role reset alone can also leave accepted website accounts eligible to join scrims.
   See `rebuild/commands.ts` and `rebuild/reset.ts` in the RIONNAG module.
   **Recommended fix:** hash the exact application IDs/revisions, vote keys and session IDs, then
   compare the approved manifest inside the same SQLite write transaction before changing those
   rows. Prevent application review, role grants, and new bookings during the reset. The owner
   still needs to choose the treatment of test sign-ups and accepted applications before G8.
3. **High · cancellation after advert delivery is claimed.** Node queues confirmation and roster
   together in an immediate transaction. The sidecar rechecks status, roster and profiles after
   live lookups and claims the queued row under an immediate transaction. A withdrawal or
   cancellation that commits after the claim can still precede the external POST. Node leaves the
   claimed row recoverable, and the sidecar does not retry an uncertain send.
   See `sidecar/adverts.py` and `scrims/booking.ts`.
   **Recommended fix:** make the claim the explicit point after which delivery may occur, surface
   that state in the cancellation prompt, and define owner-approved handling for any posted
   advert whose session was subsequently cancelled. Keep outbound sending disabled during validation.
4. **High · permissions after an application has been posted.** The new guard covers writes. An
   existing review embed can remain visible if its channel permissions change or its channel is
   removed from app config. RIONNAG's Archive and public newcomer access also depend on live
   permissions. The layout skips unsupported channel types, and owners/admins bypass overwrites.
   See `review/sync.ts` and `rebuild/layout.ts`.
   **Recommended fix:** reconcile the audience of existing review posts, queue cleanup for posts
   whose channel is unsafe, and periodically check the staff and archive permissions. Verify
   effective access as a regular community member and as a manager before opening applications.
5. **Medium · rebuild recovery and drift.** A create can succeed before its newly assigned Discord
   ID is recorded. A later plan can then treat the object as unknown and create a duplicate.
   The layout plan also previews named permission presets, while full overwrite changes and ordering
   are only in memory. A plan can become stale during execution.
   **Recommended fix:** write a private machine-readable layout change list, atomically persist
   create mappings and reconcile a lost response against the guild inventory before retrying
   creates. Stop on unexpected changes to relevant properties before modifying existing objects.
   G8 should only need to verify the already applied layout and review any drift it finds.
6. **Medium · stale membership and departure race.** The website accepts an expired cached
   positive result on repeated REST failures. The hourly sweep records missing IDs, then deletes
   them after the sweep, so a member who rejoined in the meantime can lose new site data.
   See `web/membership.ts` and `departures.ts`.
   **Recommended fix:** bound outage grace and protect sweeps with a fresh membership check and
   member generation check before the delete. Keep explicit guild-member-remove handling scoped.
7. **Medium · scrim commitments and notification bursts.** A roster can be confirmed again in
   an overlapping session. DM replacement uses stable Discord nonces but has no durable receipt
   across a crash or a retry beyond Discord's nonce window. Startup can accumulate multiple
   non-overlapping opponent notices with historical feed and test sign-ups.
   **Recommended fix:** exclude overlapping confirmed players when building, showing and rechecking
   proposed lineups. Reconcile interrupted sends against known bot messages and exercise a limited
   recipient rollout before using `DM_RECIPIENTS=all`. Keep cleanup scoped to tracked messages.
8. **Medium · collector speed and recovery.** Regular history refresh rereads the lookback and
   all newer posts after the oldest retained source, even when the cursor is current. This can
   delay live handling behind the per-channel replay lock. Real source formats, Codex behavior, and
   Rivals latency were outside the offline tests.
   **Recommended fix:** use the cursor for incremental history, check retained active messages
   separately with a bounded batch, and verify provider behavior with the owner during G8.

### Design check and handoff

| Design area | Review result |
| --- | --- |
| Discord login, optional signup, member dashboard | Implemented with membership-gated routes and a weekly grid. Search accepts names and shows the selected UID. Initial public URL, OAuth configuration, external access and latency still need G8 verification. |
| Start chatting immediately | The layout uses `@everyone` and the new bot has no join gate. Verify actual community and voice access after cutover. |
| Applications stay in Discord | The per-game review flow, owner auto-accept, Tryout and promotion are implemented. See the permission and reset findings for launch conditions. |
| Rebuild in place with existing chats | G6 applied the layout. The executor only deletes empty categories. Final role reset, the review of any layout drift, and the website data decision remain. |
| Scrim finder, merged hosting, owner confirmation | The board, 2/2/2 solver, manual opponent contact, outbound queue, withdrawal and owner alert are implemented. Outstanding delivery and overlap behavior is listed above. |
| Separate collector, fresh RIONNAG data and parked functionality | Source allowlist, deterministic parser, batched fallback, local username search and shared WAL queue are present. Legacy RIONNAG databases stay separate. No new match tracking, rank stats or voice monitoring. |
| Two guilds, one identity and guild commands | The router selects by guild before any feature handler, and registers commands only for that guild. The sole global sync operation clears registrations. The Third Eye port and lock migration have offline coverage. One active connection across legacy and new startup still depends on the cutover procedure. |
| Private data, reviewed destruction, and DM discipline | Private runtime paths are ignored. Cleanup scopes messages, and role planning exposes an exact private manifest. Remaining risks and the deferred source audit are listed above. |

The owner can repeat the two offline suite commands above. For focused verification in `app/`,
run `rtk proxy npm.cmd test -- tests/isolation.test.ts tests/discord-port.test.ts tests/rebuild-cli.test.ts tests/rebuild-reset.test.ts tests/log.test.ts`.
G7 made no live Discord calls and left the live processes, configuration, data and logs untouched.
No changes were pushed. G8 owns the owner's final live test, startup and tunnel changes, and any
approved destructive run. G6's historical layout hash is obsolete because hashes now bind the guild.

## Owner decisions for G8

Confirmed by the owner on 2026-11-28 and relayed by the coordinating chat. These decisions
supersede the older reset, rollback and publication notes above.

- Remove all removable roles from human members, including the owner. The owner keeps the
  protected Rionnag role (`1555657055287648326`). Keep managed roles and leave bot accounts alone.
- The same reset wipes all member site data for everyone, including the owner. That covers logins,
  profiles, availability, applications, votes, bookings and notifications. The owner explicitly
  authorized the wipe of the new site database. The legacy `data/rionnag.sqlite3` and
  `data/scrim_feed.sqlite3` are outside the approved scope. Everyone signs up again.
- Disable the old sign-in startup entry during G8. The owner has ruled out switching back to
  the old Python bot, so skip the rollback rehearsal and Python environment repair.
- Push after live testing is complete at the end of G8 and the public-safety audit passes.

## G7b Review fixes (2026-11-28)

Plan in [G7b Review Fixes](2026-11-28-g7b-review-fixes.md). Committed locally on `rework`.
The first commit includes the coordinating chat's orchestration edit.

### Done

- [x] 38a. The legacy launcher and Node app contend for the same fixed OS gateway lock. The
  Node app checks the application ID returned for the token before gateway login. The old
  supervisor heartbeat check remains for a legacy process started before this change.
- [x] 38b. The final role reset includes the owner and the approved full member site-data wipe.
  Its private manifest contains counts, application IDs and revisions, vote keys and booking
  IDs. A digest covers all rows in the wipe. The app and confirmed CLI reset hold the same
  database lease, and the CLI verifies the digest inside the SQLite write transaction.
- [x] 38c. The sidecar's committed claim determines when an advert may still post after a scrim
  is cancelled. The cancellation form requires acknowledgement and rechecks the claim under the
  write lock. The owner dashboard keeps the destination and posted message visible after
  cancellation, even after the scrim time passes, for manual deletion in Discord.
- [x] 38d. Every tracked review post is checked for unsafe audiences and config removal, including
  decided posts and periods when the owner lookup fails. The existing bot-owned message cleanup
  handles removals. Review buttons must match the tracked Discord message. The runtime audits
  Staff and Archive on startup and every five minutes using the approved layout.

### How the owner can repeat the offline checks

- In `app/`, run `rtk proxy npm.cmd run verify`. Lint, Svelte type checking, 519 tests in
  32 files and the production build passed. The gateway test uses Python and Node with a
  temporary lock name. All Discord calls in the tests use fakes.
- From the repository root, run
  `rtk proxy sidecar/.venv/Scripts/python.exe -m unittest discover -s sidecar/tests -q` and
  `rtk proxy ruff check .`. All 34 sidecar tests passed and Ruff was clean.
- For focused checks, run `rtk proxy npm.cmd test -- tests/instance.test.ts tests/isolation.test.ts tests/rebuild-reset.test.ts tests/rebuild-cli.test.ts tests/scrim-pages.test.ts tests/review.test.ts tests/discord-port.test.ts tests/runtime.test.ts`
  in `app/`. These cover both lock orders, pre-login identity refusal, stale reset approval,
  cancellation after the advert claim, review cleanup and guild isolation.

### Implementation decisions and G8 handoff

- Disable the legacy sign-in entry. Use the canonical legacy service command to stop the old
  supervisor and confirm both children stopped before starting the new supervisor. The lock directly
  protects launches from this checkout. A legacy process already running older code depends
  on the cutover shutdown and the heartbeat fallback.
- Keep `ADVERT_SEND_ENABLED=false` during validation. Schema migration 5 records the destination
  guild for new claims. For an older sent row without the guild ID the dashboard gives the
  channel and message IDs. The owner handles any external post by hand.
- Before the final reset, resolve any external test adverts in Discord while their booking
  records are still available. Stop the new app and sidecar through their supervisor, then
  run `npm run rebuild -- plan` to check layout drift and `npm run rebuild -- reset-roles` to
  preview the combined reset. Review the private `role-reset-details.json` and confirm the new
  hash with `npm run rebuild -- reset-roles --confirm <hash>`. There is one combined reset.
- The member data wipe commits before the role REST calls. If Discord rejects or interrupts
  role removal, keep the app stopped and review a fresh preview for the remaining work. The
  role hierarchy is checked in the preview. Verify the owner's actual roles after the reset.
  The shared collector feed stays available, and the tracked review and DM deletion queue is
  drained by the bot after restart.
- Before opening applications, test Staff and Archive access with a regular community member
  and a manager. Review the startup audit output and verify review access using the configured
  Staff application channel. Owner and Administrator access requires the live check.
- G7 Medium findings 5–8 remain listed above. Live Discord behavior, startup cutover, tunnel
  changes and the approved destructive run belong to G8. The public-safety audit and push are
  also G8 work. G7b used temporary test data and made no live Discord calls.

## G8 Switch-over (2026-11-28)

- **39, offline checks passed.** App lint, types, 519 tests and production build passed. All 34
  sidecar tests and repository-wide Ruff passed. The owner elected to test on the configured guilds
  after approving step 41. The owner confirmed local sign-in and reported no issues in the live
  testing before pausing for the reset.
- **40, complete.** The legacy sign-in launcher was moved out of the Startup folder. The legacy
  supervisor, bot and collector were already offline. The old Python environment was left alone.
- **41, complete.** The owner approved startup. The sign-in launcher was installed and the new
  supervisor started with the site on localhost. The gateway connected, and Discord confirmed two
  RIONNAG guild commands, one Third Eye guild command and zero global commands. The site and sidecar
  health endpoint returned HTTP 200. Future startups use command upsert. The owner saved the local
  and public callback URLs and confirmed local Discord sign-in. Live Rivals search worked. The
  owner approved collector login, which connected and populated the feed after a supervised restart.
  DMs and advert sending are disabled.
- **42, complete.** The live REST inventory was saved privately and the dry run found zero layout
  changes. The layout applied and approved in G6 is current. Live permissions allowed newcomers
  to chat and use Scrim voice and matched the intended Staff, Archive and review audiences.
- **43, complete.** The owner paused live testing and approved the stopped-app reset preview.
  Discord verified that the reviewed roles were removed, the retired Visitor role was deleted and
  the owner retained Rionnag. All member site tables were empty and the collector feed remained.
  The app and collector restarted and the tracked Discord cleanup queue drained.
- **44, complete.** The owner approved DNS and ingress for the `uploader` tunnel. It runs under
  the NSSM-managed `CloudflaredTunnel` Windows service with a service-specific config. The
  validated rule was added to that config and the service restarted after Windows elevation. The
  public site returned HTTP 200 through Cloudflare and the owner confirmed public Discord sign-in.
  The owner then separately approved the all-member DM setting, and the app restarted with it.
  Advert sending remains disabled.
- **45, documentation complete.** Shared and guild documentation now describes the Node
  deployment, the live site and the retired Python runtime. The public audit compares credentials
  from the sidecar and app env files and checks webhook and runtime-file patterns. Publication
  requires the final audit, the owner's review of the rebuild metadata, and approval to merge and
  push.
