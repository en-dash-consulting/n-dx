---
id: "c22127fb-7eae-4410-afa2-f9df0a2b0ef4"
type: "change"
title: "Stop web test files leaving a fake setInterval behind for later files"
slug: "stop-web-test-files-leaving-a-fake"
shortTitle: "Stop tests leaking a fake timer"
summary: "One dashboard test leaves a broken timer behind, and tests that run after it can get stuck and fail for no real reason. Fixing it, and adding a check that catches it next time, stops unrelated pull requests being blocked."
intent: "Test-only. `packages/web/tests/integration/hub-update-restart.test.ts` got stuck at \"waiting for quiet\" in CI jobs 163781478000, 163571463711 and 158039153242. The hub is not at fault: `packages/web/tests/unit/viewer/tick-timer.test.ts` leaves the worker's global `setInterval` bound to a dead fake clock, and the hub's held-loop sweep is a `setInterval`, so `pausedRuns` never reaches 0. This change stops the leak and adds a check that names it. Separate from #1265 (diagnostics in the hub test) and #1271 (`sidecars.ts`)."
acceptanceCriteria:
  - "No web test file leaves a fake or spied setInterval behind for the next file in its worker"
  - "A web test file that starts with a setInterval that is not the real one fails at once, with a message that names the problem"
  - "No test is skipped, weakened or deleted, and no timeout is raised"
  - "No file under any src/ directory changes"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "high"
discoveredFrom: {"item":"f602f2f1-ee1f-4f6c-8fee-5762c460bcf6"}
tags:
  - "web"
  - "flaky-test"
  - "ci"
source: "ndx-capture"
---
