# Constellation: the new website

Date: 2026-12-01. Built on branch `rework-constellation`. The owner asked for a full, creative,
well-animated React redesign with a separate frontend, backend and Discord bot, and said the only
thing to keep from the old design is the electric purple (#8000FF). The owner did not ask to approve
a design first; this records the calls made so they can be corrected.

## Intent

RIONNAG's one trick is finding the times when a team can field six players, two per **main** role,
then getting them into a scrim and finding an opponent. The website makes that visible at a glance
and easy to act on.

"Rionnag" is Scottish Gaelic for *star*. Every player is a star; a full lineup is a constellation.

## Rules

- **No decorative stars.** Every point of light is a real player, seat or time.
- The picture is the metaphor; the words stay literal ("Needs 1 Strategist", "Confirmed").
- Every state has a shape or text as well as a color.
- Motion shows what changed. Reduced motion renders the final state.
- Product rules, permissions, Discord messaging and the database schema do not change. Joining
  stays explicit. Managers confirm. Nothing is auto-voted or auto-saved.

## Architecture

Three processes plus the sidecar, run by the existing supervisor:

| Process | Code | Port |
| --- | --- | --- |
| web | `frontend/` (React 19, React Router 8, Motion 14, Vite) | `PORT` (8100, the tunnel's) |
| api | `app/src/main.ts`, `app/src/api/` (plain Node JSON API, no SvelteKit) | `API_PORT` (8103) |
| bot | `app/src/bot-main.ts` | wake port 8102 |

The API and the bot share SQLite and the domain code in `app/src/lib/`. The API and bot run from
source, so nothing under `app/` is built; that removes the failure where a rebuild changed files a
running site was loading. The frontend's types come from the API's own code (type-only imports), so
a backend change that breaks a screen fails the frontend build.

## Signature pieces

1. **Constellation.** Six seats laid out like a team on the field: Vanguards in front, Duelists on
   the flanks, Strategists at the back. Lit seats are players who joined, ringed seats could play,
   dashed seats are open. Lines draw between joined neighbours and close in gold at six.
2. **Night map.** The next 14 days across, hours down. Marks grow with how many of the six seats
   could be filled; a gold ring is a possible full team, a gold star a confirmed scrim, a band the
   viewer's own hours. Tapping a time that cannot field a team yet shows who is missing.
3. **Hour painter.** Paint a weekly grid by dragging, tapping or with arrow keys. Gold cells mark
   hours where adding the viewer would complete a lineup; a live count says how many lineups the
   current hours would complete.

## Added help

- "You'd complete these": windows where only the viewer's role is missing, with "Add hours" that
  pre-fills the editor draft.
- Which role most often keeps the team one player short.
- Copy a time for Discord using `<t:unix:F>` timestamps.
- Countdown to the next confirmed scrim.
- Role-vacancy and start-hour filters on the server; the where-it-stands pipeline (lineup,
  opponent, confirmed) on every time.

## Look

Electric purple `#8000FF` is the identity: the side rail and bottom tab bar are solid purple in
both appearances, and every time's stage is an always-dark purple "sky". Display type is Bricolage
Grotesque (variable width), body is Figtree; both are self-hosted. Roles: Vanguard cyan (shield),
Duelist pink (spark), Strategist mint (cross); gold marks "complete" and "needs you". Light is a
pale lavender, dark a deep violet. Appearance (Auto, Light, Dark) lives under Settings and Account.

## Sign-in

An invite link explains three steps and offers a button; it never jumps to Discord by itself. The
button opens a small Discord window that reports back and closes itself; a blocked window falls back
to signing in in the same tab.

## Not in scope

The production cutover and any live restart (see `docs/operations.md`), notification changes,
schema changes and new Discord behaviour.
