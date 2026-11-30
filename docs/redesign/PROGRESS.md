# Match Sheet implementation

## Status

Implemented on `rework` using the agreed SvelteKit architecture. The starting commit was `50a0140`. The redesign uses the existing SQLite schema, session and account-pick contracts, profile transaction, scrim actions and Discord service boundaries.

## Completed

- Match Sheet shell, public and invite screens, personal Home, named navigation and persistent System, Light and Dark appearance.
- Guided profile setup and section editing, including suggested ranges with no days selected, a live wall-clock week, time zones, overnight and overlapping ranges, optional roles and game questions, and a lazily loaded individual-hour editor.
- Atomic profile save and validation of the return team against the member's active memberships for the same game. Saving returns an invited player to their team's board and creates no vote.
- Day-first scrim picker with one selected start, explicit join and leave, named lineups, waitlists, schedule-matched teammates and a combined filter. Teammate choices are opaque, scoped to the team and posted to the authorized route. Manager-only actions and booking history retain their guards.
- Team settings ordered around the invite, rank range and roster. Added copy fallback and named confirmations for replacing an invite, removing a member and leaving a team.
- A loopback fixture for the built handler with isolated SQLite data, fixed clock, synthetic sign-in, fake team membership, stub account search and gateway disabled. Test sign-in originates outside the deployed routes. The fixture exercises the actual invite and team-join logic after it establishes a synthetic session.

## Verification

- `rtk proxy npm.cmd --prefix app run verify` passed lint, type checking, 1,051 tests and the production build. The regressions include restricted return context, weekly slot round-trips, combined player filters, team isolation, overlapping bookings, and ordinary-member versus Manager roster access.
- Chromium exercised account search and explicit result selection, browser Back and Forward, role and weekend selection, precision round-tripping, save and team return, exact 8:30 PM join and leave, and an overnight edit. It also applied and cleared an available-teammate and open-role filter, opened the available-player disclosure, and reached Manager settings and the owner page. Tested search pending, failed and empty responses, no-hour validation, a failed save with draft retention, double activation and retry. Also checked blocked appearance storage, missing web fonts, forced colors and reduced motion.
- Checked the profile and scrim layouts at 320, 390, 768, 1024 and 1440 CSS px. Inspected desktop light and mobile dark captures against the concept, and corrected date navigation reflow and stale time-picker controls after a filter change.
- Rebuilt the baseline in a scratch copy and completed the same synthetic profile, join and leave journey. Captures are local in `app/.runtime/` with the prefix `match-sheet-`. The prior research captures remain in [visuals](visuals/).
- The in-app browser loaded the fixture but could not produce screenshot frames. Local Playwright Chromium supplied the walkthroughs, screenshots and performance measurements.

## Performance and assets

Three cold profile loads per build in local Chromium at 390 × 844 CSS px with 4× CPU throttle, 150 ms latency, 1.6 Mbps download and 0.75 Mbps upload. Network cache disabled. The metrics are synthetic and exclude OAuth and provider latency.

| Measure | Baseline | Match Sheet |
| --- | ---: | ---: |
| Encoded first-load JS | 47,483 B | 51,583 B |
| Median LCP | 748 ms | 680 ms |
| CLS | 0.0206 | 0.00074 |
| Fonts | 0 B | 51,316 B |

The six day-shortcut activations in each of three candidate runs produced a p75 of 40 ms in Chromium Event Timing. Automated setup completed end to end. Its timing does not establish the moderated 90-second target.

Added no JS runtime dependencies. The only new font assets are Latin [Barlow Condensed 700 v13](https://fonts.gstatic.com/s/barlowcondensed/v13/HTxwL3I-JCGChYJ8VI-L6OO_au7B46r2z3bWuQ.woff2) (22,444 B) and [Source Sans 3 variable weights 400–700 v20](https://fonts.gstatic.com/s/sourcesans3/v20/nwpStKy2OAdR1K-IwhWudF-R3w8aZQ.woff2) (28,872 B) from Google Fonts. Both SIL Open Font License notices are in `app/static/fonts/`.

## Remaining verification

Moderated first-time-player trials, a human screen-reader run, physical phone testing and production Discord OAuth and sidecar verification require participants or live access. No production deployment was performed. The local browser checks covered the real site routes, while sign-in and Discord operations were controlled by the fixture.

## Exact next action

For a local retest, run `rtk proxy npm.cmd --prefix app run verify` from the repository root, then run `rtk proxy node tests/browser-fixture.ts 5205` from `app/` and open `http://127.0.0.1:5205/__fixture?as=player`. For release acceptance, start with the first-time-player protocol in [Implementation](IMPLEMENTATION.md#moderated-usability-test).
