# React frontend

The React client uses the existing same-origin session, OAuth, and versioned API. Build and test it with Node 24:

```powershell
rtk proxy npm.cmd --prefix frontend ci
rtk proxy npm.cmd --prefix frontend test
rtk proxy npm.cmd --prefix frontend run build
```

For local integration, run an API configured with temporary data and the Discord gateway disabled. Set `FRONTEND_PORT` to an unused loopback port and `FRONTEND_API_ORIGIN` to the API's loopback HTTP origin, then run `rtk proxy npm.cmd --prefix frontend start`. The frontend serves its built files and forwards `/api/` and `/auth/` to that API. The configured API `PUBLIC_ORIGIN` must match the browser's origin for state-changing requests and OAuth callbacks. Do not run another bot connection for frontend testing.

For browser QA with synthetic accounts, build the app and run the fixture from `app/`.

```powershell
rtk proxy node tests/browser-fixture.ts 5281
```

In a second terminal at the repository root, run the React development server.

```powershell
rtk proxy npm.cmd --prefix frontend run dev -- --config tests/browser-fixture.config.ts
```

Open `http://localhost:5282/__fixture?as=player` to test the invite and new-player flow. Use `as=manager`, `as=returning`, `as=outsider` or `as=solo` for the other synthetic identities. Stop both processes after QA.

The canonical supervisor can optionally manage this frontend when `FRONTEND_ENABLED=true` is set in the app settings. `FRONTEND_PORT` defaults to 8103 and must differ from the API, sidecar, and internal wake ports. The API continues listening on `PORT`; `PUBLIC_ORIGIN` remains the public browser origin. Build both applications before starting the supervisor. Enabling the frontend does not change the production tunnel: switching that route requires a reviewed cutover and the existing owner approval.
