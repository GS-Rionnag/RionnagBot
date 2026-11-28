# RIONNAG rework: orchestration plan

Design: [docs/superpowers/specs/2026-11-28-rework-design.md](../specs/2026-11-28-rework-design.md)
Progress log (every group updates it): [docs/superpowers/plans/rework-progress.md](rework-progress.md)

The work is split into numbered steps, grouped into 8 groups. **Each group runs in its own new chat**
with the model below, then stops so the owner can test and ask for changes. The next group starts
in a fresh chat and picks up from the design doc, this plan and the progress log.

## Model choice

Constraints: no Fable; both subscriptions are $20 tiers (Claude Pro, ChatGPT Plus), so usage limits
are the real budget.

- **Claude Sonnet 5.5 is the Claude workhorse.** It is close to Opus 5.5 on coding benchmarks
  (CursorBench 55.5% vs 57.8%, ahead on Terminal-Bench) at roughly half the cost per token, so it
  stretches a Pro quota much further.
- **Claude Opus 5.5 is used once**, for the group whose mistakes are hardest to undo (the live
  server rebuild and role removal tooling).
- **Codex GPT-6.2 Sol is the Codex workhorse.** OpenAI reports it within half a point of GPT-6.2 Astra
  on FrontierCode 2.0 at about one fifth of the cost, so it fits a Plus quota.
- **Groups alternate providers** where possible, so one plan's limit window can recover while the
  other works.
- **Effort stays at high**, not xhigh or max, because effort spends quota; the design doc already
  carries the hard thinking.

| Group | Steps | Chat model | Why |
| --- | --- | --- | --- |
| G1 Foundations | 1-6 | Claude Sonnet 5.5, high | Scaffold and conventions from a detailed design |
| G2 Python sidecar | 7-12 | Codex GPT-6.2 Sol, high | Python rewrite of existing code; spreads load to Codex |
| G3 Website: accounts and profile | 13-18 | Claude Sonnet 5.5, high | UI and forms; Sonnet is strong at frontend work |
| G4 Scrims (merged) and dashboards | 19-24 | Codex GPT-6.2 Sol, high | Algorithmic, well-specified, test-heavy |
| G5 Discord bot features | 25-30 | Claude Sonnet 5.5, high | discord.js work against a clear contract |
| G6 Server rebuild tooling | 31-35 | Claude Opus 5.5, high | Destructive operations on the live server; worth the best model once |
| G7 Independent review | 36-38 | Codex GPT-6.2 Sol, high | A different provider reviews what Claude mostly wrote |
| G7b Review fixes | 38a-38d | Codex GPT-6.2 Sol, high | Added after G7: fix its four High findings before launch |
| G8 Switch-over | 39-45 | Codex GPT-6.2 Sol, high | Moved from Claude Sonnet 5.5 (owner, 2026-11-28): Claude quota too low |

If a group hits a usage limit mid-way, it records where it stopped in the progress log; the owner
can resume it later in the same chat or start a new one with the same prompt.

## Steps

### G1 Foundations
1. Create the Node/TypeScript workspace in a new top-level `app/` directory (SvelteKit, discord.js,
   better-sqlite3, a test runner, lint). Add ignore rules so no data, logs or secrets can be committed.
2. Config loading from a private ignored env file (bot token, OAuth client secret, ports); never print
   values. Separate test-bot config.
3. SQLite layer: WAL mode, migrations, the initial schema (members, profiles, applications,
   availability, scrim votes/sessions, notifications, collector feed and advert queue tables, or the
   sibling-file split if chosen). Database at `data/servers/rionnag/esports.sqlite3`.
4. Bot core: one discord.js client, guild registry for both guilds, guild-registered commands only,
   guild checks on every listener and component handler, isolation tests ported from tests/.
5. Web core: SvelteKit server in the same process, Discord OAuth2 login (identify), sessions, CSRF,
   guild-membership check, a placeholder dashboard.
6. Supervisor: adapt or rewrite the per-user supervisor to run the Node app and (later) the sidecar,
   keeping status/restart/stop/start, 15 s crash restart, and never killing by process name. It must
   not touch the live old bot during development.

### G2 Python sidecar
7. New `sidecar/` directory with its own venv requirements (discord.py-self, rivals-api, minimal deps).
8. Collector: source channels, live messages, edits/deletes, history catch-up after downtime,
   single-instance lock.
9. Deterministic offer parser (Discord timestamps, rank names/abbreviations/divisions, explicit-zone
   times with ET = America/New_York DST rules) with tests drawn from the current extraction rules.
10. LLM fallback for messages the parser can't resolve, batched, strict schema and validation, same
    rules as the current prompt.
11. Advert sender: reads the owner-approved queue, validates membership/profiles, never auto-retries an
    uncertain send, reconciles from account history.
12. Localhost-only (127.0.0.1) username search endpoint using rivals-api `search_players`; no stats.

### G3 Website: accounts and profile
13. Site layout and visual style: clean, simple, readable for non-technical members; mobile-friendly.
14. Profile form from config (stable question keys): Rivals account search-and-pick via the sidecar,
    time zone (any IANA zone), best and second-best role.
15. Weekly availability grid in the member's zone (multiple blocks, overnight blocks owned by their
    start day), with DST edge-case tests.
16. Application submit, edit while pending, status on the dashboard; account-UID uniqueness.
17. Member dashboard shell: profile, status, sections ready for scrims.
18. Leaving the server deletes the member's site data.

### G4 Scrims (merged hosting and finder) and dashboards
19. Candidate times (30-minute grid, 2-hour sessions, 14 days) and "I'm in" joining; default view
    filtered to times that fit the member's availability (more filters later, structure ready).
20. Ready rule: exactly 2 Vanguard / 2 Duelist / 2 Strategist; main role required, optional second
    role may fill a gap; prefer fewest second-role placements; tests.
21. Opponent matching: attach collected adverts to the times they cover (full-interval coverage,
    one-hour default end); recompute on change, not per page load.
22. The single Scrims page (see the design's sketch in section 7).
23. Owner dashboard: ready times with their opponent adverts (manual answer via link), post our own
    advert through the sidecar queue, confirmed scrims, cancel with confirmation, advert status.
24. Withdrawals after confirmation, roster updates, owner alert when the 2/2/2 team breaks.

### G5 Discord bot features
25. Review channel per game: application embed with Accept/Reject, edits in place, manager and owner
    rules (no self-review, owner reviews anyone, owner auto-accepted).
26. Accept grants Tryout; `/promote` (Tryout -> Team -> Manager, managers keep the team role).
27. Notifications: one DM per member per scrim, edited as state changes, deleted after the session;
    decision DMs; all link to the site; mentions disabled in name lists.
28. "Opponent found" DMs: when an advert appears for a time a player fits and the team isn't full,
    DM that player (not those already in); joining happens on the site.
29. Join handling: community access on join, no gate.
30. The Third Eye: port `/uwuify` with its full contract and data path; port the StarrFox uwuify 1.3.1
    transform and test it against the Python library's outputs; carry existing locks over.

### G6 Server rebuild tooling
31. Read-only inventory command/script: every channel with category, last activity and message count;
    every role with member count. Output to a private ignored file.
32. Layout proposal generator: new categories, names, order, topics and permissions for each channel;
    old channels mapped to their new place; non-fitting channels to a hidden staff-only Archive.
    No channel deletions.
33. Rebuild executor with dry run: prints every planned change; idempotent; writes ID mappings only.
34. Role tooling: reuse/rename kept role IDs, create new roles, and the role-removal pass (everyone
    except the owner and this bot; skip managed roles and other bots), with dry run.
35. Test on the live RIONNAG server (owner decision): full dry run for owner review; the real run happens in G8.

### G7 Independent review
36. Code review of the whole branch for correctness, guild isolation, and secret/private-data leaks.
37. Check the design doc's goals and anti-goals against what was built; list gaps.
38. Fix small findings; record larger ones in the progress log for the owner.

### G7b Review fixes (added 2026-11-28)
38a. One gateway across cutover and rollback: a shared OS lock in both the old and new launch paths,
     bot identity verified before login (G7 finding 1).
38b. Site reset approval binds exact rows (application IDs/revisions, vote keys, session IDs) and is
     re-checked inside the same SQLite write transaction; block reviews, role grants and bookings
     during the reset (G7 finding 2).
38c. Advert claim is the explicit point of no return; the cancellation prompt shows it; a posted advert
     for a cancelled session is surfaced to the owner to remove by hand (G7 finding 3).
38d. Review-post audience reconciliation and periodic staff/archive permission checks (G7 finding 4).

### G8 Switch-over (owner present)
39. Owner final test on the test server.
40. Stop the old bot and collector with `rionnag.service stop` (never by process name).
41. Start the new supervisor; confirm command sync for both guilds and the gateway connection.
42. Run the inventory on the live server; owner approves the layout.
43. Rebuild dry run, then real run; then the role-removal dry run and real run.
44. Add esports.rionnag.net to cloudflared (with owner approval) and check the site from outside.
    This PC's cloudflared login cert can manage DNS (checked 2026-11-28 with a read-only
    `tunnel list`). Steps: `cloudflared tunnel route dns uploader esports.rionnag.net` (tunnel
    55852193..., the one already serving rionnag.net); add an ingress rule
    `hostname: esports.rionnag.net` -> `http://127.0.0.1:8100` above the 404 catch-all in
    ~/.cloudflared/config.yml; then restart the running cloudflared. Find out first what starts it
    (it runs from T3's bundled cloudflared, not a Windows service); the restart briefly interrupts
    rionnag.net, files., school. and mc., so do it with the owner's OK. Never print the cert or
    tunnel credentials.
45. Update README/docs for the new system; record the rollback path.

## Handoff prompt for each group's new chat

Paste this into the new chat, replacing N:

```
You are doing group GN of the RIONNAG rework. Before anything else, read, in order:
1. AGENTS.md (hard rules; they always win)
2. docs/superpowers/specs/2026-11-28-rework-design.md (the approved design)
3. docs/superpowers/plans/2026-11-28-rework-orchestration.md (this plan; your group's steps)
4. docs/superpowers/plans/rework-progress.md (what earlier groups did, decisions, open items)

Then:
- Check out the `rework` branch (create it from main in G1 only). Confirm the previous group's
  steps are marked done in the progress log; if not, tell the owner and stop.
- Use superpowers:writing-plans for only your group's steps, then build them with tests.
- Ask the owner only about decisions that are theirs; mark your own calls in the progress log.
- Never touch data/ (except new paths the design names), .env, logs, or the live bot and collector.
  Do not restart the canonical service before G8. Use the test bot and test server only.
- Commit coherent changes on the `rework` branch. Do not push unless the owner says so.
- When your steps are done: update rework-progress.md (done steps, how to test them, decisions,
  open items, anything the next group must know), tell the owner how to test, and stop.
  Do not start the next group.
```
