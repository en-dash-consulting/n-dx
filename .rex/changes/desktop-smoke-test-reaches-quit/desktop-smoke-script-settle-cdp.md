---
id: "ee1c6459-2aaf-4b7c-bed2-fd6587de2744"
type: "task"
title: "Desktop smoke script: settle CDP requests when the socket closes so quit, relaunch and teardown run"
slug: "desktop-smoke-script-settle-cdp"
shortTitle: "Smoke script: fix hang at app quit"
summary: "The desktop smoke test passes every check up to closing the app, then stops silently and leaves the sample hub running. This fixes the hang so the quit, relaunch and cleanup steps actually run."
description: "Operator ran `pnpm --filter @n-dx/desktop smoke` (4f23937b9) outside the sandbox. Steps 01–09 passed and wrote screenshots, then Node exited with code 13 and printed \"Warning: Detected unsettled top-level await at …desktop.smoke.mjs:473\". The `finally { teardown() }` in `main()` never ran, so the fixture hub was left running and the operator had to run `down` by hand. The app itself had exited.\n\nCause: `App.quit()` awaits `browser.send(\"Browser.close\")`. Electron closes the browser websocket before it answers, and `Cdp` (tests/smoke/desktop.smoke.mjs ~line 90–125) never settles `#pending` entries on socket close or error. The promise stays pending, the `.catch` never fires, and with the child unref'd and no timer pending the event loop drains.\n\nFix, smallest that works:\n- In `Cdp`, on websocket `close` and `error`, reject every pending request with an error naming its method, then clear the map.\n- In `quit()`, do not wait for `Browser.close`'s reply: fire it, then race `this.exited` against a 15 s timeout as today. The `sleep` timer keeps the loop alive.\n- Add a safety net so `teardown()` runs on any exit path: `process.on(\"exit\", teardown)` (teardown is sync). Keep the SIGINT/SIGTERM handlers.\n- Keep everything else. No new dependencies.\n\nVerify: `node --check`, desktop typecheck/test, and root policy tests (architecture-policy, instruction-alignment, layout-literal-policy). You cannot open a GUI from the hench sandbox, so do not claim the smoke passed; the operator will rerun it."
acceptanceCriteria:
  - "A CDP request still pending when its socket closes or errors is rejected, not left pending"
  - "App.quit() no longer waits on Browser.close's reply; it waits for the child's exit with the existing 15 s timeout"
  - "The fixture is torn down on every exit path, including an unexpected drain of the event loop"
  - "Operator rerun of pnpm --filter @n-dx/desktop smoke reaches the quit, survival, relaunch and teardown steps"
priority: "high"
run: {"tier":"light","models":{"claude":"claude-sonnet-5-5"},"contextNotes":"Single-file fix in packages/desktop/tests/smoke/desktop.smoke.mjs. Runs use --skip-test-gate (hench sandbox cannot run git in this Claude worktree; PR #1185). Never touch port 3117 or ~/.ndx."}
tags:
  - "desktop"
  - "testing"
---
