# React migration implementation plan

- [x] Share the existing team-board read logic between the SvelteKit page and a versioned JSON endpoint. Verify role visibility, cross-guild denials and board parity with gateway-off fixtures.
- [ ] Add a separately built React frontend. Start with the scrim board and serve browser requests to the API on the same origin so Discord OAuth and session cookies keep their existing behavior. Verify keyboard navigation, mobile layout and reduced-motion support with synthetic profiles.
- [ ] Migrate board actions, onboarding, profile, account, team settings and owner controls. Preserve origin checks, existing roles, invite redirects, validation, lineup concurrency checks and side effects. Retire the old routes after parity checks.
- [ ] Give the API and Discord bot separate entry points. Inventory the shared SQLite writes and scheduled jobs first, then assign one owner to gateway work and each notification or outreach job. Test restarts and retries with a temporary database and fake Discord adapters.
- [ ] Verify the full opponent discovery flow and preserve the existing Discord notification behavior. Keep outreach behind the current authorization and confirm that availability still requires two mains per role for the entire session.

## Current integration checkpoint

The React client, its loopback frontend server, and the separate API and bot entry points are present. The frontend server forwards API and OAuth requests to a loopback API to keep browser requests on one origin. The supervisor can opt in to managing the frontend, but the installed service configuration and production tunnel have not been switched. End-to-end parity and visual verification remain required. See `frontend/README.md` for local setup with temporary data and the gateway disabled.

## First API endpoint

`GET /api/v1/teams/:guild/scrims` uses the current session and accepts the page's `view=all`, `day` and `at` query parameters. It returns the existing board projection, including manager fields for managers, or a JSON error with status 401 or 404. Responses are private and non-cacheable.
