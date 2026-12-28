---
id: "e7831c97-cf8f-4180-8803-166ab410978f"
type: "task"
title: "Retry temp-folder removal in tests that start processes"
slug: "retry-temp-folder-removal-in-tests"
summary: "On Windows a test can fail while tidying up because a program it started has not let go of its folder yet. Using our existing retrying cleanup prevents those false failures."
description: "7 failed Windows CI jobs could not remove a temp directory (EBUSY). 4 were hub-adopted-pid-guard, fixed by 76d712968, which waits for the test's processes to exit and then retries. The other 3 were packages/web/tests/integration/branch-health-conflicts.test.ts, one of them with branch-health-collect.test.ts too; both still use a bare rmSync in cleanup. In at least the first, the directory may be busy because the test timed out with git still running, so wait for processes to exit first and use the retry as a backstop.\n\nAbout 48 of 1,540 recursive removals in tests retry. Three helpers already do: removeTempDir (packages/web/tests/helpers/temp-dir.ts), removeTmpDir (tests/e2e/e2e-helpers.js) and cleanupProjectDir (packages/hench/tests/helpers/index.ts). They differ: the web one downgrades a final failure on Windows to a warning, the other two throw. Settle on one behaviour and reuse it.\n\nConvert only test files that start processes, beginning with those two; the rest have no handle to wait for. A policy test keeps new ones from using a bare recursive removal."
acceptanceCriteria:
  - "branch-health-conflicts and branch-health-collect wait for the processes they started to exit before removing their directories"
  - "Every test file that starts a process and removes a temp directory uses a retrying helper"
  - "The helpers share one retry budget and one rule for what happens when retries run out"
  - "A policy test fails when a test file that starts a process adds a bare recursive removal"
  - "Test files that start no process are left unchanged"
priority: "medium"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
