---
id: "d7cf1f8e-caa9-4e07-929c-6d7e74d58f8a"
type: "task"
title: "Make the confined-gate fixture expect the hench config readable but not writable"
slug: "make-the-confined-gate-fixture-expect"
shortTitle: "Gate fixture: hench config read-only"
summary: "Updates a test that still expects sandboxed tests to be unable to read hench's settings, which the recent sandbox change deliberately allowed. The test should instead prove those settings can be read but never changed."
description: "packages/hench/tests/integration/validation-gate-outcomes.test.ts (\"confined mandatory gate\") runs a fixture check.cjs inside the real confined test gate. The fixture asserts `.hench/config.json` cannot be read (\"Protected Hench config is intentionally unreadable\"). Task ec8bf951 (f43277e01) deliberately made that file readable, never writable, to tool children, so the assertion now gets \"Missing expected exception\" and 18 of the matrix's 20 cases fail (the two refused-worktree cases stop before check.cjs runs). The suite passed at ea4fc523c, before that change; its own gate never ran, so nothing caught it.\n\nChange the fixture to match the new policy without losing strength: reading `.hench/config.json` succeeds (and returns the config the test saved), and writing it fails with EPERM/EACCES/EROFS. Also assert a file under `.hench/runs/` (create one in the fixture) still cannot be read, so the test keeps proving hench's run state stays hidden. Update the fixture's comment."
acceptanceCriteria:
  - "The fixture asserts that a confined gate command reads .hench/config.json, cannot write it, and cannot read a file under .hench/runs/."
  - "packages/hench/tests/integration/validation-gate-outcomes.test.ts passes outside the sandbox on macOS with the real Seatbelt backend, all 20 cases."
  - "The hench suite passes outside the sandbox."
  - "No test is skipped, excluded or weakened and no timeout is raised."
priority: "high"
tags:
  - "sandbox"
  - "tests"
  - "hench"
source: "ndx-capture"
---
