# RIONNAG eSports only

These instructions cover the guild module in `app/src/lib/server/servers/rionnag/`, its site
flows, and `sidecar/`. The retained Python packages and root cogs, UI, scrims, storage
and forms also concern this guild only.

Read the architecture, permissions and operations guides under `docs/servers/rionnag/` before
changing behavior. Keep RIONNAG commands, review rules, roles, scrims and notification
effects in the RIONNAG module. Use `app/config/games.json` for forms and preserve stable question
keys. Add SQLite migrations rather than editing migrations already run in production.

Enforce selected-manager review, the explicit server-owner override, and automatic acceptance for
the owner's own completed application. Preserve guild checks and private review audiences. Live role
or site-data resets require separate approval of the exact preview. The one-time cutover approval
has been used. Use the shared supervisor and temporary data for tests.
