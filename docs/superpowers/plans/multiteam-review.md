# Multi-team build: lane 6 review

Reviewer: lane 6 (Claude Sonnet 5.5), fresh context. Scope: `git diff c2a673b..843b2f8 -- app sidecar`.
Spec: [2026-11-28-multiteam-design.md](../specs/2026-11-28-multiteam-design.md). Baseline before any
change: 823 app tests and 115 sidecar tests pass.

Line numbers refer to `843b2f8`. Paths without a prefix are under `app/src/lib/server/`. A ticked
finding is fixed, with a test.

## Coverage

- **Spec sections 6 to 13** all have working code and tests. Gaps are listed as findings below.
  `/admin block` exists only as the site owner page, which section 9 allows. The Rionnag cleanup
  (section 13) is lane 7's.
- **Review Focus 1** (junk and injection DMs): `ai.test.ts` "a prompt injection…", `intake.test.ts`
  "a prompt injection only ever yields templates or the owner" (injection, emoji, 5,000 chars).
- **Review Focus 2** (forum, webhook or post deleted): `forum-relay.test.ts` "failures".
- **Review Focus 3** (closed DMs): `forum-relay.test.ts` "closed DMs get ❌ and a note, with no retry".
- **Review Focus 4** (`/setup` twice or after deletions): `setup.test.ts` "two runs at once…" and
  "running setup again".
- **Review Focus 5** (bot role moved down): `team-sync.test.ts` "when the bot cannot change roles".
- **Safety checks with no finding:** no AI output reaches Discord (only `{kind,item}` is used, and the
  extractor's ranks and times are schema-bound); team pages and forum buttons check the server and the
  tier; the owner buttons check the owner; webhook tokens, the link secret and API keys are not logged
  or sent to pages; relayed messages mention nobody; no Third Eye mention is left outside the
  superpowers docs.

## High

- [x] **H1. An outreach conversation shows one team what was not meant for it.**
  `features/conversations/forum.ts:464-500`.
  *Scenario:* a person's DMs from the last 24 hours that no team took (messages for the owner, "Which
  one?" exchanges about other teams' times) are replayed into team A's post the moment team A's
  outreach to them opens it. If team A's post cannot be made, team A's outreach message is left
  unattached, and is later replayed into team B's post, showing B another team's scrim time. The
  person also stays queued for the owner with a live Link button.
  *Fix:* take only messages from the outreach onwards; delete the outreach message record when no post
  can be made; take the person off the owner queue when the post opens.
- [x] **H2. People with some names are never relayed.** `features/conversations/discord.ts:124`.
  *Scenario:* Discord rejects webhook names containing "discord" or "clyde", or equal to "everyone" or
  "here". Every DM from "Clyde" or "discord_dan" fails with a 400, is logged once as a warning, never
  reaches the team's post and gets no ✅. The same applies to `ASSISTANT_NAME`.
  *Fix:* rewrite the webhook username so Discord accepts it.

## Medium

- [x] **M1. `OUTREACH_PER_HOUR=0` hides teams.** `features/scrims/automation.ts:152-162`.
  *Scenario:* the documented way to stop outreach (also suggested to lane 7). Every full time with a
  matching opponent advert waits for room that never comes: not asked and never advertised.
  *Fix:* with a limit of 0 there is no candidate, so the time is advertised.
- [x] **M2. "Which one?" breaks with many listed times, and AI input has no bound.**
  `features/conversations/templates.ts:12-18`, `intake.ts:72-89`.
  *Scenario:* about 35 listed times (12 teams) make the reply longer than 2,000 characters; Discord
  refuses it and the person hears nothing. Every AI call also carries every listed time, so its cost
  grows with the number of teams, beyond what the advert shows.
  *Fix:* offer and classify only the times that fit on the advert; cap the template at 2,000.
- [x] **M3. Small talk in an open conversation queues another team.**
  `features/conversations/intake.ts:54-60`, `match.ts:51-57,106-117`.
  *Scenario:* in a conversation about team A's 8pm time, "see you at 8pm" or "give me 2 min" matches
  team B's item. The person gets "Noted #3, we'll get to it after this one", and when A's post closes
  their DMs open a post in B's server. In a new DM, "in 10 min" or "free at 9" also picks item 10 or 9.
  *Fix:* inside a conversation queue only an item named as `#n`, "number n" or a number on its own,
  or a time that is not the conversation's own; a bare number next to time words is not an item.
- [x] **M4. A backlog mutes ordinary people.** `features/conversations/intake.ts:93-100`,
  `limits.ts:70-84`.
  *Scenario:* the flood window is measured when a DM is processed. After an app restart, or while slow
  AI calls hold up the inbox, 11 DMs sent over an hour are processed within a minute; the person is
  muted for an hour and their messages are dropped.
  *Fix:* measure the window with the time each DM was sent.
- [x] **M5. A queued item can open for the wrong team.** `features/conversations/core.ts:159-165`.
  *Scenario:* the queue holds only the number. A conversation can stay busy for days; item #3 is
  removed and a day later #3 is another team's time. When the first conversation closes, the person's
  DMs go to that other team.
  *Fix:* open a queued number only if the item listed under it was listed before it was queued.
- [x] **M6. A team can message a stranger without limit.** `features/conversations/forum.ts:387-426`.
  *Scenario:* any server may become a team. After one outreach, every line its Managers write in the
  post is a further DM to a person who has never answered, which gets around "one outreach per person
  per day" and invites a ban of the assistant account.
  *Fix:* until the person has written back, send at most a few follow-ups
  (`OUTREACH_UNANSWERED_MESSAGES`, default 2); refuse more with ❌ and a note.
- [x] **M7. Close, Link and End show "This interaction failed".**
  `features/conversations/index.ts:125-159`.
  *Scenario:* these buttons answer only after several Discord calls (lock the post, open the queued
  post and replay it, DM the owner), often longer than the 3 seconds Discord allows.
  *Fix:* defer the reply first, then edit it.
- [x] **M8. One failed webhook call loses a message.** `features/conversations/forum.ts:210-218`.
  *Scenario:* Discord answers 500 or times out. The DM stays `pending` for ever: not in the post, no ✅,
  nothing tells the team or the person.
  *Fix:* retry unposted messages on the sweep a few times, then say so in the post.
- [x] **M9. A captcha does not stop sending** (coordinator item). `sidecar/outbox.py:74-82,133-147`,
  `sidecar/dms.py:78`.
  *Scenario:* Discord asks the account for a captcha. That row fails and the queue goes on sending,
  the pattern most likely to get the account banned. Nobody is told.
  *Fix:* pause the whole outbox until the sidecar restarts, on a captcha from any account action, and
  have the bot DM the owner once.
- [x] **M10. Finder extraction has no daily spend cap** (coordinator item). `sidecar/extraction.py:42-72`.
  *Scenario:* anyone who can post in a source channel can cause one OpenAI call (up to 16,000 output
  tokens) every second or so for as long as they keep posting.
  *Fix:* `SCRIM_LLM_DAILY_CALLS` (default 200) over a rolling day, kept in the database so a restart
  does not reset it.

## Low (left as they are)

| # | Finding | Why left |
| --- | --- | --- |
| L1 | A post inherits the forum's auto-archive time; set shorter than 24 hours, Discord archives it and the relay closes early (`conversations/discord.ts:108`). | Setup leaves Discord's default; lane 7 checks it live. |
| L2 | The owner relay cuts messages over 2,000 characters and links attachments (`conversations/owner.ts:39,157`). | Owner-only; the full text is in the assistant's DMs. |
| L3 | A Manager message over 2,000 characters is cut and still ticked; a sticker alone is ignored silently (`conversations/forum.ts:392-397`). | Rare (Nitro length only). |
| L4 | `notifyNext` is not single-flight: two at once can send two notices, one of which cannot be linked (`conversations/owner.ts:100-128`). | Narrow race; the person is offered again later. |
| L5 | Shutdown does not wait for the DM in hand, which is then dropped (`conversations/index.ts:234-247`). | Matches the accepted "a crash can drop one DM" rule. |
| L6 | `dm_inbox`, `conversation_messages` and `advert_items` are never pruned, so private DM text is kept indefinitely. | Needs an owner decision on retention. |
| L7 | A blocked team's open conversations keep relaying (`scrims/index.ts:208-217`). | Spec limits blocking to the advert and outreach; owner decision. |
| L8 | `/uwuify` accepts channel-level Manage Messages for a server-wide lock; a locked member named "…discord…" is not reposted (`features/uwuify/`). | Behaviour carried over unchanged, as the spec asks. |
| L9 | The DM classifier allows one library retry, so one counted call can be two requests (`conversations/ai.ts:144`). | Spend stays bounded at twice the limits. |
| L10 | The sidecar does not space out DMs beyond Discord's own rate limits. | Volume is bounded by outreach and AI limits and M6. |
| L11 | In an owner-linked conversation a second listed item is not queued (`conversations/intake.ts:52`). | The owner reads the message and can act. |
| L12 | A post closed while the bot is offline is not noticed; the next relayed DM may reopen it. | Narrow, and not checked live; closing it again ends the relay. |
| L13 | While sending is off or paused, outreach rows expire hourly and the next advert's author is used up for a day though nothing was sent (`adverts/outreach.ts:143-170`). | Only affects a switched-off or paused assistant. |

## Coordinator items decided without a change

- **DMs sent while the sidecar is offline are never fetched: left.** Fetching them means reading the
  history of many DM channels from the selfbot at every start, the kind of traffic that raises ban
  risk, and it could answer day-old messages. Short gateway drops are replayed by Discord's session
  resume; only restarts lose messages, and they stay visible in the assistant account. Owner may
  overrule.
- **A time waiting on the outreach hourly limit is not advertised meanwhile: left** (M1, the case that
  never ends, is fixed). The owner-decided flow is "ask a matching opponent, otherwise advertise";
  the wait is at most an hour in start order, and listing meanwhile would use up numbers (held a
  day), add log lines and invite two conversations for one time. A time already listed stays listed.

## Fixes

- **H1:** the outreach post takes only what follows the message; with no post the message record is
  dropped; the person leaves the owner queue.
- **H2:** `webhookName` breaks up "discord" and "clyde" with a middle dot, renames a bare
  "everyone"/"here" and fills a blank name.
- **M1:** with a limit of 0 no opponent is a candidate, so full times are advertised.
- **M2:** `fitting` (`features/adverts/board.ts`) gives the soonest times one advert holds; the
  classifier and "Which one?" get only those, and the template stops at 2,000 characters.
- **M3:** inside a conversation a bare number counts only on its own, and the conversation's own time
  stands beside the others as number 0. Numbers beside time words are no longer items anywhere.
- **M4:** the flood window uses each DM's sent time.
- **M5:** a queued number opens only if its item has been listed since before it was queued.
- **M6:** `OUTREACH_UNANSWERED_MESSAGES` (default 2); further messages get ❌ and a note.
- **M7:** Close, Link and End defer their reply, then edit it.
- **M8:** the minute sweep retries unposted messages in order, ten times, then notes it in the post.
- **M9:** `SendGate` pauses the whole outbox until restart, after a captcha on a send, a message
  request, a history check or a sender check; the bot DMs the owner when a row reports it. After a
  captcha on a sender check with nothing queued, that happens with the next queued row.
- **M10:** migration `005-extraction-budget` (`extraction_calls`) and `SCRIM_LLM_DAILY_CALLS`; the
  sidecar now waits for schema version 5.

## Checks after the fixes

`npm run verify` in `app/` passes (lint, svelte-check with 0 errors, 867 tests, build). The sidecar's
121 tests pass. Nothing was checked against live Discord or OpenAI.

## For the owner to decide

1. **Follow-up cap (M6)** is new behaviour: 2 messages to an opponent who has not answered. Section 11
   says every message in a post is sent.
2. **DMs sent while the sidecar is down** are lost to the bot (see above).
3. **A time waiting on the hourly limit** is not advertised meanwhile (see above).
4. **Blocked teams (L7):** should blocking also end their open conversations?
5. **Retention (L6):** how long should stored DM text be kept?

## For lane 7 to check live

- Press **Close conversation** once: the private "Conversation closed." reply should still appear
  after the post is locked.
- The new scrim requests forum's auto-archive time should be longer than 24 hours (L1).
- A DM from a test account whose display name contains "clyde" reaches the post (H2).
- `uv pip install` and the app's migration 005 run before the new sidecar starts reading the schema.
