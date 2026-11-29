# Multi-team build: progress

Plan: [2026-11-28-multiteam.md](2026-11-28-multiteam.md). Design:
[2026-11-28-multiteam-design.md](../specs/2026-11-28-multiteam-design.md).

Each lane ticks its tasks here after committing them, with one line: done, next, anything
half-finished. The coordinator records lane launches, merges and owner decisions.

## Coordinator log

- 2026-11-28: design approved; plan written. Owner allowed bringing down the live service (via the
  supervisor only). Assistant token and OpenAI key are collected in lane 7.
- 2026-11-28: launched lane 0 (Haiku 5.5 medium, mt/cleanup) and lane 1 (Sonnet 5.5 high,
  mt/foundation), each in its own worktree from 3bb6e37.
- 2026-11-28: lane 0 merged into rework (5318761). Lane 7 to-do from it: AGENTS.md still points at
  deleted rionnag/servers/*/AGENTS.md; README, CHANGELOG and docs mention scrim_collector and bot.py;
  CI lost its Python lint (ruff) step with pyproject.toml, consider adding ruff to sidecar checks.

- 2026-11-28: lane 1 merged into rework (4766a99); app verify green on the merge. Live service
  stopped through the supervisor (owner-authorized) because it locked app/node_modules. It stays
  stopped until lane 7. Launched lane 2 (Sonnet 5.5 high, mt/teams) and lane 3 (Sonnet 5.5 high,
  mt/sidecar) from the merge.

- 2026-11-28: lane 3 merged into rework; 115 sidecar and 446 app tests green on the merge. Lane 6
  must judge these lane 3 gaps (fix if cheap): DMs received while the sidecar is offline are never
  fetched; a captcha fails only one row and the queue keeps sending (should pause sending instead);
  finder extraction has no daily OpenAI call cap. Owner asked whether "opponent found" player DMs
  (kept by lane 1) are still wanted: answer pending.

- 2026-11-28: lane 2 merged into rework; 588 app tests and 115 sidecar tests green on the merge.
  Lane 7 to-do from lane 2: enable the Server Members privileged intent, update bot invite
  permissions, check live whether the forum needs Community enabled. Launched lane 4 (Sonnet 5.5
  high, mt/scrims). "Opponent found" DMs kept for now pending the owner's answer.

- 2026-11-28: lane 4 merged into rework; 731 app tests green on the merge. Lane 7 to-do from lane 4:
  set ADVERT_CHANNEL_ID in app/esports.env equal to the sidecar's, OWNER_DISCORD_ID,
  ADVERT_SLOWMODE_SECONDS if slowmode > 900; enable assistant sending before teams fill times (or
  OUTREACH_PER_HOUR=0). Lane 6 to judge: a time waiting on the outreach hourly limit is not advertised
  meanwhile. Launched lane 5 (Opus 5.5 high, mt/conversations).

- 2026-11-28: lane 5 hit the 5-hour limit after 5.4 and was resumed in the same thread at the reset;
  merged into rework; 823 app tests green on the merge. Lane 7 to-do from lane 5: OPENAI_API_KEY and
  OWNER_DISCORD_ID in app/esports.env, Direct Messages intent, npm install for openai. Launched lane 6
  (Sonnet 5.5 high, mt/review).

- 2026-11-28: lane 6 merged into rework; 867 app and 121 sidecar tests green on the merge. Owner
  decisions requested before lane 7 (see multiteam-review.md "Owner decisions").

## Lane 0: Python and docs cleanup
- [x] 0.1  - [x] 0.2
- Lane 0 (mt/cleanup): complete. 0.1 and 0.2 done (retired Python bot, scrim_collector, root tests, pyproject/requirements, Third Eye docs and Python scripts removed; tests.yml now app + sidecar only); sidecar 35 tests and `npm run verify` (518 tests) green at aa2ec01. Next: lane 1 owns app/src. Nothing half-finished.
- Lane 1 note: `app/src/lib/server/instance.ts:11` comment still says "Must match rionnag/instance.py" (stale; not edited, app/src is lane 1's). `app/tests/isolation.test.ts:131` uses a JS variable named `rionnag`, lane 1 rewrites that file.

## Lane 1: Foundation
- [x] 1.1  - [x] 1.2  - [x] 1.3  - [x] 1.4  - [x] lane complete

- 1.1 done: baseline schema in `app/src/lib/server/db/001-baseline.ts` (plus `scrim_advert_seen(guild_id, ...)`,
  which the moved DM code needs); database is `data/esports.sqlite3`. Next: 1.2. Half-finished: code that
  still uses removed tables fails its tests until 1.4.
- 1.2 done: feature modules (bot/features.ts), global commands, config drops guilds/reviewChannels and
  adds optional ownerDiscordId. Next: 1.3. Half-finished: old server modules and routes are unwired and
  broken until 1.3 and 1.4.
- 1.3 done: /uwuify is features/uwuify with per-server locks in `uwu_locks`. Next: 1.4. Half-finished: the
  old servers/ modules, scrim code, routes and their tests are still to be removed or moved.
- 1.4 done: scrim and DM code is in features/scrims/ and team-scoped; old modules, routes and Third Eye
  mentions in lane 1 folders are gone; app verify passes (434 tests). Next: lanes 2 and 3. Nothing
  half-finished in app/.

Lane 1 notes for later lanes (differences from the plan):
- Teams must exist before votes: every features/scrims function now takes guildId, and eligibility is
  team membership plus a profile with a game account. Lane 4 does not need to add guild_id again.
- Gone with their tables, for lane 4 to replace: owner ready/short-team events, advert_queue,
  the /scrims and /owner/scrims pages and MyScrims.svelte (old UI is at commit 3bb6e37), and the loop
  that ran planNotifications, deliverNotifications, expiry and trash. Nothing calls them yet, nothing
  reacts to a profile save, and nobody is told when a confirmed team loses a player.
- features/scrims/advert.ts (old LFS text) was moved unchanged and is unused; delete it in lane 4.
- DM subjects are scrim:<guild_id>:<start>; their links point at /team/<guild_id>/scrims (lane 4).
  Opponent-found DMs to non-joiners are kept, per team. Lane 4 should confirm they are still wanted.
- Site sign-in is still limited to the Rionnag server (RIONNAG_GUILD_ID in services.ts) until lane 2.
  Services no longer has guildOwner or changed().
- bot/router.ts handles commands and components only. Autocomplete goes through events.interactionCreate.
- Schema extras: scrim_advert_seen table; one listed advert item per team and start; one open outreach
  per team and start; one notified or linked owner_queue row; conversations.guild_id is set exactly
  when kind is forum. advert_post.channel_id is NOT NULL and no row is seeded.
- Until lane 3: sidecar/tests/test_adverts.py fails against the new schema (11 errors, no applications
  table), and the sidecar waits for schema version 5 if ADVERT_SEND_ENABLED is on. The supervisor no
  longer passes the two guild arguments.
- For lane 7: docs/superpowers older files still mention the removed server; README.md, AGENTS.md and
  docs/ still describe the single-server design.

## Lane 2: Teams and site
- [x] 2.1  - [x] 2.2  - [x] 2.3  - [x] 2.4  - [x] 2.5  - [x] lane complete

- 2.1 done: `lib/ranks.ts` (RANKS, rankIndex, isRankRange) and `features/teams/store.ts`. Next: 2.2.
  Nothing half-finished.
- 2.2 done: `/setup` (features/teams: setup, permissions, REST port `discord.ts`, role apply in
  `sync.ts`, hook lists, team-log poster), wired into services. Next: 2.3 (member and guild events,
  lifecycle). Nothing half-finished.
- 2.3 done: role sync both ways (member events, last-Manager restore), departures, startup
  reconcile, bot-removal lifecycle with 30-day purge, `onMemberRemoved` hook. Next: 2.4. Nothing
  half-finished.
- 2.4 done: open Discord sign-in, about page, invite links, team switcher, `requireTeam` guard and a
  placeholder `/team/[guild]/scrims` page (lane 4 replaces it). Next: 2.5. Nothing half-finished.
- 2.5 done: team settings, `/account` (leave team, delete account; delete button on the profile page
  too), plus fixes so unseen-member events and half-set-up teams change nothing. `npm run verify`
  passes (576 tests). Next: lane 4. Nothing half-finished.

Lane 2 notes for later lanes:
- `getServices().teams` (`createTeams`): `store`, `hooks`, `sync`, `setup`, `lifecycle`, `poster`,
  `discord`, `changeRange()`, `start()`. Register hooks in `services.ts` right after `createTeams`, so
  website actions fire them even with the bot off. No migration was added.
- Hooks (awaited, errors logged): `onTeamInactive(guildId)`, `onTeamRangeChanged(guildId)` (site and
  setup) and a third one, `onMemberRemoved(guildId, userId)`.
- Lane 4: before `onTeamInactive`, lane 2 has cancelled future sessions and deleted the team's
  votes; advert items and outreach are untouched. `removeMember` deletes votes but leaves
  `session_players`: withdraw them and tell Managers from `onMemberRemoved` (on account deletion the
  rows are deleted right after the hook). Nobody is DMed about a cancellation yet.
- Lane 5: end the team's forum relays from `onTeamInactive`; their rows are untouched.
- A team is out of the server when `inactive_since` is set, whatever `status` says: a blocked team
  stays `blocked`. Block and unblock with `store.setBlocked`. `features/scrims/notify/plan.ts` still
  filters on `status <> 'inactive'` and should filter on `inactive_since IS NULL`.
- `#team-log` lines: `store.log(guildId, text)`; write people as `<@id>`, nothing is pinged.
- Team pages call `requireTeam(teams.store, locals, params.guild, 'manager'?)` from `web/guard.ts`
  in every load and action.
- Feed offers may hold a bare rank such as `Diamond`; `RANKS` has only divisions, so overlap code
  must expand it.
- Gone: `web/membership.ts`, `Services.membership`, `StartOptions.fetchMember` (tests pass
  `teamDiscord`), `locals.unverified`.

Lane 2 choices where the spec was silent or the plan differed (coordinator: check with the owner):
- A team role given by hand to someone off the team does not add them (joining is by invite only);
  `#team-log` says so.
- A member update is only followed when the member's earlier roles are known. All team members are
  fetched when the bot connects and after `/setup`.
- `/setup` also requires of the bot: View Channels, Send Messages, Send Messages in Threads, Read
  Message History, Embed Links, Attach Files, Add Reactions.
- A blocked team whose server removed the bot keeps its bare row after 30 days, so the block stays.
- Account search needs a team or a saved profile, since anyone may now sign in.
- The "Sign in" link shows in browsers that have signed in to a team before (a cookie).

For lane 7: enable the Server Members privileged intent; the bot invite needs Manage Roles, Manage
Channels, Manage Webhooks, Manage Threads, Create Invite, the posting permissions above and Manage
Messages (uwuify). Check live that forum creation works without Community turned on; setup reports
it if not.

## Lane 3: Sidecar
- [x] 3.1  - [x] 3.2  - [x] 3.3  - [x] 3.4  - [x] lane complete

- 3.1 done: new sidecar settings, `sidecar/link.py`, `/wake` on the search server, guild arguments
  removed, supervisor passes `LINK_SECRET`, `NODE_LINK_PORT` and `SIDECAR_PORT` to both children.
  Next: 3.2. Half-finished: test_adverts.py still fails (11) until 3.2 removes it.
- 3.2 done: `sidecar/outbox.py` and `sidecar/account.py` replace the advert sender; message creates
  are attempted once; failure codes are in sidecar/README.md. Next: 3.3. Nothing half-finished.
- 3.3 done: `sidecar/dms.py` stores accepted DMs and wakes `dm`; messages by others under the
  advert are counted and wake `advert`. Next: 3.4. Nothing half-finished.
- 3.4 done: the fallback uses the OpenAI Responses API (`openai` 3.x, default `gpt-6-luna`), and a
  post with unusable answers is given up after three. Next: lane review. Nothing half-finished.
- Lane 3 (mt/sidecar): complete; 115 sidecar tests and app `npm run verify` (446 tests) green.
  Self-reviewed only (no subagents); lane 6 is the independent read. The exact link, DM, advert
  and outbox behaviour is in `sidecar/README.md`.

Lane 3 differences from the plan:
- Discord does not keep nonces in history, so an `uncertain` send is matched by nonce when
  present, otherwise by an identical own message from around the claim that no other row claimed.
- A message create gets one attempt: `sidecar/account.py` wraps discord.py-self's private HTTP
  session (its own retries could post twice). If a library upgrade moves that session, sends
  fail rather than risk doubling.
- Interrupted or failed reactions, edits and deletes are repeated; retries stop after about 9
  minutes (`unavailable`). A waiting row holds back later rows.
- Advert actions are refused (`channel_not_allowed`) unless they name the sidecar's
  `ADVERT_CHANNEL_ID`.
- `NODE_LINK_PORT` is read from the app env file by the supervisor, not by app/src config.

Lane 3 notes for lane 4:
- Read `LINK_SECRET`, `NODE_LINK_PORT` and `SIDECAR_PORT` from `process.env` (keep the secret out
  of logs). Serve `POST /wake` on 127.0.0.1, body `{"topic":"dm"|"advert"|"outbox"}`, 204 or 401.
  Wake the sidecar with exactly `{"topic":"outbox"}`.
- Document `NODE_LINK_PORT` (default 8102) in `app/esports.env.example`.
- Create the `advert_post` row with the same channel ID as the sidecar's `ADVERT_CHANNEL_ID`, and
  reset `others_since_post` yourself; the sidecar only increments it.
- Outbox: IDs are strings, `nonce` is 1 to 25 characters and unique per row, results and error
  codes as in the README. Rows queued while `ASSISTANT_SEND_ENABLED=false` all send when it is
  turned on, so expire or cancel stale ones.

Lane 3 notes for lane 5:
- `dm_inbox.content` and `attachments` can both be empty (sticker, forwarded message).
  Attachments are `{url, filename, size, content_type}`.
- `dm_send` attachments must be Discord CDN URLs; over ten files or over 10 MiB become links.
- To keep handling someone who has left the post server mid-conversation, keep them in `dm_allow`.
- DMs sent while the sidecar is disconnected are never fetched.
- `captcha_required` fails one row; the sidecar does not pause later sends.

Lane 3 notes for lane 7:
- Before starting the new sidecar, rerun `uv pip install -r sidecar/requirements.txt` in the live
  venv (`openai` is new; the sidecar will not import without it).
- Private `sidecar.env`: `ADVERT_SEND_ENABLED` is now `ASSISTANT_SEND_ENABLED`,
  `SCRIM_ADVERT_CHANNEL_ID` is `ADVERT_CHANNEL_ID`, `CODEX_*` is `OPENAI_API_KEY` and
  `OPENAI_MODEL`. Check the outbox is empty before enabling sending.
- Extraction has no daily call limit; anyone posting in a source channel can cause calls.

## Lane 4: Scrims, link and advert board
- [x] 4.1  - [x] 4.2  - [x] 4.3  - [x] 4.4  - [ ] 4.5

- 4.1 done: team scrims page (join, leave, withdraw, Managers' confirmed rosters), the scrim DM round
  back per team (`features/scrims/index.ts` + `runtime.ts`, `OPPONENT_DMS` flag, default on), removed
  or withdrawn players logged to Managers, profile saves poke the round. Old `advert.ts` deleted.
  Next: 4.2 (link). Nothing half-finished; confirm/cancel buttons come in 4.5.
- 4.2 done: `server/link/` (outbox writer with cancel and one-hour expiry, loopback wake server and
  client, 30 s sweep, `awaitResult`), wired into services (listens only with the bot on);
  `NODE_LINK_PORT` in `esports.env.example`. Next: 4.3 (board). Nothing half-finished.
- 4.3 done: `features/adverts/board.ts` (stable numbers, one-day hold, three per team, 2000-char
  limit, team-log lines). The advert lists soonest first, each line with its own number (spec over
  the plan's "numbers ascending"). Next: 4.4 (sync and bump). Nothing half-finished.
- 4.4 done: `features/adverts/sync.ts` (one advert action at a time, bump, backoff), migration
  `002-advert-action` (`advert_post.outbox_id`), advert settings in config and the env example,
  range and team-inactive hooks wired. Next: 4.5 (automation). Nothing half-finished.

## Lane 5: Conversations
- [x] 5.1  - [x] 5.2  - [x] 5.3  - [x] 5.4  - [x] 5.5  - [x] 5.6  - [x] lane complete

- 5.1 done: `features/conversations/match.ts` (item numbers and `#n`, clock times in ET or a zone the
  DM names, weekdays, `<t:…>` stamps; ranks, stacks and long sentences are not numbers). Next: 5.2.
  Nothing half-finished.
- 5.2 done: `conversations/ai.ts` (`openai` 7.57.0, Responses API, strict `{kind,item}` schema,
  anything else or a failed call is `unclear`) and `limits.ts`; `config.dms` (DM_AI_ENABLED,
  OPENAI_API_KEY as a Secret, OPENAI_MODEL `gpt-6-luna`, DM_TIME_ZONE, limits) in the env example.
  Next: 5.3. Nothing half-finished.
- 5.3 done: `conversations/{store,core,intake,templates}.ts` and migration `004-conversations`
  (relay columns). Intake marks each `dm_inbox` row handled before routing (at most once).
  Next: 5.4 (forum side; intake tests use fake sides). Half-finished: nothing is wired into
  services yet (5.4–5.6).
- 5.4 done: `conversations/{forum,discord,delivery}.ts` (REST port, posts, webhook relay with one
  webhook re-creation, ✅/❌ from outbox results, buttons, outreach posts, close and failure
  handling); tests in `forum-relay.test.ts` with `relay-fake.ts`. Next: 5.5, then wiring the
  feature (events, buttons, wakes) into services. Half-finished: not wired into the bot yet.
- 5.5 done: `conversations/owner.ts` (one notice at a time, "More from" follow-ups, Link/End, relay
  both ways with ticks, taken off when a team takes the person) and `index.ts`
  (`createConversations`: feature with events and buttons, dm/outbox wakes, 60 s expiry sweep).
  Next: 5.6. Half-finished: `expiry.ts` untested; not wired into services.
- 5.6 done: `expiry.ts` tested; conversations wired into services (`getServices().conversations`,
  feature in `buildFeatures`, outreach and team-inactive hooks, dm/outbox wakes, 60 s sweep).
  `npm run verify` green (823 tests). Lane 5 complete. Nothing half-finished.

Lane 5 choices for the owner to check (designer's calls beyond the spec):
- DM times are read in `DM_TIME_ZONE` (default America/New_York) unless the DM names a zone
  ("8pm cet", "5pm pst"); a weekday narrows a time. Bare numbers count as item numbers only in
  messages of five words or fewer, and not after a rank word or before "stack", "v", "players".
- An AI call that fails or answers badly counts as unclear ("Which one?", twice an hour, then
  owner). A sticker-only DM with no open conversation goes to the owner.
- A flood mute drops the person's DMs silently for the hour; the owner gets one line.
- When a post cannot be made (no forum, no access), the person goes to the owner instead and
  `#team-log` says to run `/setup`. For an outreach, no conversation opens and the outreach is
  given up later as unanswered (not at once).
- The forum post's buttons are removed when the conversation ends. Confirm/Cancel answers are
  public in the post on success, private on refusal. Closing by button posts a note in the post.
- While someone is notified to the owner, their further DMs reach the owner as "More from …".
  If they are matched to a team meanwhile, the notice loses its Link button and the next
  person is told. A notice or a waiting person expires after `CONVERSATION_EXPIRY_SECONDS`.
- The person is never told about a close; their next DM routes afresh. The queued second item
  opens with the usual "Got it, #n" message.
- DM intake marks each `dm_inbox` row handled before routing it: a crash can drop one DM, never
  answer it twice.

For lane 6: Review Focus 1–3 are tested in `ai.test.ts`, `intake.test.ts` and
`forum-relay.test.ts`. Mutual-server membership is the sidecar's (lane 3). The owner relay
lists links for owner-side attachments rather than re-uploading them.

For lane 7 (the model settings and library here were replaced, see "Follow-up: Codex" below):
`OWNER_DISCORD_ID` (without it the fallback only records messages). Optional `ASSISTANT_NAME`
and `ASSISTANT_AVATAR_URL` (a Discord CDN link) for how the assistant shows in posts. The bot
needs the Direct Messages intent (non-privileged) and the Message Content intent (already used
by uwuify) so it can read posts and the owner's DMs; in the forum it needs Send Messages in
Threads, Manage Threads, Add Reactions, Manage Webhooks. `npm install` in app/. Migration 004 runs on start.

## Lane 6: Review
- [x] findings  - [x] fixes
- Lane 6 (mt/review): complete. [multiteam-review.md](multiteam-review.md) has 2 High and 10 Medium
  findings, all fixed with tests, and 13 Low ones left with reasons. `npm run verify` (867 tests) and
  121 sidecar tests pass. Nothing half-finished. Next: lane 7.
- Coordinator items: captcha now pauses all assistant sending until restart; finder extraction has a
  daily cap. Offline DMs and the hourly-limit advertising are left as they are (reasons in the
  review).
- For the owner: the new follow-up cap, blocked teams' open conversations, DM retention and the two
  items left (review, "For the owner to decide").
- For lane 7: new schema version 5 (the sidecar waits for it); new optional settings
  `OUTREACH_UNANSWERED_MESSAGES` (app) and `SCRIM_LLM_DAILY_CALLS` (sidecar); live checks listed at
  the end of the review.

## Follow-up: Codex instead of an API key (`mt/codex`)
- [x] sidecar  - [x] app  - [x] docs
- Owner decision (2026-11-28): no API key and no API SDK. The finder runs `codex exec`; the DM
  classifier keeps a `codex app-server` running (default) or uses `@openai/codex-sdk` 0.171.0
  (`CODEX_BACKEND=sdk`). A pending DM classification holds up only that person.
- Checked against the installed CLI 0.171.0 with a temporary Codex home and a loopback stand-in for
  the model, so no live model call was made. With the owner's own sign-in, model access, answer
  quality and speed are unverified.
- For lane 7: `codex login` (ChatGPT) as the user that runs the supervisor; no new secret.
  `npm install` in app/ and recreate the sidecar venv. Before `DM_AI_ENABLED`, try one real DM
  classification and one finder extraction, and watch the logs for "The DM classifier failed" or an
  MCP server warning.

## Follow-up: conversational DM intake (`mt/converse`)
- [x] sessions  - [x] debounce  - [x] reply cleaning  - [x] confirm and AI turn  - [x] owner link
  - [x] models  - [x] docs
- Owner decision (2026-11-29): the AI writes DM intake replies (spec sections 2 and 10).
- Real calls with the owner's sign-in (9, `gpt-6-luna` medium, app-server): sensible answers, about
  3 s with the app-server start and 1.7 to 2.3 s warm. No live Discord. Finder extraction on
  `gpt-6.1-terra` is unverified.
- For lane 7: new schema version 6 (the sidecar needs 5 or later; older app code refuses it). Try one real DM from start to owner
  link, and one finder extraction.

## Lane 7: Cutover
- [ ] stop  - [ ] secrets  - [ ] cleanup  - [ ] tooling removed  - [ ] docs  - [ ] start  - [ ] switches  - [ ] /setup
