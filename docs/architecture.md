# Shared architecture

The Windows supervisor runs the web API and the Discord bot as separate Node processes,
alongside the optional Python sidecar. Each opens its own connection to SQLite in WAL mode.
The web API handles OAuth, sessions and authorized website requests. The bot owns gateway
events and the team, scrim, and conversation background rounds. The sidecar serves Rivals
search on loopback and reads and writes the scrim feed and advert queue.

Web actions commit to SQLite and wake the bot over authenticated loopback. The bot polls for
changes if a wake is missed. Website role changes and gateway role events acquire the same
per-member lock before updating roles. The API can restart independently from the bot.

| Guild | Module under `app/src/lib/server/servers/` | Private state |
| --- | --- | --- |
| RIONNAG eSports | `rionnag/` | `data/servers/rionnag/esports.sqlite3` |

The [guild registry](../app/src/lib/server/bot/registry.ts) binds guild IDs, modules and data
directories. The client combines each module's required intents. The
[router](../app/src/lib/server/bot/router.ts) selects the guild before dispatching commands,
components, or gateway events. Each module checks permissions for its own actions.
Commands register per guild. Unconfigured guilds receive no feature commands or event handling.

[Configuration](../app/src/lib/server/config.ts) keeps private values in ignored files.
The supervisor and bot guard gateway startup with an OS lock shared with the legacy launcher.
The bot verifies the token's application ID before logging in. The site reset requires the
API and bot database locks, and operators must stop all supervisor children first.

## Adding a guild

1. Add a module and guild profile with its own intents, commands and event handlers.
2. Register it through the shared composition and route all actions by guild.
3. Use the profile's private data directory and document its authorization rules.
4. Verify guild isolation with temporary data before restarting the installed supervisor.

See [RIONNAG architecture](servers/rionnag/architecture.md).
