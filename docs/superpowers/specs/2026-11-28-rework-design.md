# RIONNAG eSports rework: design

Date: 2026-11-28. Status: approved by the owner on 2026-11-28. Nothing here is built yet.

The chosen stack is TypeScript/Node (see Approaches).
Decisions the owner made are marked **(owner)**. Decisions the
designer made on the owner's behalf are marked **(designer's call)** so they can be checked.

## 1. Intent and why

The owner wants RIONNAG eSports' tooling rebuilt because:

- **Speed.** Interactions feel slow.
- **UI that ordinary members can't follow.** Multi-step modals, paged selectors, ticket channels
  and DM button flows confuse people.

The fix is to move almost all UI to a website at **esports.rionnag.net**, keep Discord as the
community space plus a notification channel, and reorganize the Discord server the way an esports
organization would. The old Python bot is replaced, not ported line by line.

Findings that shaped this:

- Python itself is not the main source of slowness. The waits come from serialized Rivals provider
  lookups with rate-limit pacing, per-member locks, Discord rate limits, and UI built from many
  interaction round trips. A web UI removes most of those whatever the language.
- The scrim collector extracts every collected message by spawning the Codex CLI (an LLM call, up to
  300 s timeout) per message. That is the slowest and most fragile part of the scrim finder.

## 2. Goals, non-goals, anti-goals

Goals
- esports.rionnag.net: Discord login, profile/sign-up, member dashboard, scrim finder, scrim hosting,
  owner dashboard. **(owner)**
- Joining the Discord server gives instant access; signing up on the site is optional and comes
  after. **(owner)**
- The build is split into groups of steps, each done in its own new chat with a chosen model, with an
  owner test stop between groups. See docs/superpowers/plans/2026-11-28-rework-orchestration.md.
  **(owner)**
- Manager review of applications stays inside Discord. **(owner)**
- Discord server rebuilt in place with a clean esports-style role and channel structure, keeping
  chosen existing chats. **(owner)**
- Scrim finder working again and shown on the member dashboard. **(owner)**
- Scrim hosting on the site: players vote for times and join with their role; the owner alone
  confirms. **(owner)**
- Collector rewritten and well optimized. **(owner)**
- Fast: pages and bot responses feel instant at the server's scale (small player count). **(owner)**

Non-goals (for this project)
- Match tracking/result publishing, the voice-room monitor, and Rivals rank/win-rate stats. These are
  parked and documented in section 11. **(owner)**
- Migrating data from data/rionnag.sqlite3 or data/scrim_feed.sqlite3. Everyone starts fresh on the
  site. **(owner)**
- Advanced scrim-finder filters (planned later; leave room for them). **(owner)**

Anti-goals (would count as failure even if it works)
- Anything that makes a newcomer go through a gate, ticket or multi-step Discord form before they can
  chat.
- A second connection for the RIONNAG bot identity, or running old and new bots at the same time.
- Leaking credentials, webhook URLs, member answers, logs or databases.
- Breaking or mixing in The Third Eye; its isolation rules still hold.
- Deleting channels, roles or data without the owner's explicit approval of the exact list.
- DM spam: the old "one edited DM per person per scrim" discipline must survive.

## 3. Constraints

- Everything runs on the owner's Windows PC. Public access is via the existing **cloudflared** tunnel
  on this PC (config already routes rionnag.net, files., school., mc. to local ports). The PC must
  stay awake and online, as today.
- One bot identity, one gateway connection, serving both RIONNAG eSports (guild
  1554260744327929987) and The Third Eye (guild 1549838808680374293). Commands are guild-registered;
  no global feature commands; every listener and component handler checks its guild.
- The scrim collector logs in as the owner's personal account (a selfbot). This is against Discord's
  terms and risks the owner's account; the owner has accepted that risk. It must stay a separate
  process.
- rivals-api (the owner's own library) is Python and depends on curl_cffi TLS impersonation with a
  Camoufox browser fallback, so it cannot be called directly from Node.
- AGENTS.md hard rules apply: never kill Python processes by name, never print secrets, never wipe a
  server's data without explicit authorization, keep server features isolated, keep private state in
  ignored paths.

## 4. Approaches considered

All three keep the collector as a Python process and keep one bot connection.

| | A. TypeScript / Node (chosen) | B. Rust backend | C. Stay in Python |
| --- | --- | --- | --- |
| Shape | One Node app: SvelteKit site + discord.js bot + better-sqlite3 | axum + serenity/poise + rusqlite, plus templates or a separate TS frontend | FastAPI site + cleaned-up discord.py bot |
| For | One language for site, bot and shared types; best Discord library; fast, light pages | Smallest footprint, fastest raw code | Most reuse, least risk |
| Against | New stack beside the Python sidecar | Pages still need HTML/JS; slower to build and change; speed gain unnoticeable at this scale | Keeps the codebase the owner wants to leave; still needs a frontend |

**Chosen: A (owner).** The owner's reason: Node handles the web side well. The owner also hoped Node
could replace the selfbot; research showed otherwise (below), so the collector stays Python.

Selfbot library check (2026-11-28):
- discord.js-selfbot-v13 was archived on 2025-10-11.
- Its forks are single-maintainer and small: youtsuho fork 32 stars, ~840 npm downloads/month;
  djs-selfbot-v13 16 stars, ~2k/month; trickstarcandina v14 fork 9 stars, not on npm, self-described
  as not production-ready.
- discord.py-self: 1,295 stars, 241 forks, ~72.5k PyPI downloads/month, active.

**Decision: collector stays Python on discord.py-self, rewritten (owner).** Revisit if a Node fork
becomes well maintained.

Migration strategies considered (owner's question 5):
- Piece-by-piece port with both running: rejected; requires two connections or a bridge, and the UI
  is moving to the web anyway.
- Keep Python running for some features: rejected for the same single-connection reason.
- **Build new, switch over once: chosen (designer's call).** Python stays in the repo as rollback
  and as reference for parked features.

## 5. System shape

```
             Discord (both guilds)                       Other servers' scrim channels
                    |  one bot connection                         |  owner's user account
            +-------v--------------------------+        +---------v-------------------+
            | Node app (TypeScript)            |        | Python sidecar              |
            |  - SvelteKit site (esports.)     |  SQLite|  - collector (discord.py-self)
            |  - discord.js bot                |<------>|  - advert sender            |
            |  - matching, hosting, notifies   |  (WAL) |  - rivals-api username search
            +-------^--------------------------+        |    on 127.0.0.1 only        |
                    | localhost port                    +-----------------------------+
            cloudflared: esports.rionnag.net -> localhost:<port>
            Supervisor (existing per-user Windows startup) runs both, restarts on crash
```

- **One Node process** serves the site and runs the bot. The web routes and bot share in-memory state
  and the same database handle, so a site action can update Discord without IPC. **(designer's call)**
- **Python sidecar** is one process in its own venv with discord.py-self and rivals-api. It does three
  things: collect scrim adverts, send owner-approved adverts from the owner's account, and answer
  username searches on a localhost-only HTTP endpoint for the Node app. **(designer's call)** Merging
  search into the sidecar avoids a third process; it never exposes a port outside 127.0.0.1.
- **Storage:** one new SQLite file for the Node app (WAL mode), path
  data/servers/rionnag/esports.sqlite3, and the sidecar's feed/queue tables in that same file or a
  sibling file it owns (builder decides; see section 12). Old databases are not read or modified.
  **(designer's call)**
- **Why SQLite and not "no database" (owner asked):** it is an in-process file with microsecond reads,
  faster than a network database and safer than JSON files; scrim votes and review decisions must
  survive restarts. Read-heavy results (which scrims fit each member) are recomputed when inputs
  change, not per page load. **(designer's call)**
- **Supervisor:** keep the existing per-user hidden Windows startup supervisor concept, changed to run
  the Node app and the Python sidecar instead of the old bot and collector. Whether it stays as
  rionnag/service.py or is rewritten is the builder's choice; behavior (status/restart/stop/start,
  15 s crash restart, owns its process trees, never kills by name) must be kept. **(designer's call)**
- **Repo layout:** same repository. New Node app in a new top-level directory (for example app/), new
  sidecar in a new directory (for example sidecar/). Old rionnag/ and scrim_collector/ stay untouched
  until the owner decides to remove them. **(designer's call)**

## 6. Identity, onboarding and review

Joining
- Joining the Discord server gives immediate access to what Visitors get today: community chats,
  read-only game channels, the scrim voice room. No ticket, no form. **(owner, details designer's call)**
- The Visitor role (1554272420959879188) is retired; a default community role is given on join, or
  @everyone carries community permissions. Builder picks the simpler one that keeps roster channels
  hidden. **(designer's call)**

Signing up (optional, on the site)
- Log in with Discord OAuth2 (identify scope); this links the Discord account. Only members of the
  RIONNAG guild can submit. **(owner: link Discord account; scope designer's call)**
- Profile form for Marvel Rivals, carrying the current form's content: Rivals account (username or
  UID), time zone, best role, second-best role, weekly availability. **(designer's call: same fields)**
- Rivals account: type a username, pick the real account from search results (via sidecar). Store
  name and UID. No rank/win-rate fetch. Account uniqueness kept: one UID cannot back two active
  members. **(owner: search only; uniqueness designer's call)**
- Availability: a visual weekly grid in the member's own time zone, multiple blocks per day,
  overnight blocks belong to their starting day. Time zone list widens from the current four US zones
  to any IANA zone. **(designer's call)**
- Forms are defined in config (not code) with stable question keys so a future second game is a
  config change. **(designer's call)**

Review (stays in Discord) **(owner)**
- Submitting posts an application embed into a staff review channel for that game, with Accept and
  Reject buttons. One channel per game, not one ticket per person. **(designer's call)**
- Rules kept from today: only the selected game's managers review; a manager can't review
  themselves; the server owner can review anyone, including themselves, and the owner's own
  application is accepted automatically.
- Applicant sees pending/accepted/rejected on their dashboard, can edit while pending (the review
  embed updates in place), and gets one short DM on decision with a link to the site.
  **(designer's call)**
- Accept grants the Tryout role. Ladder stays Tryout -> Team -> Manager; managers also hold the team
  role. `/promote` stays as a Discord command. **(designer's call)**

Existing members at switch-over **(owner)**
- No data carried over, and no roles carried over. Once the rework is done, every member's roles are
  removed except the owner's and the bot's. Nobody is on the team except the owner; everyone else
  starts as a community member and signs up through the site and Discord review like a newcomer.
- Managed roles (boosters, integrations) can't be removed by Discord and are left alone; other bot
  accounts are left untouched. **(designer's call)**
- This is an explicit, one-time authorization from the owner (2026-11-28) for this rework only. It
  grants no permission for future role or data wipes.
- Leaving the server deletes the member's site data, as today. **(designer's call)**
- Form version resets (forcing everyone to refill on form change) are dropped; changed forms just ask
  members to update missing fields. **(designer's call)**

## 7. Member dashboard and scrims

Dashboard (one page per logged-in member) **(owner)**: profile and application status,
availability, and the Scrims page below.

### Scrims: one merged feature (owner, 2026-11-28)

Hosting and the finder are merged into **one Scrims page**. Both answer "can our team play at this
time, and is there an opponent?"; the only difference is where the opponent comes from (an advert
another team posted, or our own advert). Players don't have to care which.

```
Scrims                                    [only times that fit me ▾]
──────────────────────────────────────────────────────────────────
Sat 8:00–10:00pm (your time)
  Team 4/6   Tank ●●  DPS ●○  Support ●○        [ I'm in as DPS ]
  Opponents: 2 adverts found (Diamond–GM, Plat–Diamond)
──────────────────────────────────────────────────────────────────
Sun 7:30–9:30pm
  Team 6/6 ✓ ready — waiting for owner
  Opponents: none yet → owner can post our own advert
```

- **Times:** candidate start times (30-minute grid, 2-hour sessions, 14 days ahead), filtered by
  default to times that fit the member's availability. **(designer's call: grid kept from today)**
- **Players do one thing:** press "I'm in" on a time. The site assigns their main role, or their
  second role if that fills a gap.
- **Roles (owner):** every member has exactly one main role (required) and may optionally add a
  second role. A time is **ready** only with exactly 2 Vanguard (tank), 2 Duelist (DPS) and
  2 Strategist (support). Players are placed on their main role; a second role, if set, may be used to
  fill a gap. **(designer's call)** Prefer the lineup with the fewest second-role placements.
- **Opponents attach automatically:** collected adverts whose interval covers a time appear under it
  with opponent rank range and a link to the source advert.
- **Owner confirms (owner):** when a time becomes ready, the owner gets one notification. On the owner
  dashboard the owner either answers an opponent's advert or, if none fits, posts our own anonymous
  advert through the sidecar. Only the owner confirms, because adverts go through the owner's account.
  **(designer's call)** Answering an opponent's advert stays manual for now (the dashboard shows the
  advert and its link); the bot does not auto-reply to other teams from the owner's account.
- **After confirmation:** players see it on their dashboards and can withdraw ("can't make it"); the
  owner sees the updated roster and can cancel with confirmation; a withdrawal that breaks the 2/2/2
  team notifies the owner.
- **Who can join:** accepted members (Tryout, Team, Manager). Community members can't.
  **(designer's call)**
- Filters beyond "fits me" come later; leave room for them. **(owner)**

Scrim collection (feeds the Scrims page) **(owner: make it work again)**
- Sidecar collects adverts from configured source channels, catches up history after downtime, and
  tracks edits/deletes, as today.
- Extraction rewritten for speed and reliability **(designer's call)**:
  1. Deterministic parser first: Discord `<t:UNIX>` timestamps, rank names/abbreviations
     (GM, Dia, Plat, Cel, OAA, divisions I-III), common time formats with explicit zones
     (ET means America/New_York with daylight saving).
  2. LLM extraction only for messages the parser can't resolve, batched, with the same strict output
     schema and validation as today.
  3. The rules from the current prompt are kept: both an explicit rank and an exact start are needed;
     ignore Overwatch ranks, cancelled/filled/past offers; never guess dates or zones.
- Node attaches each offer to the candidate times it covers (full interval covered). An offer with
  only a start time attaches to the session beginning then, or at the next half hour **(owner,
  2026-11-28)**. Recompute when offers or availability change, not per page load.
  **(designer's call)**
- When our own advert is posted, the sidecar validates current membership and profiles before sending
  and never auto-retries an uncertain send (it reconciles from account history instead), as today.

Owner dashboard **(owner)**: ready times awaiting confirmation (with their opponent adverts),
confirmed scrims, cancel, advert status; review queue is in Discord, not here.

## 8. Notifications

Discord only notifies, and every notification links to the site. **(owner)**

- One DM per member per scrim time, edited as the state changes; deleted after the session ends.
- Edits do not notify, so important news replaces that DM with a new one: a scrim confirmed or
  cancelled, and for the owner a team ready or a confirmed team short **(owner, 2026-11-28)**.
- **Opponent found (owner):** when an advert appears for a time a player fits and that time's team
  isn't full, the player gets a DM ("A scrim Sat 8pm fits you, 4/6 in. Join on the site."). Joining
  happens only on the site. No channel post for this. **(designer's call)** Not sent to players who
  already joined that time.
- Other events: application decision; scrim confirmed; scrim cancelled; owner: a time is ready to
  confirm, a confirmed scrim lost a player.
- Embeds short, no buttons except review Accept/Reject. **(designer's call)**
- Mentions disabled in lists of player names, as today.

## 9. Discord server rebuild

Same guild, reorganized like an esports organization (owner): information/announcements, community,
per-game roster area, staff area, scrims.

- **Full freedom over layout (owner):** channels and categories may be renamed, moved, re-permissioned
  and restyled so the server looks clean and professional. New channels and categories may be created.
- **Plain, clean names (owner, 2026-11-28):** drop the special/decorative Unicode fonts from channel,
  category and role names; use plain readable text. The server's own name may be changed too.
- **Testing (owner, 2026-11-28):** no rehearsal server. The rebuild tools are tested on the live
  RIONNAG server itself: dry run first, owner reviews it, then the real run.
- **No channel with chat history is deleted (owner).** Existing chats are kept and renamed/moved into
  the new layout. **(designer's call)** No channel is deleted at all; channels that don't fit the new
  layout (for example old ticket/application channels, which hold member answers) go into a hidden
  staff-only Archive category. Empty categories left behind may be deleted.
- Step 1, read-only inventory: the new bot lists every channel with category, last activity and
  message count, and the builder proposes the new layout (name, category, permissions per channel).
  The owner approves it before anything changes. **(designer's call)**
- Roles: the protected Rionnag role keeps its ID; roles whose meaning is unchanged (team
  1554272432309797015, tryout 1554275227901632512, manager 1554281222023421992) are reused and renamed
  if needed; others are created fresh; obsolete roles (Visitor) may be deleted once no channel
  overwrite depends on them. **(designer's call)**
- Final step, after the layout is done: remove every member's roles except the owner's and the bot's
  (section 6). **(owner)**
- The rebuild is a script with a dry-run mode that prints the planned changes, then runs with owner
  confirmation. It is idempotent so it can be re-run, and writes the before/after mapping (channel and
  role IDs only, no message content) to a private ignored file. **(designer's call)**

## 10. The Third Eye

The bot is multi-purpose **(owner)**: features for other servers stay separate modules with their
own commands and data, loaded by the same bot at startup. The Third Eye is not an esports server; it
only has `/uwuify`. Because there is one bot connection, `/uwuify member` moves into the Node app with
its current behavior and its own data path (data/servers/third_eye/). **(designer's call)** Contract to preserve
(docs/servers/third_eye/README.md): Manage Messages required; webhook repost with display name and
avatar; original deleted only after a successful repost; no pings; attachments re-uploaded; long text
attached; URL-only/bot/webhook/poll/sticker messages untouched. The transform must match StarrFox
uwuify 1.3.1 (smileys, yu substitutions, stutter); port it and test it against the Python library's
outputs. Existing locks carry over, since the owner wants The Third Eye kept as it is; the builder
confirms the schema and copies only locked user IDs. **(designer's call)**

## 11. Parked features (keep context for later)

The Python code stays in the repo as the reference. When reviving one, start from these files and from
docs/servers/rionnag/architecture.md, which describes the behavior in detail.

| Feature | What it did | Key rules | Files |
| --- | --- | --- | --- |
| Rank and win-rate stats | Showed current/peak rank, current-season win rate, hero and class win rates, leaderboard placements on applications and `/lookup` | rivals-api 5.x `win_rate`/`hero_win_rates`/`class_win_rates(season="current")`; Normal vs Precise method; results cached per UID; failures retryable, no all-season fallback; serialized lookups with 429 backoff. Currently buggy, which is why it's parked. | rionnag/integrations/rivals.py, rivals_config.py, rionnag/ui/player_stats.py, rionnag/services/lookup.py |
| Match tracking and results | Detected Custom game starts/ends for a scrim and published verified results | Scrim creator pinned as tracker and kept in the starting lineup; retries rotate to the next real starter after 5 minutes without a verified result; fetch only the newest custom match, verify identity, timing and teammates; unverified games stay pending; respect provider cooldowns | rionnag/scrims/scrim_monitor.py, scrim_results.py, scrim_rivals.py, scrims.py |
| Voice-room monitor and lineups | One shared scrim voice room supplied attendance; lineup, rerolls, substitutions, manager edits | Passive: never moves or mutes members; Visitors can speak but never enter queue/lineup/subs; saved channel mappings reconnect after restart | rionnag/scrims/scrim_discord.py, scrims.py, scripts/consolidate_scrim_voice.py |

Rivals username search stays active (via the sidecar). Everything else Rivals-to-Discord is parked.

## 12. Open items

Answered by the owner (2026-11-28):
1. Test bot: no separate test bot or test server; use the real bot on the real servers with care
   (see the progress log, G1).
2. Scrim alerts: DM the players who fit; they join on the site (section 8). Hosting and the finder
   are merged into one Scrims page (section 7).
3. The Third Eye: stays as it is, as its own module in the multi-purpose bot; locks carry over
   (section 10).

Still open for the owner: repairing the
old Python environment so rollback works (before G8). G6 testing: on the live server, dry run first (section 9).

For the builder (settle and record):
- Final channel/role layout, proposed from the inventory for owner approval.
- Site visual design (owner wants it clean and simple for non-technical members; no mockups were made
  in this session).
- Local port for esports.rionnag.net and the cloudflared ingress/DNS change, applied at switch-over
  with the owner's approval.
- Whether sidecar tables live in the main SQLite file or a sibling file.
- LLM used for fallback extraction (current: Codex CLI, gpt-5.5, medium effort).
- Supervisor: adapt rionnag/service.py or rewrite.
- Session storage and CSRF handling for the site.

## 13. Switch-over

1. Build and test against the test server (pending open item 1). Tests include guild isolation, the
   team-composition rule, availability/time-zone edge cases (DST, overnight), and the uwuify port.
2. Stop the old supervisor's bot and collector through `rionnag.service stop` (never by process name).
   The inventory must use the RIONNAG bot identity, so the old bot has to be off first.
3. Start the new supervisor (Node app + sidecar). Confirm command sync for both guilds and the gateway
   connection in the private log. The Third Eye is live again from this point.
4. Run the read-only channel inventory on the live guild. The owner approves the keep/archive/delete
   list. Until then the server runs as-is; nothing is gated, since joining no longer needs onboarding.
5. Run the server rebuild with the approved layout (dry run first), then remove all members' roles
   except the owner's and the bot's.
6. Add esports.rionnag.net to cloudflared and announce the site.
7. Rollback: stop the new supervisor and start the old one; old databases were never touched. Channel
   and role changes from step 5 are not rolled back automatically.
