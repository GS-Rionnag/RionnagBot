# Shared architecture

The Windows supervisor runs the website, the API and the Discord bot as separate Node processes,
alongside the optional Python sidecar.

```mermaid
flowchart LR
  Browser --> Web[web: React files and /api forwarding]
  Web --> API[api: sign-in, data, actions]
  API --> DB[(SQLite)]
  Bot[bot: gateway and rounds] --> DB
  API -- wake --> Bot
  Bot <--> Sidecar[sidecar: search, feed, assistant account]
  Sidecar --> DB
  Bot <--> Discord
```

The [website](../frontend/README.md) holds no data and makes no decisions. The API handles OAuth,
sessions and authorized requests; it opens no gateway connection. The bot owns gateway events and
the team, scrim and conversation rounds. API and bot each open their own SQLite connection in WAL
mode. The sidecar serves Rivals search on loopback and reads and writes the scrim feed and advert
queue.

API changes commit to SQLite and wake the bot over authenticated loopback. The bot polls for
changes if a wake is missed. Website role changes and gateway role events acquire the same
per-member lock before updating roles. Each process can restart on its own.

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
