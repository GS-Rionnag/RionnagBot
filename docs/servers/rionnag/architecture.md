# RIONNAG eSports architecture

RIONNAG's [website](https://esports.rionnag.net) API and Discord module share a SQLite database.
[Shared architecture](../../architecture.md) covers guild routing and the Windows processes.
RIONNAG member and scrim workflows are scoped to this guild.

## Membership and applications

Community chat and Scrim voice are available on join through Discord's `@everyone` permissions.
Sign-up is optional. The site signs members in with Discord and checks guild membership using
the bot. The profile uses the form in [games.json](../../../app/config/games.json). Members pick
a verified Rivals account from search results, choose one main role and an optional second role,
and set weekly availability in their own time zone. An overnight block belongs to its start day.
A Rivals UID can back only one pending or accepted application for a game.

The bot posts one review in the game's staff channel and edits it when a pending application
changes. That game's managers and the owner can decide. Acceptance grants Tryout if the
member has no ladder role. The owner's own application is accepted automatically. The
member dashboard shows the current decision. Leaving the guild deletes the member's site data
and queues any tracked Discord review posts and DMs for cleanup.

## Scrims

The Scrims page combines hosting and opponent discovery in two-hour sessions starting on a
half-hour grid over the next fourteen days. Accepted members join available times. A ready
lineup has two Vanguards, two Duelists and two Strategists, using as few second-role assignments
as possible. The board shows opponent adverts that cover the session. A start-only advert
attaches to the next grid start, or to its exact start when already aligned.

The owner dashboard handles confirmation, cancellations and advert status. Contact an
existing opponent by following their source link. The anonymous advert queue is available for
ready sessions without a matching opponent. The sidecar verifies the selected roster before
claiming a send and checks history after an uncertain response. A claimed advert may still
publish after cancellation. The dashboard gives the owner its link for manual removal.

Discord sends decision DMs and one tracked scrim DM per member and time once they are
eligible. Routine changes edit the DM. Confirmation, cancellation, a ready team and a confirmed
team falling short use a new DM to notify the recipient. The bot expires tracked scrim DMs after
the session. Players join or withdraw on the site.

## State and code

`data/servers/rionnag/esports.sqlite3` holds logins, profiles, applications, availability, votes,
bookings, notifications, adverts and feed state. Node owns schema migrations. The
[sidecar](../../../sidecar/README.md) uses the same SQLite WAL file for the feed and advert queue.
Its Discord session uses the approved external source list and can be disabled independently of
Rivals search. Outbound advert sending has its own switch.

| Path under `app/` | Purpose |
| --- | --- |
| `src/routes/`, `src/lib/server/web/` | Website routes, authentication and membership |
| `src/lib/server/profiles/`, `config/games.json` | Profiles and form definitions |
| `src/lib/server/servers/rionnag/` | Review, roles, scrims, notifications and privacy checks |
| `src/lib/server/servers/rionnag/rebuild/`, `config/rionnag-layout.json` | Rebuild inventory, plan and reset |
| `src/lib/server/db/` | SQLite migration and lifecycle |

The retained Python code is the reference for parked rank and win-rate stats, match tracking
and results, and voice-room lineups. See the
[parked feature inventory](../../superpowers/specs/2026-11-28-rework-design.md#11-parked-features-keep-context-for-later)
for source locations and behavior. The detailed Python-era guides are in these same paths at
commit `3b161cb`. The legacy RIONNAG databases stay separate.
