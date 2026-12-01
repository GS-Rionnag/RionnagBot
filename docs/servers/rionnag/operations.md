# RIONNAG eSports operations

The [shared operator guide](../../operations.md) covers the Windows supervisor and tunnel.

## Applications and scrims

- Members sign in at `https://esports.rionnag.net` and complete the optional game profile. Use the
  saved account picker and set availability in the member's time zone. Edit pending applications
  on the site to update the existing Discord review.
- Managers review in Staff's application channel. Set `MARVEL_RIVALS_REVIEW_CHANNEL_ID` to that
  channel and keep the selected game manager role in its audience. `/promote` moves accepted
  members through Tryout, Team and Manager.
- Members join or withdraw on the Scrims page. The owner confirms or cancels in the owner
  dashboard and handles replies to opponent adverts manually. If an earlier claim causes an advert
  to publish after cancellation, use its dashboard link to remove it from Discord.
- `DM_RECIPIENTS` is `off`, a comma-separated list of Discord IDs, or `all`. The current site
  uses `all`. Check the queued notification state before expanding delivery.
- Rivals search uses the supervisor's sidecar on loopback. The sidecar's Discord login and
  source channel allowlist are configured separately. Keep `ADVERT_SEND_ENABLED=false`
  until the owner gives separate approval for outbound posts.

## Layout and site-data reset

The [rebuild CLI](../../../app/README.md#server-rebuild-rionnag-only) uses the bot's REST API
with the RIONNAG guild. It stores inventory, plans, and reset details under the ignored
`data/servers/rionnag/rebuild/` directory.

```powershell
rtk proxy npm.cmd --prefix app run rebuild -- inventory
rtk proxy npm.cmd --prefix app run rebuild -- plan
```

These commands are read-only in Discord. The layout keeps existing channel history and moves
retired workflow channels to Archive. Changes require the owner to approve the exact current
plan and hash before `apply --confirm <hash>`.

For an authorized combined reset, stop the API, bot and sidecar through the supervisor before
running `reset-roles` to generate a fresh manifest. Show the owner the preview and obtain
explicit approval of its hash before confirming. The reviewed site data commits first, then
Discord role changes run. Verify both outcomes before restarting to drain tracked message
cleanup. If the tool stops partway through, keep the app stopped and preview the remaining
changes for fresh approval.

The cutover reset authorization has been used. It covered only the new site's member data and
the reviewed roles. `data/rionnag.sqlite3` and `data/scrim_feed.sqlite3` are retained separately.
