# Build order and acceptance gates

Implement in the existing application once the redesign enters its coding phase. Each slice below has a visible result and a stopping test. Keep app behavior coherent at each commit. Scope all fixtures to temporary data. The research pass did not change or deploy the app.

## 1. Establish a repeatable baseline

- Read [Handoff](HANDOFF.md), [Audit](AUDIT.md) and the current multi-team source. Record the commit. Inventory real route names, JSON fields and existing tests before touching components.
- Use the structure of `app/tests/site-harness.ts` for synthetic identities, search and two teams. Create browser fixtures only inside test tooling, with separate temporary data, a fake provider and bot disabled. Keep fixture login entirely outside deployed routes. Cover anonymous, returning browser, signed-in solo, invited new player, complete/incomplete returning profile, Manager and site owner.
- Capture current happy path, denied search, role selection, hours selection, field errors and post-save destination. Record dimensions, Tab count, actions and elapsed time on both versions using the task protocol below. Record baseline compressed JS/font transfer. Retain only synthetic screenshots and aggregate observations.

**Accept when** the current browser task can save one profile, join one time and leave it. A teammate in another guild cannot inspect its roster or act there. The fixture never contacts real Discord or the live sidecar.

## 2. Establish the shell and entry states

- Implement tokens, type, persistent System/Light/Dark appearance controls, pre-paint resolution, focus, shared link/button/notice styling and the two-row phone header. Replace the avatar-only personal entry with named Profile and Account destinations. Link the team switcher to team scrims and preserve privilege-filtered navigation.
- Rework `/`, invite errors, `+error.svelte` and Home. Keep first-time public home informational, returning-cookie sign-in, invite/callback behavior and the GitHub link. In Home and direct editor compute account-search eligibility with the same predicate as the endpoint. Handle zero, one and several teams, including a saved profile after leaving all teams.
- On a new player's team board place one setup CTA and a browse alternative. Carry only an authorized candidate team ID into setup.

**Accept when** an avatarless member at 320 px can open Home, Profile, team switcher and Account by keyboard/touch; a teamless newcomer never reaches a dead search from the normal entry point; a returning teamless player can still edit. Unknown/foreign team URLs continue to conceal team information.

## 3. Build the editor around the existing save contract

- Introduce parent-owned create/edit draft and explicit step navigation. Keep public route `/profile/[game]`. Reuse the picker, roles and zone behaviors; render signed picks and the existing “keep” path. Handle search retry, empty, conflict, abandoned account change and loss of server signing key.
- Add role selection, secondary-role disclosure and config-defined questions. Calculate progress dynamically. Make all controls submit the existing field names once. Implement in-step focusable errors, specific error links and retained answers on failed saves.
- Implement saved profile overview with section-specific edit, full review, cancel and a discoverable account deletion path. Provide dirty-exit handling. Include the no-JavaScript state.

**Accept when** one result still requires an explicit pick, a name or UID typed freely cannot save, and a role/zone-only edit does not re-search. Main equals secondary is never written. A required new text/choice question appears when configured and invalid/overlong values fail server validation without erasing other inputs. Back restores values and the heading receives focus on forward navigation.

## 4. Deliver weekly range editing and its preview

- Implement one editable range, day sets, shortcuts, whole-hour selects, optional extra ranges and Change zone. Reuse the existing grid behind “Edit individual hours,” with a keyboard bypass. Use one canonical slot union at submit. No separate Add hours click on the primary path.
- Derive the plain summary, desktop day marks and narrow summary from those slots. Keep defaults unsaved until a day is chosen. Prevent selection of an ambiguous start=end interval; represent full-day availability via an explicit 24-hour range or the precise editor. Allow short blocks, multiple blocks and midnight rollover.
- Keep the saved time zone when editing on another device. Scope change-zone feedback to wall-clock hours. Add notices for missing zone, zero selections and one hour with no fitting two-hour window.

**Accept when** one “Weekend” action at 7–11 PM produces Saturday/Sunday and eight distinct slots; a cleared selection produces zero. Friday 10 PM–2 AM and a standalone Saturday 1–2 AM round-trip through save, edit and board filtering. Check Sunday wrap, two separated blocks on one day, overlapping rows, the 6 AM boundary, DST spring/fall and a half-hour time zone. Switching between editors twice must preserve the exact slot set. A range-only keyboard user can save without entering the grid.

## 5. Connect saving to the team board

- Revalidate same-game return membership after a successful transaction, wake the existing scrim service and redirect with a fixed receipt. Fall back to personal Home if the return is invalid. Keep personal edits independent of a specific team.
- Build a day-first picker. Feature one selected time, prefer a forming lineup, and offer compact alternate team activity. For manual selection, derive period → hour → minute controls from the returned starts. Preserve `view=all`, `day`, `at`, anchors and POST intents. Show the end time, local zone, filled roles, vacancies, waiting and opponent links for the selection. If showing “Needs a Strategist,” compute it from actual remaining role counts. Join/leave always names and targets that exact start. Keep confirmed bookings and withdrawal separate from an unconfirmed vote.
- Keep manager actions and search/advert status on the team page. Retain server lineup key, status checks, private manager history, cancellation checkbox and stale-state messages.

**Accept when** saving alone creates zero votes. A new invited player arrives back at their own team's times. All five starts in an ordinary four-hour window can be selected while only one full scrim preview is visible. Verify empty, partially filled, full, waiting, confirmed, DST duplicate/missing hours and a DM link outside My hours. Preview every option and assert zero mutations until explicit Join. Move selection during a pending vote and confirm its result cannot appear against another time. Joining/undo affects one guild and start. A different team reuses the profile but has its own votes. Personal edits with a stale guild context succeed safely. A Discord time link still selects the right date/time and scrolls to the slot. A changed six-person lineup cannot be confirmed from a stale review.

### 5a. Add player visibility and precise filtering

- Build the selected-start roster and filter predicates defined in [UX](UX.md) and [Architecture](ARCHITECTURE.md). Show every seated name under the count, a keyboard-operable lineup disclosure, six role positions, a separate waitlist and confirmed playing rows. Keep manager actions/history separate.
- Apply player status, teammate, open role, lineup state and local start bounds across the current team/horizon. Include explicit Apply and Clear, an active summary, zero matches and recovery. Ensure the date chooser, recommendation, manual time picker and “other times” all consume the same filtered starts. A stale response cannot replace another slot's names.
- Update the member-facing roster expectation in `scrim-pages.test.ts` to allow this limited projection. Preserve denials for foreign, signed-out and inactive-team requests (including filter submissions), and retain tests for Manager-only history and actions. Verify a shared player belonging to two guilds cannot be used to query the other guild's participants.

**Accept when** a 5/6 preview lists exactly five assigned names and the expanded lineup shows the correct vacant role plus any waiters. Exercise fallback-role placement, same display names, opponent link access, confirmation, withdrawal and stale data. Test intersection, a filter that moves the player to another matching day, equal/overnight time bounds, DST, no matches, and clearing while keeping My hours. A vote that fills the last matching seat yields one accurate receipt and zero votes on any replacement preview.

**Available-player regression.** Include Nova with a valid profile, full two-hour coverage and no prior votes, Finch on the waitlist, and Wren with only one hour of coverage. Available shows Nova, Has joined includes Finch, and the seat count includes neither. Cover two time zones, both DST transitions, adjacent vs overlapping active bookings, no schedule, a confirmed short team and a player from another guild. Joining moves a qualifying player from available to joined; leaving restores eligibility if the hours still fit. Confirm that browsing creates no votes or DMs.

**Usability task:** “Find a practice with Sol where a Strategist can fill the last position, starting between 7 and 8:30 PM. Tell me who else is playing and who is waiting.” At least 7/8 first-time players should select the correct practice within 45 seconds without assistance, identify the open role and distinguish assigned players from waiters. This task requires zero joins.

## 6. Finish management and account surfaces

- Implement the manager page in the order invite, range, roster. Add Copy with a manually selectable fallback, explain invite rotation and confirm before replacement. Keep every rank/tier option, per-member action and role-sync feedback.
- Distinguish voluntary leave, roster removal, deletion of the site account, and platform blocking. Put the target and effect in each confirmation. Keep the sole-manager refusal for ordinary leave/demotion and the explicit account deletion behavior. Account deletion remains available from the profile.
- Render owner teams, presence, advertised count, rank range and block/unblock controls with the existing semantics. Verify the page without owner access gives the existing denial.

**Accept when** a Manager can manage only their own team; an ordinary member receives the server refusal even on a direct POST; owner authority is checked independently. Leaving retains the game profile. Delete requires confirmation, removes site data and memberships, and ends the session. Test these effects only on synthetic records.

## 7. Verify and release the design

Run from the repository root using Node 24, including the full verify script before release:

```powershell
rtk proxy npm.cmd --prefix app test -- tests/forms.test.ts tests/profiles.test.ts tests/availability.test.ts tests/pages.test.ts tests/site.test.ts tests/web.test.ts tests/scrim-pages.test.ts tests/owner-page.test.ts tests/isolation.test.ts
rtk proxy npm.cmd --prefix app run verify
```

Add focused regressions for new range conversion, mixed legacy selections, duplicate submits/field names, restricted return contexts and browser Back state. Retain the existing negative permission tests. Update UI assertions only where the documented journey changes. Do not weaken server assertions to accommodate a layout. Exercise manager range/tier actions and cross-guild attempts with `site-harness.ts`, and use `scrim-fixtures.ts` for six-role ready, waiting, confirmed and short-team cases. Keep existing Discord/sidecar contracts and their regressions when touching related paths.

Compare screenshots of the *implemented* form and board with [Design](DESIGN.md) in both themes at 320, 390, 768, 1024 and 1440 CSS px. Set Dark over a light OS, reload and navigate public → profile → board; repeat with Light over dark OS. Check System follows OS updates, unavailable storage still permits a current-tab override, and first paint matches the persisted choice. Check keyboard-only navigation, at least one screen reader (NVDA on Windows or VoiceOver), 200% zoom, reduced motion, forced colors, long names, blocked fonts, offline save, keyboard-visible mobile layout and a real touch browser. Assert no page-wide horizontal scrolling, no invisible primary target, and exactly one commit on double activation. Run the performance comparison in [Architecture](ARCHITECTURE.md).

## Moderated usability test

**Recruitment.** Test eight people who have never used this site. Include at least four phone-first players and two keyboard-only or assistive-technology runs; the groups can overlap. Include at least two experienced team organizers for a secondary settings task, recorded separately. If representative participants are unavailable, ship the implementation report with the human gate marked pending. An agent walkthrough cannot establish human completion rates.

**Scenario.** Give the player a synthetic website invite and a matching synthetic account from a list of two similar names. Say: “Your team practices in Marvel Rivals. You play support and are usually free on weekends from 7 to 11 in the evening. Set yourself up and put your name down for Sunday's 7 PM practice.” Use a fixed clock and fixtures with an available Sunday, local zone and no existing profile. Allow ordinary exploration. Do not name the controls, role key or steps. Ask afterwards what saving changed, what joining changed and whether another team needs another profile.

**Clocks and counts.** Start total time when the invite opens, setup time when the team page appears after the controlled sign-in. Stop setup at the first saved receipt, and the use task when the server records the requested vote. Report total elapsed, setup elapsed, provider wait, same-device active time and assistance separately. Count explicit activations from setup CTA through Save, including Search, result, main role, Continue and day selection; exclude text keystrokes, focus and scrolling. Baseline and candidate use identical stub latency, account alternatives, timezone and task. Use separate baseline participants if available; repeated runs from the same participant are subject to learning.

| Outcome | Proposed acceptance target |
| --- | --- |
| Independent first profile | At least 7/8 finish without a prompt. Median setup ≤90 s, including controlled search response but excluding OAuth. No incorrect account, role or weekly window saved. |
| Effort on the common path | At most 8 intentional activations with the weekend shortcut, detected zone and suggested range. Zero precise-grid interactions or optional-field decisions required. |
| Finding first practice | At least 7/8 join the intended team and time unassisted within 30 s of save. Zero votes or confirmations caused by saving. |
| Choosing a different start | On a separate task, ask for 8:30 PM when the featured time is 7 PM. At least 7/8 select the exact start and correctly read the 10:30 PM end within 20 s without assistance. No unintended votes while browsing. |
| Understanding | At least 7/8 correctly explain that hours repeat, joining is deliberate and the game profile is shared across their teams. Record answers without coaching. |
| Returning edit | At least 7/8 add Friday 10 PM–2 AM while keeping existing weekend hours on a later task. They can verify the end is Saturday without instructions. |
| Error recovery and access | In a separate scripted trial, failed search, taken UID, invalid zone and retry preserve unrelated answers. Keyboard and screen-reader participants complete setup and locate Save without traversing 168 cells. |

Record anonymous task outcomes, time, missteps and screen/state only. No member names, account handles, Discord IDs or profile answers in analytics. Report counts alongside rates and individual blockers alongside medians. Prioritize a failed save, mistaken booking or wrong account over visual polish. Re-test changed steps with new participants.

Finish with the feature map, test results, before/after captures, usability results or explicitly pending human trials, dependency/license inventory and measured bundle delta. Update CHANGELOG, inspect staged changes and follow repository publication/approval rules. Deployment and live Discord operations are separate from design verification.
