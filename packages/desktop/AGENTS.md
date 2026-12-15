# @n-dx/desktop

n-dx Desktop macOS beta: a thin Electron shell around the hub-served dashboard.
Private workspace package (`"private": true`, no `bin`, never published).

## Boundaries

- **Never a dependency.** No other package lists `@n-dx/desktop`, and `core`
  and the CLI install path never load it. Electron stays out of the CLI path.
- **HTTP only.** It talks to the per-user hub (default port 3117,
  `$NDX_HOME/auth.token`) over HTTP, like the orchestration tier. It never
  imports another `@n-dx/*` package at runtime; a type or constant it needs is
  re-declared here or read from the hub's API.
- **Not a second scheduler or PRD store.** Execution, mutation and approval
  controls stay in the project dashboard it hosts. Quitting or restarting the
  app must leave the hub, project servers, MCP sessions and agent runs running.

## Electron binary

`electron` is pinned exactly (`45.7.0`) as a devDependency and is **not** in any
pnpm `onlyBuiltDependencies` / `allowBuilds` list, so `pnpm install` and CI
never download the binary. `pnpm dev` runs `scripts/ensure-electron.mjs`, which
runs electron's own `install.js` only when the binary is missing. Do not add
electron to a build-script allowlist.

## Renderer security rules

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true` on every
  web contents; no remote module.
- The preload exposes a minimal, typed, allow-listed API through
  `contextBridge`; never expose `ipcRenderer` or the auth token.
- The token is read in the main process only. The renderer receives a
  single-use nonce URL, never the token.
- Navigation and `window.open` are limited to the hub origin; anything else
  opens in the system browser.

## Hub contract

- Find the hub as core does: `hub.pid` in the per-user dir (`src/main/home.ts`,
  a twin of `resolveNdxHome`) names pid and port. The token goes only to that
  port while the pid is alive and ours, and health must answer with that pid.
- Use only GETs, `POST /api/auth/nonce` (one per top-level dashboard load) and
  `POST /api/hub/projects`. Never a stop, delete or handover route, never
  `--replace-hub`: the app must not be why a live hub restarts.
- No hub and an explicit `--project`: spawn `ndx start <dir>` detached.
  `src/main/hub-launch.ts` is the **only** module that may import
  `node:child_process` (`packages/core/child-process-allowlist.json`); keep it so.
- Registering a checkout derives its id with `src/main/project-id.ts`, a twin of
  core's `deriveProjectId`/`resolveRepo` that reads `.git` instead of running git.
  It is on the layout-literal policy's allow-list for its rex-dir lookup.
- Worktrees come from `/p/<id>/api/workspaces` (keys, cheap), addressed as
  `/p/<id>/w/<key>/` by key, never branch.
- The global monitor (`src/main/monitor.ts`, model in `src/shared/monitor-model.ts`)
  reads `GET /api/hub/queue` and one anchor-addressed `GET /p/<id>/api/live`
  per healthy project — it covers every worktree, so never fetch per worktree.
  Runs are keyed by project + run id; queued requests come from the hub queue
  only. It is read-only: a row opens `runView()` in the project's dashboard.
- Never log the token, a nonce or a URL carrying one; log error codes.

## Layout

`src/shared/` holds pure modules for main, renderer and tests (addresses,
navigation guard, sidebar model, IPC contract, geometry). `src/main/` is the
Node side, `src/preload/*.cts` the sandboxed preloads (CommonJS, may require
only `electron`, so they restate channel names, held by a parity test), and
`src/renderer/` the shell page. `scripts/copy-assets.mjs` copies the
dashboard's `tokens.css` at build time; shell styles use only those tokens.

## Commands

- `pnpm --filter @n-dx/desktop build | typecheck | test`
- `pnpm desktop` (root) builds, ensures the Electron binary, and launches.
  Flags after `--`: `--project <dir>`, `--hub-port <n>`; env `NDX_BIN`,
  `NDX_DESKTOP_PROJECT`, `NDX_DESKTOP_HUB_PORT`. Smoke-test with a temporary
  `NDX_HOME` and another port, never the live hub on 3117.
- `pnpm desktop:fixture up|down [--dir <tmp>] [--port <n>]` (root) builds and
  tears down an isolated hub with two repos, a worktree and simulated runs; see
  `README.md`. Needs the built core CLI. It is a `child_process` user, so it is
  allowlisted like the others.
