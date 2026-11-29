# Shared access boundaries

Server policy is scoped to the configured guild. A role or owner override in one guild confers
no privileges in another. Guilds share the Discord application and its enabled intents.

- [RIONNAG eSports permissions](servers/rionnag/permissions.md) cover community, roster, application
  review and owner access.

Register application commands within their guild and check its ID at runtime. Event and
component handlers have their own guild and domain authorization checks. Join events in an
unconfigured guild enable no features.

`/owner-invites` shows active team invite links only to the account configured as
`OWNER_DISCORD_ID`. `/team-invite` checks the invoking member's roles for the current guild's
saved Manager role before showing that guild's links. Both commands reply privately.

The website uses Discord OAuth2 with `identify` and verifies RIONNAG guild membership through
the bot. OAuth uses a state cookie, and sessions are stored server-side. Mutations require the
configured request origin and the relevant member or owner permission. Protect both the app and
sidecar private settings.
