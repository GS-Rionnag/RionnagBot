# Constellation: the React frontend's design

Date: 2026-12-01. Owner direction: "continue working on the full rework, and be as creative as
possible", on top of the earlier asks (React, separate frontend / API / bot, visually appealing,
really easy to use, really well animated). The owner did not ask to approve a design first; this
records the calls made so they can be corrected.

## Intent

RIONNAG's one trick is finding the times when a team can field six players, two per **main** role,
then getting them into a scrim. The React app should make that visible at a glance and make it
effortless to act on.

"Rionnag" is Scottish Gaelic for *star*. Every player is a star; a full lineup is a constellation.

## Rules

- **No decorative stars.** Every point of light on screen is a real player, seat or time.
- The picture is the metaphor; the words stay literal ("Needs 1 Strategist", "Confirmed").
- Every state has a shape or text as well as a color.
- Motion shows what changed. Reduced motion renders the final state.
- Product rules, permissions, Discord messaging and the database schema do not change.
  Joining stays explicit. Managers confirm. Nothing is auto-voted or auto-saved.

## Signature pieces

1. **Constellation.** Six seats laid out like a team on the field: Vanguards front, Duelists on
   the flanks, Strategists at the back. Filled seats are lit role glyphs with names; empty seats
   are dashed outlines. Lines draw between filled neighbours and the figure closes when all six
   are in. A player keeps their star while the viewer moves between times.
2. **Night map.** The next 14 days as columns, hours as rows. A cell's mark grows with how many of
   the six seats the team could fill from saved hours; full-team times are ringed, confirmed ones
   solid, the viewer's own hours banded. It selects the time shown beside it.
3. **Hour painter.** Drag, tap or use arrow keys to paint a weekly grid. Gold cells mark hours
   where adding the viewer would complete a full lineup.

## Added help

- "One Strategist short" windows, with "add these hours" that pre-fills the editor draft.
- Which role most often keeps the team from a full lineup.
- Copy a time for Discord, using `<t:unix:F>` timestamps.
- Countdown to the next confirmed scrim, on Home and the board.

## Look

| Token | Night (dark) | Star chart (light) |
| --- | --- | --- |
| Ground | `#121033` indigo | `#E9ECF8` periwinkle paper |
| Panel | `#1C1948` | `#F8F9FF` |
| Ink | `#EEEEFF` | `#17143D` |
| Selection | `#8000FF` (owner's electric purple) | `#8000FF` |
| Vanguard | `#5BD0F5` diamond | `#0A6A93` |
| Duelist | `#FF7A9C` four-point spike | `#B01E4D` |
| Strategist | `#62E3A6` cross | `#0B6B45` |
| Complete / needs you | `#FFD36B` | `#8A5B00` |

Bricolage Grotesque (display, variable) and Source Sans 3 (reading). Both self-hosted, OFL.

## How

- React Router (data mode) for client navigation, loaders and pending states.
- Motion for React, with one `MotionConfig reducedMotion="user"`.
- New read-only `GET /api/v1/teams/:guild/sky`: counts of teammates by main role per start, never
  names or IDs. Same eligibility and hour math as the board. Team members only.
- The board gains role-vacancy and start-hour filters on the server, closing the gap left by the
  earlier client-only vacancy control.
- The SvelteKit pages stay until a rehearsed cutover.

## Not in scope

Production cutover, live restarts, notification changes, schema changes, new Discord behaviour.

## Order

1. Sky endpoint and filters (tests first).
2. Frontend foundations: tokens, fonts, router, shell.
3. Constellation, board and night map.
4. Hour painter and profile flow.
5. Landing, Home, settings, account, owner.
6. Static server headers and caching; browser checks in both themes at phone and desktop widths.
