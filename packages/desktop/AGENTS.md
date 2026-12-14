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

## Commands

- `pnpm --filter @n-dx/desktop build | typecheck | test`
- `pnpm desktop` (root) builds, ensures the Electron binary, and launches.
