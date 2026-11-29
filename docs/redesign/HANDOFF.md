# RIONNAG website redesign handoff

**Build Match Sheet in the existing SvelteKit application.** A new player follows a team invite, chooses their Marvel Rivals account and role, marks their usual hours, saves once and lands on that team's practice times. One profile works across all their teams. Choosing a time to join remains a separate action. The design phase ends with this blueprint.

## Start here in a fresh checkout

1. Read the root `AGENTS.md`, the referenced RTK instructions, README, shared architecture/operations/permissions and the [preparation workflow](WORKFLOW.md), [skill setup](SETUP.md) and [technology brief](TECHNOLOGY.md). The earlier handoff asked for research and a framework decision. Both are now recorded below.
2. At research baseline `7abc1d8` on `rework`, parts of the root/server documentation still describe a retired RIONNAG-only application. The old server AGENTS path is absent. Read [the multi-team spec](../superpowers/specs/2026-11-28-multiteam-design.md), [progress history](../superpowers/plans/multiteam-progress.md), [app README](../../app/README.md) and the current routes/tests. Honor operational and privacy instructions. Do not restore the obsolete single-guild review flow.
3. Read [Audit](AUDIT.md) for what the authenticated walkthrough actually established, [Research](RESEARCH.md) for the competing concepts, [UX](UX.md) for transitions, [Design](DESIGN.md) for visual and page specifications, and [Architecture](ARCHITECTURE.md) for data/permission boundaries.
4. Execute [Implementation](IMPLEMENTATION.md) in order. It includes the fixture requirements, delivery gates, commands and timed usability protocol. The desktop concept and mobile setup and interactive board studies are documentation, not application assets. [Desktop concept](visuals/match-sheet-concept.png) · [Responsive studies](visuals/studies.html)

## Product decisions to carry into code

| Decision | Implementation consequence |
| --- | --- |
| Fresh public home is informational. Team participation starts with an invite. | Make invite guidance clear, preserve returning-browser sign-in and redirect/callback semantics. A new teamless person cannot search until eligible. |
| A personal game profile supplies one account, main role, optional second role, IANA zone, weekly availability and configured answers. | Any team may reuse the profile. Membership tiers such as Tryout belong to teams; play roles such as Strategist belong to the game profile. |
| The common path has three questions. | Account choice advances; main-role selection is deliberate; chosen weekdays immediately update a suggested but initially empty weekly range. Existing players can edit one section directly. |
| Advanced capability stays accessible. | Reuse hourly grid, split/overnight windows, custom zones, backup roles, game-specific text/choice questions, membership and account management. Consolidate duplicate entry links and relocate deletion to a named Account confirmation accessible from Profile. |
| The team board is the payoff. | Validate originating guild and game server-side, save atomically, then open a day-first picker with one featured practice time. Prioritize a forming lineup and expose all half-hour starts via period, hour and minute. Avoid a wall of overlapping ranges. A missing or unauthorized return goes to personal Home. Never auto-vote, assume a lineup or imply confirmation. |
| The visual identity comes from a printed match sheet. | Use high-contrast paper and ink, rust primary actions, electric purple selection (`#8000FF`) and lighter violet links/focus in dark mode, restrained condensed type and horizontal rules. Keep the mobile task and primary action in ordinary document flow. |
| Find a scrim by who is playing. | Show seated teammates under the player count, expand roles and waiting players, and list teammates who can make the full practice but have not joined. Combine player status (available, joined or seated), teammate, role vacancy, lineup state and local start-time filters. Authorized members of the same team see current participants; withdrawal history and team-management controls stay with Managers. |
| Appearance is a player choice. | System is the default. Provide persistent Light and Dark overrides on signed-in and public screens, apply before first paint, and style every surface. |
| SvelteKit's existing data and action model fits the work. | No required frontend runtime dependency, database migration, new public API or extra service. Rendering, authorization, process lifecycle and referrals remain in the existing Node app. |

## Implementation landmarks

| Open first | What to preserve |
| --- | --- |
| `app/config/games.json`, `app/src/lib/server/forms/` | Stable game/role/question keys, duplicate-field rejection, required answers and the one-hour minimum. |
| `app/src/routes/profile/[game]/`, `app/src/lib/components/{AccountPicker,RoleCards,TimeZonePicker,AvailabilityGrid}.svelte` | Signed account pick or keep, zone detection, role validation, existing hours, submit/failed-submit behavior. |
| `app/src/lib/{availability,time,scrims}.ts`, `server/profiles/store.ts` under `app/src/lib/` | Weekly wall-clock to slots/blocks; UID uniqueness; transactional profile and schedule writes. |
| `app/src/routes/+page.server.ts`, `auth/`, `hooks.server.ts`, `app/src/lib/server/web/` | Invite and OAuth state, session renewal, origin checks, exact authorization and ordinary redirects. |
| `app/src/routes/{dashboard,account,owner}/`, `team/[guild]/{scrims,settings}/` under `app/src/routes/` | All role-specific pages and actions, manager rank/roster/invite management, account deletion and owner outreach control. |
| `app/src/lib/components/{MyScrims,TeamSessions}.svelte`, `app/src/lib/server/features/{scrims,teams}/` | Member/manager projections, lineup checks, join/leave vs withdraw, existing Discord sync and messaging effects. |
| `app/tests/{site-harness,pages.test,site.test,scrim-pages.test,profiles.test,availability.test,isolation.test}.ts` | Known-good authorized/denied examples and synthetic setup. Preserve cross-team separation and the profile's intended cross-team reuse. |

## What the evidence covers

The public page was inspected on the running supervised site. The signed-in browser walkthrough used the built handler with synthetic team, player, manager and owner data, a temporary database and fake search results. It demonstrated the actual UI, validation, save, team return via Home, and joining/leaving a time. No private production profile was used. OAuth exchange and live Discord/sidecar effects were outside the trial. Older docs can describe intended behavior that no longer matches a given route; consult the source and regressions.

The 90-second setup and 30-second post-save join targets are **acceptance goals**, not measured improvements. No human onboarding trial has yet been run. Before release, verify the actual redesign on a phone, with a keyboard and screen reader, in both color schemes and with relevant failure states.

The canonical service command for an operational status check is `rtk proxy npm.cmd --prefix app run service -- status`. Use temporary data and the gateway-off fixture for implementation QA. Existing per-guild data, invites, collector settings, outbound messages and live reset procedures are outside this redesign. Keep raw logs, member answers and sessions private. Commit coherent changes after checks and obtain the owner's publication approval before pushing to the public remote.
