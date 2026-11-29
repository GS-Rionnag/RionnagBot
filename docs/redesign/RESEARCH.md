# Research and creative decision

The useful analogue for a Marvel Rivals profile is a recurring practice schedule. A player supplies a name opponents and teammates can recognize, a position they can fill and the hours they can usually play. The interface should answer “What can I play next?” the moment the profile becomes usable.

## Patterns studied in their original context

| Source | Observation | RIONNAG decision |
| --- | --- | --- |
| [Discord Community Onboarding](https://support.discord.com/hc/en-us/articles/11074987197975-Community-Onboarding-FAQ) | A few questions personalize a member's experience, with a stable place to revise answers later. | Join the team once, ask game questions once per game, and give “Profile” a permanent home. Explain that a play role differs from the Discord membership tier. |
| [GOV.UK question pages](https://design-system.service.gov.uk/patterns/question-pages/) | The question is the heading. Back preserves answers. Group related inputs and request optional information only when useful. | Three focused decisions. Keep game account selection and identity confirmation together. Keep the time zone attached to the hours it qualifies. |
| [Google Calendar working hours](https://support.google.com/calendar/answer/7638168?hl=en) | A recurring schedule can be expressed as days plus hours, with multiple periods for split shifts. Suggestions remain editable. | Use day/range editing on phones, with another range for split evenings. A proposed time has zero effect until the player chooses a day. |
| [WCAG drag alternatives](https://www.w3.org/WAI/WCAG22/Understanding/dragging-movements.html) and [focus visibility](https://www.w3.org/WAI/WCAG22/Understanding/focus-not-obscured-minimum.html) | Both precision gestures and persistent UI can obstruct tasks. | Build the entire schedule with native checkboxes and selects. Keep the mobile Save action in flow, following the summary. Test with the keyboard and an open software keyboard. |
| [Motion for React](https://motion.dev/docs/react) and [React Three Fiber](https://r3f.docs.pmnd.rs/getting-started/introduction) | Layout transitions can explain change. WebGL adds a separate scene, rendering and interaction model. | Animate only the changed schedule mark. A text schedule already communicates all the relevant dimensions. Reserve the device's rendering budget for input and the board. |

Sources were inspected through the in-app browser. These precedents suggest patterns. They do not measure how RIONNAG players will behave. The study in [Implementation](IMPLEMENTATION.md) tests that inference.

## Three different starting points

| Dimension | Match Sheet | Choose a scrim first | Conversation with the captain |
| --- | --- | --- | --- |
| First decision | “Which account is yours?” with the inviting team in view. Build a reusable player sheet. | Browse a chronological team timetable and tap a desirable session. Setup opens in the context of that time. | Answer account, position and schedule prompts in a conversational sequence. |
| Composition and visual identity | Cream paper, condensed sports lettering, ruled rows and small time marks. Editing and reading share the same sheet. | Dark arena departure board with date rail, large times and role vacancies. The schedule is the home screen. | Wide type and generous negative space, one question and a running transcript. A compact roster slip is the receipt. |
| First-time usability | Three bounded decisions. Recurrence stays explicit. Main risk is interpreting sample hours as actual selections. | Excellent motivation when a desirable time exists. A single time can be mistaken for weekly availability or a booking. Empty teams have a weak first screen. | Relaxed pace and plain prompts. Corrections and comparing several days require skipping through a transcript. |
| Creative opportunity | A typographic match sheet gradually fills with real choices. The same visual grammar carries into the team's lineup. | Strongest spectacle, especially as positions fill. Easily becomes an oppressive wall of empty slots. | Strongest personal tone. A simulated person risks promising advice or automation the service cannot provide. |
| Accessibility | Ordinary headings, fieldsets and lists. Each change has a short text equivalent. | Navigating dense dates, status and role counts needs grouping and robust deep links. | A transcript with live announcements and moving focus needs careful sequencing, especially for corrections. |
| Performance | Mostly HTML and CSS. A small derived weekly preview handles 168 possible hours. | More team data needed early. Long mobile lists and stale candidate starts increase rendering and recovery work. | Light DOM is feasible. A deterministic prompt controller is enough. Generative chat would add latency and nondeterminism. |
| Build complexity | Moderate, mostly wizard state, reversible range editing and context-aware redirects. Existing board and profile actions fit. | High. Preserve a selected scrim across invite, profile, elapsed time and concurrent roster changes. | Moderate to high. Branching, re-entry, transcript editing and assistive feedback add another UI state model. |
| Verdict | **Select.** Makes the hardest input visible and editable while pointing toward a real practice time. | Keep the contextual return to team times and the chronological list on the team page. | Keep question-led headings and concise language. |

**The deciding case.** A new Strategist joins a team with no votes yet and can play Friday night past midnight. Match Sheet provides a complete, meaningful first visit. The schedule-first concept has no social signal to guide a choice. The conversational concept needs more turns to correct the midnight boundary. For experienced members we keep a direct editor, so they can update Friday without repeating their first visit.

## Design methods and tradeoffs

All ten preparation skills appear in the session catalog. Frontend App Builder and Frontend Design informed the whole-screen concept, deliberate typography and repeatable composition. Impeccable's shape and critique references guided the first-time-player and keyboard-user walkthroughs. The UI UX Pro Max local design-system search for esports scheduling suggested immersive 3D. Its more targeted error-summary search recommended a focusable summary, retained answers and validation after an attempted action. We adopted the form guidance and chose a flat schedule that works on a phone. Web Design Guidelines informed the target-size, focus and responsive audit. Svelte Code Writer and Core Best Practices informed the component/state review. Playwright Interactive requires a JS REPL absent from the session, so browser evidence came from the in-app browser.

The [visual concept](visuals/match-sheet-concept.png) establishes composition and tone. The [responsive studies](visuals/studies.html) and [design specifications](DESIGN.md) define the intended mobile layout and exact control behavior. Library-specific evidence and adoption decisions are in [Architecture](ARCHITECTURE.md).
