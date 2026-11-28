# RIONNAG eSports permissions

These rules apply only to RIONNAG eSports. See [shared access boundaries](../../permissions.md)
for the bot's guild isolation.

| Surface | Access |
| --- | --- |
| Information | Community reads. Managers can post. |
| Community and Scrim voice | New and existing members can chat or speak. |
| Marvel Rivals discussion | Community reads. The roster can post. |
| Team chat | Tryout, Team and Manager roles. |
| Staff and the application channel | Game managers, owner and bot. |
| Archive | Owner and bot. |
| Site profile | A signed-in RIONNAG member can update their own profile. |
| Scrim sign-ups | Accepted members can join a time and withdraw. |
| Owner dashboard | Only the guild owner confirms or cancels scrims and can queue an advert. |

The selected game's managers can accept or reject another applicant. The owner can review
any game and the owner's own completed application is accepted automatically. Managers retain
the Team role. The bot needs Manage Roles and a role above the game's ladder roles.

Discord owners and members with Administrator bypass channel overwrites. Administrator alone
does not grant site owner authority or application review permission. The runtime checks review
channel audiences, reconciles tracked posts if their channel becomes unsafe, and audits Staff and
Archive periodically.

The protected Rionnag role stays on the owner during the approved cutover reset. Managed roles
and bot accounts are excluded from that reset. Further destructive changes require fresh
authorization for the exact preview.
