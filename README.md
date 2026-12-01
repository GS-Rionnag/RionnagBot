# RionnagBot

[RIONNAG eSports](https://esports.rionnag.net) helps Marvel Rivals teams find the times when
six players, two of every main role, can scrim. The React website, its API and the shared Discord
bot run as separate Node processes on the Windows host. The bot connects once and loads features
for each configured guild. A supervised Python sidecar handles Rivals account search and the
scrim feed.

| Server | Features | Documentation |
| --- | --- | --- |
| RIONNAG eSports | Community access, optional site sign-up, Discord review, scrims and notifications | [RIONNAG architecture](docs/servers/rionnag/architecture.md) |

Read [shared architecture](docs/architecture.md), [service operations](docs/operations.md),
[access boundaries](docs/permissions.md), and [agent instructions](AGENTS.md).

## Run and verify

From the repository root, use Node 24 and the installed per-user supervisor.

```powershell
rtk proxy npm.cmd --prefix app ci
rtk proxy npm.cmd --prefix app run verify
rtk proxy npm.cmd --prefix frontend ci
rtk proxy npm.cmd --prefix frontend test
rtk proxy npm.cmd --prefix frontend run build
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
| `frontend/` | The React website ([guide](frontend/README.md)) |
| `app/src/api/`, `app/config/` | The website's API, game forms and server layout |
| `app/supervisor/` | Windows startup, service controls and crash recovery |
| `sidecar/` | Username search and separately authorized collector |
| `data/servers/<key>/` | Ignored private state for each guild |
| `rionnag/`, `scrim_collector/` | Legacy Python reference |
