---
id: "fb31b30e-12f0-4d30-81ed-94b4528c476d"
type: "task"
title: "Stop the intermittent \"FileHandle closed during GC\" failure in the hench suite"
slug: "stop-the-intermittent-filehandle"
shortTitle: "Stop the intermittent hench FileHandle GC failure"
summary: "The hench test suite sometimes ends with an unhandled error even though every test passes, and the error is blamed on a different test each time. This finds the test that leaves a file open and closes it, so a green suite stays green."
description: "The hench suite intermittently reports an unhandled `ERR_INVALID_STATE` \"FileHandle closed during GC\" with all 6,349 tests passing.\n\nThe error surfaces when the garbage collector runs, so the file blamed is whichever test was running then, not the one that leaked. Three files have been blamed so far: `shared-lifecycle-log-fallback.test.ts` and `php-guards-finalize.test.ts` (on the Test health A split branch) and `codex-cli-adapter.test.ts` (on the tests map branch), including on a commit that does not touch the shared setup file.\n\nLead, not confirmed: the `node:fs/promises` mock in `shared-lifecycle-log-fallback.test.ts` replaces `handle.createWriteStream` and never closes the real FileHandle.\n\nIt is intermittent: hench has run clean on the same branches. Accepted by the user as a known exception when the five host-dependent test fixes were closed (2026-12-14), with the fix assigned here."
acceptanceCriteria:
  - "The leaking FileHandle is identified with evidence that does not depend on which file the error was blamed on, for example a run with forced garbage collection after each test file"
  - "The test that opens the handle closes it, and the fix is in the test or its mock unless the leak is shown to be in hench's own code"
  - "Twenty consecutive hench suite runs with forced garbage collection end with no unhandled error"
  - "If the leak is in product code, that fix carries its own patch changeset for @n-dx/hench"
priority: "medium"
tags:
  - "testing"
  - "hench"
  - "flake-resistance"
source: "ndx-capture"
---
