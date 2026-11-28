# G1 Foundations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A new `app/` Node workspace with private config, SQLite schema, an isolated two-guild bot core, a Discord-login web core and a supervisor (orchestration steps 1-6).

**Architecture:** One Node process runs a SvelteKit (adapter-node) site and a discord.js client; SvelteKit's server `init` hook builds the shared services. Server code in `app/src/lib/server/` also runs under plain Node (type stripping) for the launcher and supervisor, so it imports with `.ts` extensions and uses erasable syntax only.

**Tech Stack:** Node 24, TypeScript 6, SvelteKit 3 + Svelte 5 + Vite 8, discord.js 14, better-sqlite3, Vitest 5, ESLint 10.

**Spec:** [rework design](../specs/2026-11-28-rework-design.md), [orchestration](2026-11-28-rework-orchestration.md)

## Global Constraints

- Branch `rework`; commit each task; do not push.
- Do not modify `rionnag/`, `scrim_collector/`, `data/`, `.env` or `logs/`. New runtime paths: `data/servers/rionnag/esports.sqlite3`, `app/.runtime/` (ignored).
- Owner decision 2026-11-28: the new bot may use the current bot identity on the current server (old service is not working). Never two connections: refuse to connect while the old supervisor or another new instance is live.
- `BOT_ENABLED` defaults to `false`. Do not restart or install the canonical Python service. Do not run the new supervisor's `install`.
- Never print secret values. Config errors name keys only.
- Guilds: RIONNAG `1554260744327929987`, The Third Eye `1549838808680374293`. Guild-registered commands only; every command, component and event dispatch checks its guild.
- Command sync default is `upsert` (adds/updates our commands, deletes nothing).
- Web binds `127.0.0.1` only. Default port 8100, sidecar port 8101.
- OAuth scope `identify` only. Access tokens are never stored.
- Supervisor: status/start/stop/restart, 15 s crash restart, kills only its own live child trees, never by name.

## Review Focus

1. Old Python supervisor alive while the new app/supervisor starts: no gateway connection, clear "blocked" status (Tasks 4, 6).
2. OAuth callback with cancelled consent, missing/mismatched state or failed code exchange: friendly message, no session, no member row (Task 5).
3. Discord API failing during the membership check: nothing deleted; login says "try again"; a recently verified member stays signed in (Task 5).
4. Env file missing, blank or malformed values: start fails naming the key, never echoing a value (Task 2).
5. A child that cannot spawn or crashes repeatedly: supervisor stays up and retries every 15 s (Task 6).

---

### Task 1: Workspace scaffold

**Files:**
- Create: `app/{package.json,.npmrc,tsconfig.json,vite.config.ts,eslint.config.js,README.md}`, `app/src/{app.html,app.d.ts}`, `app/src/routes/+page.svelte`
- Modify: `.gitignore`, `.github/workflows/tests.yml`

**Interfaces:**
- Produces: npm scripts `dev`, `build`, `start`, `service`, `test`, `lint`, `check`, `verify`; import alias `#lib/*`.

- [ ] **Step 1:** Write the manifest and configs (follow the official SvelteKit 3 minimal template; adapter `@sveltejs/adapter-node`; CSP `default-src 'self'`, `frame-ancestors 'none'`, images also from `https://cdn.discordapp.com`; Vitest includes `tests/**/*.test.ts` in the node environment). `npm install` in `app/`.
- [ ] **Step 2:** Add ignore rules to the root `.gitignore`: `node_modules/`, `app/.svelte-kit/`, `app/.runtime/`, `*.env` (examples end in `.example`, so they stay tracked).
- [ ] **Step 3:** Verify: `git check-ignore app/esports.env app/.runtime/x app/node_modules/x app/build/x data/servers/rionnag/esports.sqlite3` lists all five; `git check-ignore app/esports.env.example` lists nothing.
- [ ] **Step 4:** Add a Node 24 CI job running `npm ci && npm run verify` in `app/`.
- [ ] **Step 5:** `npm run lint`, `npm run check`, `npm run build` pass. Commit.

### Task 2: Config

**Files:**
- Create: `app/src/lib/server/config.ts`, `app/esports.env.example`
- Modify: `scripts/audit_public.py` (also scan `app/*.env` secrets)
- Test: `app/tests/config.test.ts`

**Interfaces:**
- Produces:
  - `class Secret { constructor(value: string); reveal(): string }` — `String()`, `JSON.stringify` and `util.inspect` show `[redacted]`.
  - `interface Config { rootDir; dataDir; databasePath; botEnabled: boolean; discordToken: Secret; clientId: string; clientSecret: Secret; publicOrigin: string; host: '127.0.0.1'; port: number; sidecarPort: number; commandSync: 'upsert'|'replace'|'off'; guilds: { rionnag: string; thirdEye: string } }`
  - `loadConfig(options: { envFile: string; rootDir: string }): Config`
  - `class ConfigError extends Error`
  - `resolvePaths(appDir: string, envArg?: string): { rootDir: string; envFile: string }` — `--env` argument, else `app/esports.env`; root is the parent of `app/`.
- Env keys: `BOT_ENABLED` (false), `DISCORD_TOKEN` or `BOT_TOKEN_FILE` (only `DISCORD_TOKEN` is read from it; path relative to the env file), `DISCORD_CLIENT_ID`, `DISCORD_CLIENT_SECRET`, `PUBLIC_ORIGIN`, `PORT` (8100), `SIDECAR_PORT` (8101), `COMMAND_SYNC` (upsert), `RIONNAG_GUILD_ID`, `THIRD_EYE_GUILD_ID`, `DATA_DIR` (`<root>/data`).

- [ ] **Step 1: Failing tests** (temp dirs, fake values):
  - defaults: minimal file gives `botEnabled false`, `port 8100`, `commandSync 'upsert'`, both real guild IDs, `databasePath` ending `data/servers/rionnag/esports.sqlite3`.
  - `BOT_TOKEN_FILE` reads `DISCORD_TOKEN` only; other keys in that file do not appear in the result.
  - missing file, each missing required key, bad `PORT`, bad `BOT_ENABLED`, bad guild ID, equal guild IDs, `PUBLIC_ORIGIN` with a path, non-localhost `http:` origin: `ConfigError` whose message contains the key and none of the secret values.
  - `Secret` never serializes its value.
- [ ] **Step 2:** Run `npm test -- config` — fails (module missing).
- [ ] **Step 3:** Implement with `util.parseEnv`; no `process.env` injection.
- [ ] **Step 4:** Tests pass. Write the example file with comments. Commit.

### Task 3: SQLite layer and initial schema

**Files:**
- Create: `app/src/lib/server/db/{index.ts,migrations.ts,001-initial.ts}`
- Test: `app/tests/db.test.ts`

**Interfaces:**
- Produces:
  - `type Db = import('better-sqlite3').Database`
  - `openDatabase(path: string): Db` — creates parent dirs, WAL, `foreign_keys=ON`, `busy_timeout=5000`, `synchronous=NORMAL`, migrates.
  - `migrate(db: Db, migrations?: readonly string[]): number` — `PRAGMA user_version`; each migration in one transaction; refuses a database newer than the code.
  - Tables (single file, Node owns migrations): `members, web_sessions, profiles, applications, availability, host_votes, scrim_sessions, session_players, notifications, feed_messages, feed_offers, feed_history, advert_queue`. Discord IDs are TEXT; times are Unix seconds; days 0 = Monday; availability minutes may pass 1440 for overnight blocks.

- [ ] **Step 1: Failing tests:** WAL and foreign keys on; all tables exist; reopening keeps data and version; a failing migration leaves version and schema unchanged; newer `user_version` throws; deleting a member cascades to sessions, profile, availability, application, votes, session players and notifications; one UID cannot be on two `pending`/`accepted` applications but a `rejected` one frees it; availability CHECKs reject zero-length and >24 h blocks; deleting a feed message removes its offers; one `confirmed` session per game and start; one advert per session.
- [ ] **Step 2:** Run — fails. **Step 3:** Implement. **Step 4:** Pass. Commit.

### Task 4: Bot core

**Files:**
- Create: `app/src/lib/server/{log.ts,instance.ts}`, `app/src/lib/server/bot/{types.ts,registry.ts,router.ts,commands.ts,bot.ts}`, `app/src/lib/server/servers/{index.ts,rionnag/index.ts,third_eye/index.ts}`
- Test: `app/tests/{isolation.test.ts,instance.test.ts}`

**Interfaces:**
- Produces:
  - `createLogger(scope): { info, warn, error(message, cause?) }` — errors print name/code/status/message only.
  - `type ServerKey = 'rionnag'|'third_eye'`; `ServerProfile { key; guildId; dataDir }`; `buildRegistry(config): ServerProfile[]`.
  - `ServerModule { key; intents: GatewayIntentBits[]; commands: GuildCommand[]; components: ComponentHandler[]; events: GuildEvents }`; `GuildCommand { definition; execute(interaction) }`; `ComponentHandler { name; execute(interaction, args) }`; `GuildEvents` for `guildMemberAdd | guildMemberRemove | messageCreate`.
  - `loadServers(profiles, modules): LoadedServer[]` — rejects duplicate keys/guilds, missing or mismatched modules, duplicate command/component names.
  - `componentId(server, name, ...args): string` (`server:name:arg…`, max 100 chars).
  - `routeInteraction(servers, interaction, log): Promise<'handled'|'ignored'>`; `bindGuildEvents(client, servers, log)`.
  - `CommandApi { upsert(guildId, body); replaceGuild(guildId, bodies); replaceGlobal(bodies) }`; `restCommandApi(rest, applicationId)`; `syncCommands(api, servers, mode, log, onlyGuildId?)`.
  - `startBot({ config, servers, log, client? }): Promise<{ client; stop() }>`.
  - `acquireLock(name): Promise<{ release() } | null>` (named pipe / abstract socket); `legacyServiceActive(dataDir, nowMs?): boolean` (read-only: `service/status.json`, state `running|retrying`, heartbeat under 15 s old).
  - Rionnag module: one command, `/site`, ephemeral reply with the public origin. Third Eye module: empty (G5).

- [ ] **Step 1: Failing tests** (ported from `tests/test_server_profiles.py`): sync touches only each configured guild and never globals in `upsert`; `replace` clears globals; `off` calls nothing; a 403 on one guild does not stop the other; unconfigured guild join syncs nothing; commands run only in their own guild; DM, unknown guild and global-command interactions are ignored; a `rionnag:` component in the Third Eye guild is ignored; member/message events reach only their guild's module; a throwing handler is caught and answered privately; duplicate registry rejected. Lock: second acquire returns null, succeeds after release. Legacy guard: fresh `running` true; stale, `stopped`, missing, corrupt false.
- [ ] **Step 2:** Run — fails. **Step 3:** Implement. **Step 4:** Pass. Commit.

### Task 5: Web core

**Files:**
- Create: `app/src/lib/server/web/{oauth.ts,sessions.ts,members.ts,membership.ts,login.ts,security.ts}`, `app/src/lib/server/services.ts`, `app/src/hooks.server.ts`, `app/src/main.ts`, `app/src/routes/{+layout.svelte,+layout.server.ts,+page.server.ts,+page.svelte,+error.svelte}`, `app/src/routes/auth/{login,callback,logout}/+server.ts`, `app/src/routes/dashboard/{+page.server.ts,+page.svelte}`
- Test: `app/tests/{web.test.ts,security.test.ts}`

**Interfaces:**
- Produces:
  - `authorizeUrl(config, state)`, `exchangeCode(config, code, fetchFn): Promise<string>`, `fetchIdentity(token, fetchFn): Promise<Identity {id, username, displayName, avatar}>`.
  - `createSession(db, discordId, nowS): string`, `readSession(db, token, nowS): {discordId} | null` (30 days, renewed when under 15 remain; only SHA-256 of the token stored), `deleteSession(db, token)`.
  - `upsertMember(db, identity, nowS)`, `getMember(db, id)`.
  - `createMembershipChecker({ fetchMember(id): Promise<boolean>, ttlMs = 60000, now? }): (id, fresh?) => Promise<'member'|'not_member'|'unknown'>` — on error returns the last known answer unless `fresh`.
  - `completeLogin(input {code, state, expectedState, error}, deps): Promise<{ok: true, sessionToken} | {ok: false, reason: 'denied'|'state'|'not_member'|'unavailable'}>`.
  - `currentUser(token, deps)`, `isSameOriginRequest(method, originHeader, publicOrigin)`.
  - `getServices(): { config, db, membership }`, `startServices({ dev }): Promise<void>` — lock, legacy guard, bot only when enabled and not dev, shutdown on IPC `{type:'shutdown'}`, IPC disconnect and `sveltekit:shutdown`.

- [ ] **Step 1: Failing tests:** authorize URL has scope `identify`, state, `redirect_uri = origin + /auth/callback`; token exchange posts form data and never puts the secret in an error; each `completeLogin` failure creates no session and no member; success stores member and hashed session; expired and renewed sessions; membership cache, stale-on-error, fresh-on-error `unknown`; `currentUser` deletes the session only on `not_member`; unsafe methods need the exact origin.
- [ ] **Step 2:** Run — fails. **Step 3:** Implement. **Step 4:** Pass; `npm run build`; smoke test `node src/main.ts --env <temp fake env, DATA_DIR in temp>` and request `/`, `/dashboard` (303), `/auth/login` (302 to discord.com), cross-origin POST `/auth/logout` (403). Commit.

### Task 6: Supervisor

**Files:**
- Create: `app/supervisor/{supervisor.ts,control.ts,children.ts,cli.ts}`
- Test: `app/tests/{supervisor.test.ts,supervisor-process.test.ts}`

**Interfaces:**
- Consumes: `acquireLock`, `legacyServiceActive`, `resolvePaths`, `loadConfig`.
- Produces:
  - `ChildSpec { name; command; args; cwd; ipc }`; `new Supervisor({ specs, spawn, stopChild, blocked, now, restartDelayMs = 15000 })` with `tick()`, `restart()`, `stop()`, `status()`.
  - `serveControl(name, handler)`, `sendControl(name, action, timeoutMs)`.
  - CLI `node supervisor/cli.ts status|start|stop|restart|run|install [--env file]`; logs in `app/.runtime/logs/service.log`.

- [ ] **Step 1: Failing tests:** starts every child; crashed child restarts only after 15 s without touching others; spawn error retries; restart replaces all children at once; stop stops all and starts nothing more; blocked: spawns nothing, stops running children, status `blocked`; startup VBS text quotes paths with spaces; Windows tree kill targets only the given live PID. Process test with a dummy child script: control round-trip status → restart (new PID) → stop (child gone).
- [ ] **Step 2:** Run — fails. **Step 3:** Implement. **Step 4:** Pass. Commit.

### Task 7: Records

**Files:** Modify `CHANGELOG.md`, `app/README.md`, `docs/superpowers/plans/rework-progress.md`.

- [ ] **Step 1:** `npm run verify` and `npm audit` — record real output.
- [ ] **Step 2:** Write changelog entry, owner test steps, decisions and notes for G2+.
- [ ] **Step 3:** Inspect the staged diff for private data. Commit. Stop; do not start G2.
