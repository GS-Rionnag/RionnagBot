# Shared Windows service operations

Use the canonical checkout with Node 24 and the [app settings](../app/README.md#setup).
The per-user `RionnagEsports.vbs` entry starts the Node supervisor hidden at Windows sign-in.
It runs each part as its own process, reports each separately, and retries a crashed one after
fifteen seconds.

| Process | What it runs | Listens on (127.0.0.1) |
| --- | --- | --- |
| `web` | The built React app, forwarding `/api` and `/auth` to the API (`frontend/start.ts`) | `PORT`, 8100 |
| `api` | Sign-in, data and actions (`app/src/main.ts`) | `API_PORT`, 8103 |
| `bot` | The one Discord gateway connection and its rounds, when `BOT_ENABLED=true` (`app/src/bot-main.ts`) | `NODE_LINK_PORT`, 8102, for wakes |
| `sidecar` | Account search, collector and assistant account, when `SIDECAR_ENABLED=true` | `SIDECAR_PORT`, 8101 |

The API and the bot share the SQLite database. A change made on the website commits there and
wakes the bot over loopback; the bot also polls, so a missed wake is only a delay.

```powershell
rtk proxy npm.cmd --prefix app run service -- status
rtk proxy npm.cmd --prefix app run service -- restart
rtk proxy npm.cmd --prefix app run service -- stop
rtk proxy npm.cmd --prefix app run service -- start
```

`install` writes the sign-in entry and starts the supervisor. `restart` restarts the processes
the running supervisor already knows about. After the supervisor's own code changes, or after
changing which processes run, the database path, ports or guilds, use `stop` then `start`.

The API, bot and sidecar run from source: a source change takes effect when they restart.
Build the website first with `rtk proxy npm.cmd --prefix frontend run build`. An open browser
tab reloads itself if a new build removed a file it needs.

## Moving from the single SvelteKit app

The earlier site served pages and API together from `app/build`. Switching is one restart, with
the tunnel and `esports.env` unchanged:

1. Install and build: `rtk proxy npm.cmd --prefix app ci`, then
   `rtk proxy npm.cmd --prefix frontend ci` and `rtk proxy npm.cmd --prefix frontend run build`.
2. `service -- stop`, then `service -- start`. A `restart` is not enough: the old supervisor
   would not start the website process.
3. Check `service -- status` shows `web`, `api` and `bot` running, open
   `http://127.0.0.1:8100/` and `http://127.0.0.1:8100/api/health`, and sign in on the public
   site.

To go back, stop the service, check out the earlier commit, run its `npm run build` in `app/`,
and start. Do not build into a folder a running process is serving from.

## Readiness

Check supervisor status, then inspect the private service log for a fresh gateway connection and
command sync. Use command sync mode `upsert` for normal operation. The cutover used `replace` once to retire
old registrations, including global commands. Keep raw logs in `app/.runtime/logs/`.

Check the site via `http://127.0.0.1:8100`, the API via `http://127.0.0.1:8100/api/health` and
the sidecar via `http://127.0.0.1:8101/healthz`. In production, sign in via
`https://esports.rionnag.net`. The Discord OAuth2 redirect must match `PUBLIC_ORIGIN` exactly
with `/auth/callback` appended.

## Public site and recovery

The `uploader` tunnel routes `esports.rionnag.net` to `http://127.0.0.1:8100`.
The NSSM-managed `CloudflaredTunnel` Windows service uses the ingress file selected by its
`--config` argument. Verify that path before changing it. Restarting this shared service needs
owner approval and may require a Windows administrator prompt. Verify the esports site and other
routes after the restart.

Recover the Node processes through their supervisor. Use Git and database/schema compatibility to
evaluate a prior version before deploying one. The legacy Python startup entry was disabled
during cutover, and the owner retired that runtime. The old RIONNAG databases are retained
outside the live system.

See [RIONNAG operations](servers/rionnag/operations.md) for the site, collector and rebuild.

## Publication

Inspect the staged diff and run the public-source audit with the sidecar Python environment.

```powershell
rtk proxy sidecar/.venv/Scripts/python.exe scripts/audit_public.py
```

Review any server metadata included in the change with the owner before public release.
