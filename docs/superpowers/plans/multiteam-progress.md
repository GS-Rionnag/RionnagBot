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

## Lane 0: Python and docs cleanup
- [x] 0.1  - [x] 0.2
- Lane 0 (mt/cleanup): complete. 0.1 and 0.2 done (retired Python bot, scrim_collector, root tests, pyproject/requirements, Third Eye docs and Python scripts removed; tests.yml now app + sidecar only); sidecar 35 tests and `npm run verify` (518 tests) green at aa2ec01. Next: lane 1 owns app/src. Nothing half-finished.
- Lane 1 note: `app/src/lib/server/instance.ts:11` comment still says "Must match rionnag/instance.py" (stale; not edited, app/src is lane 1's). `app/tests/isolation.test.ts:131` uses a JS variable named `rionnag`, lane 1 rewrites that file.

## Lane 1: Foundation
- [ ] 1.1  - [ ] 1.2  - [ ] 1.3  - [ ] 1.4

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
