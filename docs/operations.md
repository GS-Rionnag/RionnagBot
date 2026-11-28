# Shared Windows service operations

Use the canonical checkout with Node 24 and the [app settings](../app/README.md#setup).
The per-user `RionnagEsports.vbs` entry starts the Node supervisor hidden at Windows sign-in.
It owns the app and the optional [Python sidecar](../sidecar/README.md), reports each child
separately, and retries crashed children after fifteen seconds.

```powershell
rtk proxy npm.cmd --prefix app run service -- status
rtk proxy npm.cmd --prefix app run service -- restart
rtk proxy npm.cmd --prefix app run service -- stop
rtk proxy npm.cmd --prefix app run service -- start
```

`install` writes the sign-in entry and starts the supervisor. Stop and start after changing
which children run, the database path, loopback ports, or guilds. Build with
`rtk proxy npm.cmd --prefix app run build` before restarting after source changes.
The service controls apply to owned process trees. Keep the Windows host awake and online.

## Readiness

Check supervisor status, then inspect the private service log for a fresh gateway connection and
guild command sync. Expect `/site` and `/promote` in RIONNAG, and `/uwuify` in The Third Eye.
Use command sync mode `upsert` for normal operation. The cutover used `replace` once to retire
old registrations, including global commands. Keep raw logs in `app/.runtime/logs/`.

Check the site via `http://127.0.0.1:8100` and the sidecar via
`http://127.0.0.1:8101/healthz`. In production, sign in via `https://esports.rionnag.net`.
The Discord OAuth2 redirect must match `PUBLIC_ORIGIN` exactly with `/auth/callback` appended.

## Public site and recovery

The `uploader` tunnel routes `esports.rionnag.net` to `http://127.0.0.1:8100`.
The NSSM-managed `CloudflaredTunnel` Windows service uses the ingress file selected by its
`--config` argument. Verify that path before changing it. Restarting this shared service needs
owner approval and may require a Windows administrator prompt. Verify the esports site and other
routes after the restart.

Recover the Node app through its supervisor. Use Git and database/schema compatibility to
evaluate a prior Node build before deploying one. The legacy Python startup entry was disabled
during cutover, and the owner retired that runtime. The old RIONNAG databases are retained
outside the live system.

See [RIONNAG operations](servers/rionnag/operations.md) for the site, collector and rebuild.
See [The Third Eye](servers/third_eye/README.md) for its one-time lock migration.

## Publication

Inspect the staged diff and run the public-source audit with the sidecar Python environment.

```powershell
rtk proxy sidecar/.venv/Scripts/python.exe scripts/audit_public.py
```

Review any server metadata included in the change with the owner before public release.
