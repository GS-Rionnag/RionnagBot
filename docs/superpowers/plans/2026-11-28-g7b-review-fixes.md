# G7b Review Fixes Implementation Plan

> **For agentic workers:** Use superpowers:executing-plans to implement these tasks in order. Verify and commit each task locally.

**Goal:** Close the four High findings from G7 before the owner begins cutover.

**Architecture:** Both gateway entry points claim a fixed OS endpoint. The confirmed rebuild reset holds the same site-database lease as the app, compares the approved wipe under SQLite's write lock, and then sends the reviewed role removals. The owner dashboard reflects the advert claim, while the RIONNAG runtime reconciles review posts and audits private channels.

**Tech stack:** Node 24, TypeScript, discord.js, SvelteKit, SQLite, Python, Vitest and unittest.

**Spec:** [Approved rework design](../specs/2026-11-28-rework-design.md) and [steps 38a–38d](2026-11-28-rework-orchestration.md#g7b-review-fixes-added-2026-11-28). The owner's G8 decisions in the progress log supersede the original reset and rollback rules.

## Constraints

- Run offline from `rework` with fakes and temporary test data. Keep the running services and private files untouched.
- Keep Discord feature effects scoped to their guild. Leave external advert removal to the owner.
- Ship local commits. G8 owns the live verification and public push.

## 38a · One gateway connection

Files: `rionnag/instance.py`, `rionnag/app.py`, `app/src/lib/server/instance.ts`, `app/src/lib/server/services.ts`, `app/src/lib/server/bot/bot.ts`, `app/tests/instance.test.ts`, `app/tests/services.test.ts`, `app/tests/isolation.test.ts`.

- [x] Add a cross-process fake that holds the Python endpoint and asserts `await acquireLock(GATEWAY_LOCK)` returns `null`, then test the reverse order. Assert a mismatched REST application ID leaves `client.login` untouched.
- [x] Implement a fixed named pipe on Windows and abstract socket on Linux. Retain the old supervisor status check during the transition. Verify the token via `rest.get(Routes.oauth2CurrentApplication())` before constructing gateway handlers or calling `login`.
- [x] Run `rtk proxy npm.cmd test -- tests/instance.test.ts tests/services.test.ts tests/isolation.test.ts` in `app/`. Commit with the existing orchestration edit.

## 38b · Approved roles and complete member-data wipe

Files: `app/src/lib/server/instance.ts`, `app/src/lib/server/services.ts`, `app/src/lib/server/servers/rionnag/rebuild/{reset,site-reset,commands}.ts`, `app/tools/rebuild.ts`, `app/tests/rebuild-{reset,cli}.test.ts`, `app/README.md`.

- [x] In fake reset tests, replace a row with another at the same count, edit an application revision, and hold the app lease while confirming. Assert a stale confirmation never deletes a row or writes to fake Discord.
- [x] Have the app and confirmed reset claim `siteLockName(databasePath)`. Have `planSiteReset` return ordered row fingerprints and counts for all member-related tables, plus application ID/revision pairs, vote keys, and booking IDs. In `applySiteReset(db, expected)`, re-read the manifest inside `.immediate()` before deleting member data. Keep scoped Discord cleanup receipts and collector feed tables. Use one `reset-roles` confirmation covering the owner-inclusive role and data scopes.
- [x] Verify the reset keeps the owner's Rionnag role, bots and managed roles, and removes site data for everyone. Run `rtk proxy npm.cmd test -- tests/rebuild-reset.test.ts tests/rebuild-cli.test.ts tests/services.test.ts` in `app/` and commit.

## 38c · Advert delivery claim and manual cleanup

Files: `app/src/lib/server/db/migrations.ts` and a new migration, `sidecar/adverts.py`, `sidecar/tests/test_adverts.py`, `app/src/lib/server/servers/rionnag/scrims/booking.ts`, `app/src/routes/owner/scrims/+page{.server.ts,.svelte}`, `app/tests/{scrims,scrim-pages}.test.ts`.

- [x] Test cancellation before the claim, between claim and response, and after delivery. Assert a form opened while queued returns a conflict if the sidecar wins the claim, and a cancelled sent advert remains visible to the owner after the session ends.
- [x] In the sidecar claim transaction, persist the external guild and channel IDs. At cancellation, require acknowledgement for claimed or delivered jobs in the same SQLite transaction that cancels the session. Use the stored IDs for an owner-only Discord link, with channel and message IDs as fallback for older rows.
- [x] Run `rtk proxy npm.cmd test -- tests/scrims.test.ts tests/scrim-pages.test.ts` from `app/` and `rtk proxy sidecar/.venv/Scripts/python.exe -m unittest discover -s sidecar/tests -p test_adverts.py -q` from the root. Commit.

## 38d · Review audience reconciliation and periodic channel audits

Files: `app/src/lib/server/servers/rionnag/{channel-privacy,discord,runtime}.ts`, `app/src/lib/server/servers/rionnag/review/{button,store,sync}.ts`, `app/tests/{discord-port,review,runtime}.test.ts`, `app/tests/discord-fake.ts`.

- [x] Test that synced pending and decided review posts are queued for deletion when permissions drift or configuration removes the channel. Verify cleanup still runs when the owner lookup fails, and audit warns on public staff or archive descendants.
- [x] Check tracked post channels before skipping unchanged posts. Clear unsafe references through the existing cleanup trigger, and skip new posts without a verified owner. Use the layout's Staff and Archive IDs for read-only runtime checks of those categories and their channels.
- [x] Run `rtk proxy npm.cmd test -- tests/discord-port.test.ts tests/review.test.ts tests/runtime.test.ts tests/isolation.test.ts` in `app/` and commit.

## Verification and handoff

- [x] Run `rtk proxy npm.cmd run verify` in `app/`, `rtk proxy sidecar/.venv/Scripts/python.exe -m unittest discover -s sidecar/tests -q`, and `rtk proxy ruff check .` from the root.
- [x] Update `CHANGELOG.md` and the progress log with test steps, owner decisions, G8 prerequisites and the deferred Medium findings. Inspect the committed paths and diff. Stop before G8.
