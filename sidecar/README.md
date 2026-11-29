# Rionnag eSports sidecar

The sidecar is the assistant account's hands. It runs in its own Python environment, uses the
Node app's SQLite database (the app creates and migrates it) and talks to the app over loopback.
The app decides what happens; the sidecar only does what needs the user session.

## Install and test on Windows

Run from the repository root. Python 3.13 works on this PC through uv. Python 3.15 could resolve
the dependencies, but installing the Camoufox dependency chain required a Visual C++ build
toolchain. The tests read the app's schema, so no app install is needed for them.

```powershell
rtk proxy uv venv --python 3.13 sidecar/.venv
rtk proxy uv pip install --python sidecar/.venv/Scripts/python.exe -r sidecar/requirements.txt
rtk proxy sidecar/.venv/Scripts/python.exe -m unittest discover -s sidecar/tests -q
```

The tests use temporary databases, a fake Discord account or a fake HTTP session under the real
Discord library, and stubbed extraction and search providers. Nothing reaches the network; the
search and link tests use real loopback sockets.

For a manual offline smoke test, install the app dependencies first with
`rtk proxy npm.cmd --prefix app ci`. Then run from the repository root.

```powershell
$smoke = New-Item -ItemType Directory -Path (Join-Path $env:TEMP ("rionnag-sidecar-" + [guid]::NewGuid()))
$smokeDb = Join-Path $smoke.FullName "esports.sqlite3"
$smokeSettings = Join-Path $smoke.FullName "offline.env"
"DISCORD_USER_SESSION_ENABLED=false" | Set-Content -LiteralPath $smokeSettings
rtk proxy node --input-type=module -e 'import {openDatabase} from "./app/src/lib/server/db/index.ts"; openDatabase(process.argv[1]).close()' $smokeDb
rtk proxy sidecar/.venv/Scripts/python.exe -m sidecar --database $smokeDb --settings $smokeSettings --port 18101
```

In a second terminal, `rtk proxy curl.exe -fsS http://127.0.0.1:18101/healthz` should return
`{"ok":true}`. Stop the foreground process with Ctrl+C.

## Supervisor and private settings

The Node supervisor manages the sidecar when `SIDECAR_ENABLED=true` in the app config. It passes
the database path and `--port` (`SIDECAR_PORT`, 8101 by default), and puts `LINK_SECRET`,
`NODE_LINK_PORT` (8102 by default; set it in the app's env file to change it) and `SIDECAR_PORT`
in the environment of both the app and the sidecar. The secret is new whenever the supervisor
starts the children afresh.

The launcher reads `sidecar/sidecar.env` if present. [sidecar.env.example](sidecar.env.example)
lists every setting. Both switches start off and each needs the owner's separate approval:

- `DISCORD_USER_SESSION_ENABLED` signs in to the assistant account.
- `ASSISTANT_SEND_ENABLED` lets it send. While false, queued actions stay queued, and all of
  them go out when it is turned on.

The account token stays in the sidecar config.

## Link with the app

Both directions are `POST /wake` on `127.0.0.1` with `Authorization: Bearer <LINK_SECRET>` and a
JSON body `{"topic":...}`, answered 204 (401 for a wrong or missing secret). A wake only means
"look at the database now"; both sides also sweep every 30 seconds.

- App to sidecar: topic `outbox`, after inserting `sidecar_outbox` rows.
- Sidecar to app: topic `outbox` after a row becomes `done` or `failed`, `dm` after a new
  `dm_inbox` row, and `advert` after counting a message under the advert.

## DM intake

With the account session on, a direct message from another person (not a bot, group or system
message) is written to `dm_inbox` when its sender is in `dm_allow` with `until` in the future, or
is a member of `DM_SOURCE_GUILD_ID`, judged by the mutual servers on their profile. That answer is
remembered for `DM_MUTUAL_CACHE_SECONDS`. Everyone else is ignored. A profile that cannot be read
is asked for three times over about 35 seconds, then the message is dropped.

- `created_at` is when Discord received the message. `author_name` is the display name.
- `attachments` is a JSON list of `{url, filename, size, content_type}`.
- `content` and `attachments` can both be empty (a sticker or a forwarded message).
- Messages sent while the sidecar is disconnected are not fetched later. Edits and deletes are
  not recorded.

## Advert activity

Each message in `ADVERT_CHANNEL_ID` from anyone but the assistant adds one to
`advert_post.others_since_post`, if that row exists for the same channel. The app creates the row
and resets the count.

## Outbox

Rows of `sidecar_outbox` run one at a time in `id` order. A row that is waiting for a retry or a
history check holds back the rows behind it. IDs in payloads and results are strings. `nonce` is
1 to 25 characters and unique per row.

| kind | payload | result |
| --- | --- | --- |
| `dm_send` | `user_id`, `content`, `nonce`, optional `attachments: [{url, filename}]` | `{channel_id, message_id}` |
| `react` | `channel_id`, `message_id`, `emoji` | `{}` |
| `advert_post` | `channel_id`, `content`, `nonce` | `{message_id}` |
| `advert_edit` | `channel_id`, `message_id`, `content` | `{}` |
| `advert_delete` | `channel_id`, `message_id` | `{}` |

- Advert actions must name `ADVERT_CHANNEL_ID`.
- Messages never mention anyone. Replying to a message request accepts it first.
- Attachments must be on `cdn.discordapp.com` or `media.discordapp.net`. Up to ten files of up to
  10 MiB each are uploaded; the rest are added to the text as links.
- A message create is attempted once. If its outcome is unknown, or the sidecar stopped while the
  row was `sending`, the row becomes `uncertain`. The channel's history then decides: `done` if it
  holds the row's nonce (or, as Discord does not keep nonces, an identical own message from around
  the claim), else `failed` with `not_delivered`. It is never sent again.
- Reactions, edits and deletes are repeated until they succeed or the retries run out.

`error` on a failed row:

| error | meaning |
| --- | --- |
| `dm_closed` | the person does not accept the DM (Discord 403) |
| `forbidden`, `not_found`, `http_<status>` | Discord refused the action |
| `captcha_required` | Discord asked the account for a captcha; sending is now paused |
| `not_delivered` | history showed the message never arrived |
| `unconfirmed` | history could not be read, so it may or may not have arrived |
| `unavailable` | retries ran out before anything was sent (about 9 minutes) |
| `attachment_failed` | an attachment could not be fetched |
| `channel_not_allowed` | an advert action named another channel |
| `invalid_payload` | the payload was malformed |

Deleting a message that is already gone counts as `done`.

A captcha, on a send, a message request or a sender check, pauses the whole queue until the sidecar
restarts: nothing more is sent, reacted, edited or looked up. One row fails with `captcha_required`
so the app can tell the owner (after a captcha on a sender check, that is the oldest waiting row);
the rest stay queued, where the app expires old messages after an hour. Solve the captcha in the
account, then restart through the supervisor.

## Scrim collection

Collection reads only the channels in `SCRIM_SOURCE_CHANNEL_IDS` and skips the assistant's own
posts. It replays the last 24 hours and any older retained posts with active offers. On reconnect
it catches up from the stored cursor and checks the retained posts for edits and deletes.

The parser runs independently of the Codex fallback, which sends batches of up to 12 unresolved
posts, with links, mentions, IDs and token-like text redacted, to `codex exec`, asking for strict
structured output. Each offer returned must match rank and time evidence in its post. A run that
gives no answer (it fails, or takes over two minutes) is retried after a minute; a post revision
whose answers are unusable is given up after three. At most `SCRIM_LLM_DAILY_CALLS` calls (200 by
default), answered or not, are made in any 24 hours, counted in the database; unread posts wait for
room. `SCRIM_LLM_ENABLED=false`, or a Codex program that cannot be found at start, means only the
parser runs.

The calls use the owner's ChatGPT subscription through the Codex CLI (built against 0.171.0); there
is no API key. Run `codex login` once as the Windows user that runs the supervisor.

| setting | default | meaning |
| --- | --- | --- |
| `CODEX_EXECUTABLE` | `codex` | the program on `PATH`, or its path; an npm shim is run through node |
| `CODEX_MODEL` | `gpt-6.2-sol` | the model |
| `CODEX_EFFORT` | `medium` | reasoning effort: `minimal`, `low`, `medium`, `high`, `xhigh`, `max` |

Each run is ephemeral, in an empty temporary folder, with a read-only sandbox and without the
owner's Codex config, shell, web search, apps, plugins, hooks or sub-agents. Its environment holds
only what finding programs and the sign-in needs, never the account token or the link secret.

## Rivals search

From the Node server, send a JSON `POST /search` to `http://127.0.0.1:<SIDECAR_PORT>` with
`{"username":"Example"}`. Success is `{"players":[{"uid":"1234567","name":"Example"}]}` with up
to ten results. An empty list is a valid result. HTTP 503 means the search is busy or the
provider is unavailable. The Node route is responsible for site authentication and should
debounce search requests. The sidecar accepts no browser Origin header.
