---
id: "161eedd5-c8fc-45df-982c-477117442ab0"
type: "task"
title: "Move main's desktop preview workflow test, which runs bash, to the integration tier"
slug: "move-main-s-desktop-preview-workflow"
shortTitle: "Move the desktop preview workflow test to integration"
summary: "A test that came in from main runs real shell scripts, which the new unit-test rules forbid, so it fails there. Moving it unchanged to the integration tests keeps every check running and lets the test-health branch merge cleanly."
description: "Main's `tests/unit/desktop-preview-workflow.test.js` (from #1222, merged here in f2a5369a7) runs the desktop preview workflow's step scripts with `spawnSync(\"bash\", …)`. Under the unit-tier guard that is `spawns-process`, and the file has no register row, so the root unit tier fails 18 times with `UnitTierViolation`. The same decision as task f9554d25: move the whole file, unchanged, to `tests/integration/desktop-preview-workflow.test.js` (same depth, so `../helpers/github-workflow.js` and `ROOT` still resolve), and add no register row: `tests/unit-tier-register.md` lists only files that broke the rule when it was enforced, and only shrinks (TESTING.md#unit-tier-guard). Do not split the file or edit its tests. Update anything that names the old path (integration-coverage lists, suite selection, docs) only where a policy test requires it."
acceptanceCriteria:
  - "`tests/integration/desktop-preview-workflow.test.js` exists as a pure rename of the unit file (100% similarity); no test in it is changed, skipped or deleted and no timeout is raised"
  - "`tests/unit/desktop-preview-workflow.test.js` no longer exists, and `tests/unit-tier-register.md` gains no row"
  - "`node scripts/unit-tier-register.mjs record` reads 0 unregistered, 0 stale, 0 missing"
  - "The root suite, root policy tests, `tests/e2e/cli-dev.test.js` and `tests/integration/scheduler-startup.test.js` pass"
priority: "high"
tags:
  - "test-health"
  - "unit-tier"
---
