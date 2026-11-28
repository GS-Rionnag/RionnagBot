# Shared architecture

One Node process hosts SvelteKit and a single discord.js gateway client. The website and
RIONNAG Discord module use the same SQLite connection. The Windows supervisor manages the
app and a separate Python sidecar. The sidecar serves Rivals search on loopback and reads and
writes the RIONNAG scrim feed and advert queue through SQLite WAL.

| Guild | Module under `app/src/lib/server/servers/` | Private state |
| --- | --- | --- |
| RIONNAG eSports | `rionnag/` | `data/servers/rionnag/esports.sqlite3` |
| The Third Eye | `third_eye/` | `data/servers/third_eye/uwu-locks.sqlite3` |

The [guild registry](../app/src/lib/server/bot/registry.ts) binds guild IDs, modules and data
directories. The client combines each module's required intents. The
[router](../app/src/lib/server/bot/router.ts) selects the guild before dispatching commands,
components, or gateway events. Each module checks permissions for its own actions.
Commands register per guild. Unconfigured guilds receive no feature commands or event handling.

[Configuration](../app/src/lib/server/config.ts) keeps private values in ignored files.
The supervisor and app guard startup, and a shared OS lock prevents the Node and legacy
launchers from opening simultaneous gateways. The app verifies the token's application ID
before opening its gateway.

## Adding a guild

1. Add a module and guild profile with its own intents, commands and event handlers.
2. Register it through the shared composition and route all actions by guild.
3. Use the profile's private data directory and document its authorization rules.
4. Verify guild isolation with temporary data before restarting the installed supervisor.

See [RIONNAG architecture](servers/rionnag/architecture.md) and [The Third Eye](servers/third_eye/README.md).
