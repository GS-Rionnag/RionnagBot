# RIONNAG eSports sidecar

The sidecar runs in its own Python environment and uses the Node app's SQLite database.
Node creates and migrates the database. The sidecar waits for migration 1, then uses the
same WAL file with foreign keys and a five-second busy timeout.

## Install and test on Windows

Run from the repository root. Python 3.13 works on this PC through uv. Python 3.15
could resolve the dependencies, but installing the Camoufox dependency chain required
a Visual C++ build toolchain.

```powershell
rtk proxy uv venv --python 3.13 sidecar/.venv
rtk proxy uv pip install --python sidecar/.venv/Scripts/python.exe -r sidecar/requirements.txt
rtk proxy sidecar/.venv/Scripts/python.exe -m unittest discover -s sidecar/tests -q
```

The tests use temporary databases, a fake Discord account, and stubbed extraction and
search providers. The search tests use a real loopback socket.

For a manual offline smoke test, install the app dependencies first with
`rtk proxy npm.cmd --prefix app ci`. Then run from the repository root.

```powershell
$smoke = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("rionnag-g2-" + [guid]::NewGuid()))
$smokeDb = Join-Path $smoke.FullName "esports.sqlite3"
$smokeSettings = Join-Path $smoke.FullName "offline.env"
"DISCORD_USER_SESSION_ENABLED=false", "ADVERT_SEND_ENABLED=false" | Set-Content -LiteralPath $smokeSettings
rtk proxy node --input-type=module -e 'import {openDatabase} from "./app/src/lib/server/db/index.ts"; openDatabase(process.argv[1]).close()' $smokeDb
rtk proxy sidecar/.venv/Scripts/python.exe -m sidecar --database $smokeDb --settings $smokeSettings --port 18101
```

In a second terminal, `rtk proxy curl.exe -fsS http://127.0.0.1:18101/healthz` should
return `{"ok":true}`. Stop the foreground process with Ctrl+C.

## Supervisor and private settings

The Node supervisor manages the sidecar when `SIDECAR_ENABLED=true` in the selected app
config. It passes the resolved SQLite path, `SIDECAR_PORT` (8101 by default), and the two
internal guild IDs. The launcher reads `sidecar/sidecar.env` if present. Set these options
before starting the new supervisor, and use stop/start after changing which children it
runs or which shared database, ports or guilds they use.

Use [sidecar.env.example](sidecar.env.example) to configure the private file when the owner
approves a live account connection. Keep `ADVERT_SEND_ENABLED=false` until the owner separately
approves outbound delivery.
The user session has its own switch, `DISCORD_USER_SESSION_ENABLED`. The account token
stays in the sidecar config and is excluded from the extraction subprocess environment.

Collection reads only configured external channels. It replays the last 24 hours and
any older retained posts with active offers. On reconnect it catches up from the stored
cursor and checks the retained posts for edits and deletes. The parser runs independently
of the Codex fallback, which takes batches of up to 12 unresolved posts and uses
gpt-5.5 at medium effort by default. Missing rank, date or zone evidence rules out an
offer. `SCRIM_LLM_ENABLED=false` disables provider calls.

## Interfaces for G3 and G4

- **G3.** From the Node server, send a JSON `POST /search` to
  `http://127.0.0.1:<SIDECAR_PORT>` with `{"username":"Example"}`. Success is
  `{"players":[{"uid":"1234567","name":"Example"}]}` with up to ten results.
  An empty list is a valid result. HTTP 503 means the search is busy or the provider is
  unavailable. The Node route is responsible for site authentication and should debounce
  search requests. The sidecar accepts no browser Origin header.
- **G4.** Confirm the session, insert six `session_players`, and insert its
  `advert_queue` row in one transaction. Store `lineup` as a JSON object mapping
  Discord ID strings to `vanguard`, `duelist` or `strategist`. Use the owner ID in
  `confirmed_by` and `requested_by`. The advert text is `LFS at <t:UNIX:F>` or
  `LFS Grandmaster - Celestial at <t:UNIX:F>` with canonical ranks in ascending order.
  A null destination resolves to the single configured `SCRIM_ADVERT_CHANNEL_ID`.
  The sender records the resolved destination and claim time before its one POST.
  During cancellation, change the session status and cancel rows still in `queued`.
  Preserve the claim timestamp, destination and content of `sending` and `uncertain` rows
  for history reconciliation. Already published adverts have no automatic delete path.
