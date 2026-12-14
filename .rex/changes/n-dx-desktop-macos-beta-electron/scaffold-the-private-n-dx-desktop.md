---
id: "3e98b145-7570-4af8-8e2d-9123d19912cd"
type: "task"
title: "Scaffold the private @n-dx/desktop workspace package"
slug: "scaffold-the-private-n-dx-desktop"
summary: "Create an empty, private desktop package so the Electron app has a home in the repository without becoming part of the normal n-dx install."
description: "Create `packages/desktop/` as a private workspace package named `@n-dx/desktop` (`\"private\": true`, `\"type\": \"module\"`, no `bin`, never a dependency of any other package). It is the home of the n-dx Desktop macOS beta (see the parent change).\n\nScope of this task is the skeleton only:\n- `package.json`: `electron` pinned to exactly `45.7.0` as a devDependency (published 2026-12-09, satisfies pnpm `minimumReleaseAge`), plus `typescript`/`vitest`/`@types/node` at the versions sibling packages already use (check `packages/web/package.json`; `scripts/check-dependency-drift.mjs` must pass). Scripts: `build` (tsc), `typecheck`, `test` (vitest run), `dev` (build then launch electron on `dist/main.js`). Do NOT add electron to any `onlyBuiltDependencies`/`allowBuilds` list: pnpm 10 then never downloads the Electron binary during an ordinary `pnpm install` or CI. Instead add `scripts/ensure-electron.mjs`, run by `dev` before launch, that runs electron's own `install.js` only when `require('electron')`'s binary path is missing.\n- `tsconfig.json` following sibling packages (strict, NodeNext). `src/` with a placeholder `main.ts` exporting nothing heavy is fine; real code comes in the next task.\n- `AGENTS.md` (package guidance: what the package is, that it talks to the hub only over HTTP like the orchestration tier, never imports other @n-dx packages at runtime, Electron stays out of the CLI path, security rules for the renderer) and `CLAUDE.md` containing only the `@AGENTS.md` import line, as `tests/e2e/instruction-alignment.test.js` requires.\n- A root `package.json` script `\"desktop\": \"pnpm --filter @n-dx/desktop dev\"`.\n- Make every root policy test that enumerates `packages/*` accept the new package: run `node_modules/.bin/vitest run tests/e2e/instruction-alignment.test.js tests/e2e/agents-md-size-budget.test.js tests/e2e/architecture-policy.test.js tests/e2e/domain-isolation.test.js` and any other root test that globs packages (grep `tests/` for `readdirSync(.*packages`). Fix by declaring the package correctly, never by weakening a test. If a policy needs a new tier/category entry for a private app package, add it deliberately with a one-line reason.\n\nYou cannot run `pnpm install` in this session; the operator will update `pnpm-lock.yaml` after this task. Do not hand-edit the lockfile. Do not write a changeset for a private package unless the changeset config requires it."
acceptanceCriteria:
  - "packages/desktop/package.json declares private @n-dx/desktop with electron 45.7.0 as a devDependency and build/typecheck/test/dev scripts"
  - "No other package depends on @n-dx/desktop and electron is not in any build-script allowlist"
  - "packages/desktop/AGENTS.md exists and CLAUDE.md is the one-line @AGENTS.md import"
  - "Root e2e policy tests that enumerate packages pass with the new package present"
  - "Root package.json has a desktop script"
priority: "high"
run: {"tier":"light","models":{"claude":"claude-sonnet-5-5"}}
tags:
  - "desktop"
---
