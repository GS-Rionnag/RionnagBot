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
- [ ] 3.1  - [ ] 3.2  - [ ] 3.3  - [ ] 3.4

## Lane 4: Scrims, link and advert board
- [ ] 4.1  - [ ] 4.2  - [ ] 4.3  - [ ] 4.4  - [ ] 4.5

## Lane 5: Conversations
- [ ] 5.1  - [ ] 5.2  - [ ] 5.3  - [ ] 5.4  - [ ] 5.5  - [ ] 5.6

## Lane 6: Review
- [ ] findings  - [ ] fixes

## Lane 7: Cutover
- [ ] stop  - [ ] secrets  - [ ] cleanup  - [ ] tooling removed  - [ ] docs  - [ ] start  - [ ] switches  - [ ] /setup
