# From a team invite to a playable profile

A scrim is a practice match against another team. In product copy, use “practice match (scrim)” once on public entry. A **profile** says which game account and play roles the member uses and when they are usually free. A **team** is a Discord server they joined through its website invite. A **time** becomes a personal commitment only when the member chooses to join it. Confirmation is a separate team action.

## Navigation and entry conditions

| Where someone arrives | First useful action | Return path |
| --- | --- | --- |
| Fresh public home | Read “Ask your team manager for the website invite.” Manager disclosure explains adding the bot, running `/setup`, and privately retrieving the team link. Keep the source link. | Open the invite shared by the manager. First-time public home remains informational under the approved owner decision. |
| Returning browser | “Sign in with Discord” if the existing returning-cookie condition holds. | Signed-in home is `/dashboard`. A valid invite takes precedence. |
| Valid team invite | Keep the existing OAuth flow, state handling, server membership check and automatic Tryout join. If outside the server, “Join [team] on Discord” when a server link exists, then “Check membership again.” If missing, ask the manager for the Discord server invite. | Team scrims. Invalid or rotated links ask for a new website invite. Cancelled sign-in offers a deliberate retry. |
| New player on the team board | One heading “Play with [team]” and one primary “Set up my profile.” Below, “Browse all times.” Explain account, role and hours in one short sentence. | Open the game profile with a validated team context. Save returns to this team's matching times. |
| New, signed in, no team, no game profile | Lead Home and the direct editor path with “Open your team's website invite.” Explain how to obtain it. | Once joined, resume ordinary setup. Hide search until the actual endpoint eligibility rule is met. |
| Existing profile, new team | Open team times using the same saved profile. Provide the “Profile” link. | No duplicate setup. If configuration now requires an answer, offer a targeted repair. Eligibility for existing actions still comes from the server. |
| Existing profile, no active team | Show saved profile, schedule and “Edit” plus invite guidance. | Save returns to personal Home, even if an earlier team link has gone stale. |
| Manager or site owner | Same player navigation. “Team settings” appears only in a managed team. “Manage platform teams” appears only for the configured owner. | Preserve team scope when switching teams. Owner authority and a team's Manager tier are distinct. |

The global destinations are **Home**, **Profile**, the **team switcher** and **Account**. Switcher entries open team Scrims. At one configured game, Profile opens that game's sheet. With several games it opens a game list on Home, with each existing game route still directly addressable. Desktop and mobile use the same nouns. Team-specific tabs are Scrims and, for Managers, Team settings. Account contains leave, deletion and sign-out. Keep a clearly named account-deletion entry accessible from the saved profile.

## Creation, with exact interaction rules

**1. “Which Marvel Rivals account is yours?”** Show “One profile for all your Marvel Rivals teams.” In team context add “Playing with [team].” Present a labeled in-game name field and **Search**. Enter searches. Never assume a Discord display name identifies a game account. Request search only on an explicit action. Announce progress without moving focus. Each result is a button named “Use [name], ID [UID]”. A single result still requires a choice. Choosing a result advances to role with the account visible in a compact summary and a Change link. If names match, keep both IDs visible. On Change, keep the old selection until a replacement is picked or the player returns.

**2. “Which role do you play best?”** Offer the three configured radios, with both the in-game name and its plain hint. No default role. Choosing selects but does not navigate. “I can fill a second role” reveals eligible options and a None option. An existing second role reopens this section in edit. Changing main to equal second clears second and announces why. **Continue to weekly hours** validates the current step. A visible Back control and browser Back restore the previous step with the search choice intact.

**3. “When can you play?”** Lead with “Pick your usual hours. You choose each scrim separately.” Show the detected or saved zone in human terms with **Change**. Saved zone wins over the device. Failed detection opens the full picker with no silent UTC assumption. Changing zone keeps the selected *local clock hours* and recomputes what they mean. Explain that before changing an existing profile. At the weekly-hours step add “Your teammates can see when a practice fits your usual hours.” Keep IANA values and the existing clock check. A ticking clock must stay quiet to screen readers.

- Start with **zero days selected** and a suggested **7 PM to 11 PM** window, matching the existing quick form. Label it as a suggestion until the player chooses a day. No time is stored just by opening the step.
- Day checkboxes and **Weekdays**, **Weekend**, **Every day** update the active range in the draft immediately. A shortcut replaces the active range's day set. Start and end are whole local hours. Show crossing midnight explicitly as “2 AM next day.” Support all existing slots, including early morning, Sunday wrap and the 6 AM grid boundary.
- The preview is a text list such as “Saturday and Sunday · 7–11 PM.” On desktop it also has aligned day marks. At four free hours the player can fit several overlapping two-hour starts. Never label them as bookings, opponents or a fixed promise of available matches.
- **Add another time range** starts an empty row with no days and focus on its days fieldset. **Remove range** offers Undo within the editing session. Resolve overlapping ranges by union. A still-empty extra row contributes zero slots. Named **Edit individual hours** opens the precise editor with the same selections. Its non-drag keyboard and pointer controls cover every hour. See [Architecture](ARCHITECTURE.md) for conversion.
- Zero selected hours blocks save with “Choose at least one hour.” One valid hour can save. If no full two-hour window fits, show “Scrims last two hours. Add a longer stretch to see matching times, or browse all times after saving.” Use actual schedule math for the preview; avoid assuming two selected hours are contiguous.
- Keep required game-specific questions in a further **Game details** step only when configured. Compute progress from the actual required steps, e.g. “3 of 4.” Optional-only questions live under “More game details (optional)” on the final step. Preserve type, stable key, options, length, label and stored answers. A changed configuration highlights only the fields needing attention.
- Final action is **Save profile**, or **Save changes** on edit. Show a compact editable review of account, role and hours beside or immediately above it. All prior steps modify an in-memory draft. A successful save commits the whole profile once. Keep the page in place on failure.

**Success and first use.** In valid team context, land on the team's board with “Profile saved. These scrim times fit your hours.” If none fit, say so with **Browse all times** and **Edit weekly hours**. Open the first eligible day with one practice time in focus. Show where teammates have already volunteered and let the player choose a different start. The player chooses **Join this time**. A successful vote reads “You're in as Strategist” or the actual waiting state. The display should say “Confirmed” only for a confirmed session. If the player started from Home, return to the profile summary with a link to the sole active team, a team list for several, or invite guidance for zero.

## Choosing a scrim

A player usually has one of two intentions: **“Where does my team need me?”** or **“I can start at a particular time.”** The board answers the first immediately. The second has a short, predictable path.

1. **Pick a day.** Open the next day with starts in the current filter. Give it a full date and the player's zone. Desktop shows up to seven day buttons and a date chooser for the full horizon. Phone shows previous day, a labeled date chooser and next day. Skip dates without candidates under the current filter. Keep My hours / All times in view.
2. **See one time.** A valid deep link or explicit player selection wins. Otherwise, on that day, feature the fullest unconfirmed time with room, breaking ties by earliest start. If there is no such time with volunteers, select the earliest open start. If only full or confirmed times remain, show their true status. Examples: “5 of 6 positions filled · Needs a Strategist” and “No players yet · Be the first to join.” Never describe an empty time as a scheduled match.
3. **Follow teammates or set a start.** A compact “Other times with players (N)” disclosure contains only starts on this date with votes or a confirmed lineup. Show three summaries at a time with a start, seats and status. Choosing one updates the single preview. For any start, open **Choose another start**. Select a local period, then an hour, then **:00** or **:30** as available. Show up to six ordinary clock hours per period. Hide impossible choices, resolve a sole remaining choice automatically, and display the new full start–end range once. This is browsing; selection and changes of date create zero votes.
4. **Join the selected time.** Show one unambiguous primary button such as **Join Sunday at 7 PM** beside that preview. After the server responds, keep the same time selected and show the assigned role or waiting status with Leave time. For a confirmed session, show its status and the player's actual booking actions. Existing “Your scrims” and manager sections remain accessible independently of the picker.

When 7–11 PM fits on an ordinary day, 7, 7:30, 8, 8:30 and 9 PM are all valid starts. Choosing Evening → 8 → :30 shows **8:30–10:30 PM** and changes which exact time a subsequent Join will target. Do not render five separate match descriptions or combine their votes. Show the end date when it rolls past midnight. Distinguish repeated wall-clock hours on a fall-back day with explicit UTC offsets and keep the underlying timestamps distinct.

Hold the selected start steady while its roster changes. If that time fills or becomes confirmed during a join, refresh its status and actions in place. If it expires, explain why and invite a new selection before another vote. Retain a selected player's ability to leave a time or see their waiting state even when a different time has become more popular.

## Find a time with the right players

On the selected scrim, show **5 of 6 players** followed immediately by all five assigned players’ Discord display names. Someone looking for a friend should be able to spot them without opening a menu. Activating the count or **View lineup** expands the same section to show the actual assigned positions:

| Position | Sunday at 7 PM, example |
| --- | --- |
| Vanguard | Moss · Rowan |
| Duelist | Ember · Kite |
| Strategist | Sol · **Open seat** |
| Waiting for a role | Finch |

Waiting players volunteered for this time and are visible in a separate group. They do not occupy one of the six seats. An assigned player filling their second role appears under the role they will actually play. Label the viewer “(you).” On confirmation, show the booked players still playing. A withdrawal opens a seat in the display while the session remains confirmed. Retain the fuller management history in the Manager view.

**Filters** sits beside My hours / All times or directly beneath it on a phone. It starts collapsed with all refinements unset. Open it to combine the following:

| Control | Match rule |
| --- | --- |
| Player status | **Available, hasn’t joined** finds an unconfirmed start with at least one eligible teammate whose saved hours cover the full two hours, with no vote at that team/start or overlapping active confirmed booking. **Has joined** includes seated and waiting volunteers; on confirmation use active booked players. **In the lineup** includes assigned seats only. A withdrawn player does not count as joined or seated. |
| Teammate | Optionally choose a specific eligible teammate, including someone who has never joined a time. Any player status with a name matches available or joined. Selecting a name preserves the chosen player status. Choosing Any teammate clears the name and keeps any explicitly chosen status, open role, lineup, and start bounds. |
| Open role | Any role, Vanguard, Duelist or Strategist. Match an unconfirmed time with fewer than two occupied seats for the selected role. Empty times can match. |
| Lineup | Any lineup; **Forming** (1–5 assigned, unconfirmed); **One seat left** (exactly 5 assigned, unconfirmed); **Full team** (6 assigned, unconfirmed); **Confirmed** (booked, including short rosters). |
| Earliest / latest start | Optional inclusive local-clock bounds. Either may be blank. A 7–8:30 PM range includes an 8:30 start even though the session ends later. Equal bounds mean that exact clock minute. A later lower bound wraps through midnight. Keep both occurrences of a repeated DST clock time distinct. |

Apply intersects every chosen condition with the current My hours / All times scope over the 14-day horizon. Show plain applied labels and one match count across dates; the day chooser includes only dates with matches. Preserve the selected start if still included, otherwise prefer a match on the same date, then the earliest matching date. Keep one selected preview. Example: **In the lineup + Sol + Open Strategist + One seat left + start between 7 and 8:30 PM** returns the Sunday 7 PM lineup above. At that time Finch matches Has joined while waiting. Nova matches Available, hasn’t joined when their saved hours cover Sunday 7–9 PM. Open the separate available-players disclosure to see Nova without changing the 5/6 count. This indicates a schedule fit; personal attendance still requires a vote.

**Clear filters** resets refinements and keeps the hours scope. A zero-result state keeps the applied values, offers Clear filters and allows switching to All times. Editing filters is a read-only task. Keep personal bookings, withdrawal and manager queues reachable outside these discovery filters. If joining fills the last seat and removes the preview from the results, give an independent receipt naming the original day/time and explaining why it disappeared. Keep the successful vote. A new time must require its own explicit join.

## Returning edits, interruptions and recovery

A saved sheet has **Change account**, **Edit roles**, **Edit weekly hours** and **Edit game details** where applicable. Open the requested section with all other saved values in the draft. A one-section edit can save immediately. A full review remains available. Show which teams the profile affects using only names already available to this viewer, or simply “All your Marvel Rivals teams.” Removing a membership keeps that profile.

Back within the flow restores that step's draft. Entering a different game or signing out discards it. For dirty navigation out of the editor, offer **Keep editing** and **Discard changes**. Hard refresh or a closed tab can lose unsaved changes; use the browser's ordinary dirty-page warning where supported. Do not claim automatic durable saving. If a search token can no longer be used, return to account selection while keeping roles and times in the current editor. On network failure retain values and offer Retry. Show session-expired recovery using the existing sign-in boundary, without placing answers or tokens in URLs.

| Condition | Place and copy | Focus and resulting state |
| --- | --- | --- |
| Search waiting / no matches | Inline “Searching for [name]…” then “No matching accounts. Check the spelling or try part of the name.” | Focus stays by search. Results count announced once. Keep query. |
| Busy / unavailable | “Search is busy. Try again shortly.” / “Account search is unavailable. Try again in a few minutes.” | Re-enable explicit Search. No keystroke requests or retry storm. |
| Claimed game UID / rejected pick | “Another player already uses that account. Choose your own.” / “Choose your account again.” | Focus error summary, link into picker. Retain other answers and allow “Keep current account” on edit. |
| Invalid zone or configured answer | Inline explanation plus one linked summary in the relevant step. | After Continue/Save focus summary; its link reveals and focuses the actual input. Clear stale errors only as relevant fields change. |
| Save running / network error | “Saving…” then “Couldn't save. Your changes are still here.” | Prevent duplicate submits while pending. Enable Retry. Announce success once at destination. |
| Session full or lineup changed while acting | Explain the server's result at the affected start. | Refresh that slot and restore focus; manager must inspect the new lineup before confirming. |
| Team removed or changed since entry | Save personal profile if still authorized; choose Home for the receipt when return team is inaccessible. | No team data disclosed. Recheck authorization on each subsequent team action. |
