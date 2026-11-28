# Multi-team build: progress

Plan: [2026-11-28-multiteam.md](2026-11-28-multiteam.md). Design:
[2026-11-28-multiteam-design.md](../specs/2026-11-28-multiteam-design.md).

Each lane ticks its tasks here after committing them, with one line: done, next, anything
half-finished. The coordinator records lane launches, merges and owner decisions.

## Coordinator log

- 2026-11-28: design approved; plan written. Owner allowed bringing down the live service (via the
  supervisor only). Assistant token and OpenAI key are collected in lane 7.

## Lane 0: Python and docs cleanup
- [ ] 0.1  - [ ] 0.2

## Lane 1: Foundation
- [x] 1.1  - [x] 1.2  - [x] 1.3  - [ ] 1.4

- 1.1 done: baseline schema in `app/src/lib/server/db/001-baseline.ts` (plus `scrim_advert_seen(guild_id, ...)`,
  which the moved DM code needs); database is `data/esports.sqlite3`. Next: 1.2. Half-finished: code that
  still uses removed tables fails its tests until 1.4.
- 1.2 done: feature modules (bot/features.ts), global commands, config drops guilds/reviewChannels and
  adds optional ownerDiscordId. Next: 1.3. Half-finished: old server modules and routes are unwired and
  broken until 1.3 and 1.4.
- 1.3 done: /uwuify is features/uwuify with per-server locks in `uwu_locks`. Next: 1.4. Half-finished: the
  old servers/ modules, scrim code, routes and their tests are still to be removed or moved.

## Lane 2: Teams and site
- [ ] 2.1  - [ ] 2.2  - [ ] 2.3  - [ ] 2.4  - [ ] 2.5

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
