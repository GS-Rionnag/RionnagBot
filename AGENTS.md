# Shared bot agent instructions

This checkout serves explicitly configured Discord guilds through one bot identity. Apply each
server's rules only inside its own guild.

Read `C:\Users\giris\.codex\RTK.md` and prefix shell commands with `rtk`. Read README.md,
docs/architecture.md, docs/operations.md and docs/permissions.md before changing shared behavior.
Use the canonical Node supervisor from this checkout:
`rtk proxy npm.cmd --prefix app run service -- status|start|restart|stop`.
Never launch a second bot connection, worktree bot, legacy Python bot or standalone trollbot.
Never kill Python processes by name.

## Scope and ownership

- The shared registry and command/event routing live in `app/src/lib/server/bot/`.
  Register commands directly to their guild. Check the guild before handling an event or interacting
  with member or message state. Each guild's policy belongs in its own server module.
- `app/src/lib/server/servers/rionnag/`, the website, its game/layout config, and `sidecar/` serve
  RIONNAG eSports. Read `rionnag/servers/rionnag/AGENTS.md` and its linked server docs before changing
  the organization's behavior. Legacy root cogs, services, UI, scrims, storage and forms are RIONNAG only.
- Add future server features under `app/src/lib/server/servers/<key>/` with separate configuration,
  tests and scoped docs. Keep private state under ignored `data/servers/<key>/`.
  Never use RIONNAG role IDs, forms, membership policy, or databases as shared defaults.

Keep credentials, webhook URLs, member answers, logs and databases private. Limit live actions and
private data access to the intended guild. Discord connector actions use the connected user's
account, whose access must be verified. Historical authorization of a role reset or data wipe
applied to that run only. Get explicit owner approval of the exact preview before destructive
server or site changes. Get separate owner approval before enabling the collector's Discord
account session or outbound advert sending.

Run affected regressions and guild isolation tests with temporary data. Commit coherent changes
after checks, maintain CHANGELOG.md and follow the owner's publication approval for the public
remote. Inspect staged paths and diffs and run `scripts/audit_public.py` before publishing. Preserve
unrelated user changes.

## Redesign preparation

For redesign work, read docs/redesign/HANDOFF.md and its linked workflow, technology and setup documents. Select relevant skills for the task at hand; do not load every skill by default. Consult SETUP.md for skill prerequisites and verification status.

Skill selection: use frontend-app-builder and frontend-design for redesign concepts; impeccable and ui-ux-pro-max for design critique and research; web-design-guidelines for UI reviews; playwright-interactive for browser QA when its prerequisites are available; vercel-react-best-practices for React work; shadcn for that library; and svelte-code-writer and svelte-core-bestpractices for Svelte work. Read docs/redesign/SETUP.md for limitations and choose skills appropriate to each task.
