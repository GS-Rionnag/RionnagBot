# React migration

Superseded by [Constellation](../superpowers/specs/2026-12-01-constellation-design.md), which
carries out all of the earlier plan:

- [x] A versioned JSON API shared by the site's pages and the board.
- [x] A separately built React frontend on the same origin, so Discord sign-in and cookies work.
- [x] Every screen moved to React: invite and sign-in, Home, profile and hours, scrim board with
      manager actions, team settings, account and the platform owner page.
- [x] SvelteKit removed. The API is a plain Node server; the website, API and bot are separate
      supervised processes.
- [ ] Production cutover: described in [operations](../operations.md#moving-from-the-single-sveltekit-app)
      and waiting for the owner's approval.
- [ ] Live Discord sign-in through the popup, a human screen-reader pass and a physical-phone
      check of touch painting. Everything else was exercised in a real browser against synthetic
      data and a private copy of the existing team's data, with Discord stubbed.

The older Svelte-era research and visual studies in this folder are kept for history.
