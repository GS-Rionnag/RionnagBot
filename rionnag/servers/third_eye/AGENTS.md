# The Third Eye only

These instructions cover `app/src/lib/server/servers/third_eye/` and its legacy Python
reference. Read `docs/servers/third_eye/README.md` before changing behavior. Keep all RIONNAG
onboarding, roles, reviews and scrims outside this module.

Preserve `/uwuify member` as a persistent toggle requiring Manage Messages. Keep the original
author's display name and avatar, URL-only bypass, attachment preservation, no-ping policy,
safe failure behavior and guild checks. Store user lock IDs only in ignored
`data/servers/third_eye/uwu-locks.sqlite3`. The legacy migration runs once. Keep original
message content and webhook tokens out of storage and logs. Use the shared supervisor.
