# RionnagBot

The [RIONNAG eSports website](https://esports.rionnag.net) and a shared Discord bot run in one Node
process on the Windows host. The bot connects once and loads independent features for each
configured guild. A supervised Python sidecar handles Rivals account search and the scrim feed.

| Server | Features | Documentation |
| --- | --- | --- |
| RIONNAG eSports | Community access, optional site sign-up, Discord review, scrims and notifications | [RIONNAG architecture](docs/servers/rionnag/architecture.md) |
| The Third Eye | Persistent `/uwuify member` webhook lock | [The Third Eye](docs/servers/third_eye/README.md) |

Read [shared architecture](docs/architecture.md), [service operations](docs/operations.md),
[access boundaries](docs/permissions.md), and [agent instructions](AGENTS.md).

## Run and verify

From the repository root, use Node 24 and the installed per-user supervisor.

```powershell
rtk proxy npm.cmd --prefix app ci
rtk proxy npm.cmd --prefix app run verify
rtk proxy npm.cmd --prefix app run service -- status
rtk proxy sidecar/.venv/Scripts/python.exe -m unittest discover -s sidecar/tests -q
```

[App setup](app/README.md) covers Discord OAuth and application settings. See the
[sidecar setup](sidecar/README.md) for its separate Python environment and permissions.
The supervisor starts at Windows sign-in and restarts crashed children. Keep the host awake and
online.

| Path | Scope |
| --- | --- |
| `app/src/lib/server/bot/` | Shared gateway, guild registry, routing and command sync |
| `app/src/lib/server/servers/<key>/` | Guild-specific Discord features |
| `app/src/routes/`, `app/config/` | RIONNAG website, game forms and server layout |
| `app/supervisor/` | Windows startup, service controls and crash recovery |
| `sidecar/` | Username search and separately authorized collector |
| `data/servers/<key>/` | Ignored private state for each guild |
| `rionnag/`, `scrim_collector/` | Legacy Python reference |
