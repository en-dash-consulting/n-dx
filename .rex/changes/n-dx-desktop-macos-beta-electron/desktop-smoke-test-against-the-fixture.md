---
id: "5b188528-4f04-4813-8069-c809e73cc5a2"
type: "task"
title: "Desktop smoke test against the fixture hub and beta launch documentation"
slug: "desktop-smoke-test-against-the-fixture"
shortTitle: "Desktop smoke test on fixture hub, beta launch docs"
summary: "An automated check that launches the real desktop window against the sample hub, plus clear instructions for starting, stopping and trying the beta on your own repositories."
description: "Close out the desktop beta.\n\n1. **Smoke test** `packages/desktop/tests/smoke/desktop.smoke.mjs` (script, not part of the default vitest run or CI, invoked by `pnpm --filter @n-dx/desktop smoke`): brings up the fixture workspace, launches the built app with Playwright's `_electron` API (playwright is already a devDependency of @n-dx/web; add it to desktop at the same version if needed, no new version), and asserts: dashboard view reaches Work → Now signed in (no sign-in notice), sidebar lists alpha, beta and gamma (gamma unavailable), alpha expands to show `feat/queue`, selecting it loads `/p/<alpha>/w/<key>/work`, All runs shows the running/stale/failed fixture runs with correct grouping and no duplicates, clicking a run lands on `live/task/<taskId>?run=<runId>` and Back returns to All runs with the same grouping, sidebar collapse widens the dashboard view, theme toggle in the dashboard flips the shell theme. Closing the app must leave the fixture hub's pid and the fixture sleepers alive (assert with `process.kill(pid, 0)`), then relaunch and confirm it reconnects. Save screenshots of each step to `packages/desktop/smoke-output/` (gitignored). Always tear the fixture down, also on failure.\n2. **Docs**: `packages/desktop/README.md` — what the beta is, requirements (macOS, Node ≥22, pnpm 10, a built checkout), exact install/build/launch/stop/relaunch commands (`pnpm install`, `pnpm build`, `pnpm desktop`, `pnpm desktop -- --project <dir>`, how the Electron binary is fetched on first launch), how to try it on two of your own repositories (`ndx start <repoA>`, `ndx start <repoB>`, then launch), the fixture workflow, a five-minute manual test, security model (token in main only, sandboxed renderers, navigation guard, hub left running on quit), and known limitations (no signing/notarisation/auto-update/packaging, macOS only, polling not push, read-only monitor). Link it from the root README's command/tooling section in one line and from `docs/` only if there is a natural place.\n3. Changeset: only if a published package changed in this change (check `git diff main --stat`); private @n-dx/desktop needs none unless the changeset config says otherwise. Follow `.claude/skills/ndx-release-notes/SKILL.md` if one is needed.\n4. Run the required root checks per TESTING.md (`tests/e2e/cli-dev.test.js`, `tests/integration/scheduler-startup.test.js`) after rebuilding affected packages, plus the desktop package's typecheck/test, and the smoke script. Report pre-existing failures separately via append_log."
acceptanceCriteria:
  - "pnpm --filter @n-dx/desktop smoke launches the real Electron window against the fixture and passes the listed assertions, leaving hub and fixture processes alive across app close and reconnecting on relaunch"
  - "Smoke screenshots are written to a gitignored folder and the fixture is always torn down"
  - "packages/desktop/README.md gives exact install, build, launch, stop and relaunch commands, a two-repository walkthrough, a five-minute manual test and limitations"
  - "Required root tests and the desktop package checks pass or pre-existing failures are logged separately"
priority: "medium"
run: {"tier":"standard","models":{"claude":"claude-sonnet-5-5"}}
tags:
  - "desktop"
  - "testing"
  - "docs"
blockedBy:
  - "2ee216ed-3ed9-4639-8ed0-10f873a9c6d8"
---
