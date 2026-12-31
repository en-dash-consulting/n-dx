---
id: "e7831c97-cf8f-4180-8803-166ab410978f"
type: "task"
title: "Retry temp-folder removal in tests that start processes"
slug: "retry-temp-folder-removal-in-tests"
summary: "On Windows a test can fail while tidying up because a program it started has not let go of its folder yet. Using our existing retrying cleanup prevents those false failures."
description: "7 failed Windows CI jobs could not remove a temp directory (EBUSY). 4 were hub-adopted-pid-guard, fixed by 76d712968. The other 3 (jobs 143672056910, 150237229619, 154640775977) were packages/web/tests/integration/branch-health-conflicts.test.ts and branch-health-collect.test.ts. In each, the test had just timed out: vitest moves on to afterEach while the test body is still running git, and a bare rmSync then meets a busy directory.\n\n1. Those two files: afterEach waits for the commands the test started before it removes anything. collectBranchHealth takes an `exec` option, so track the commands through it, refuse new ones once teardown begins, and await what is in flight. The retrying removal is the backstop.\n\n2. One shared helper. Three exist and differ: removeTempDir (packages/web/tests/helpers/temp-dir.ts) warns on Windows when retries run out; removeTmpDir (tests/e2e/e2e-helpers.js) and cleanupProjectDir (packages/hench/tests/helpers/index.ts) throw. Put one implementation in the root tests/ directory, where package tests already import tests/hermetic-harness.mjs, with an async and a sync form. Budget: 10 retries, 100 ms apart. When retries run out: throw on POSIX, warn on Windows naming the path and the error, for the reason temp-dir.ts gives. The three existing names stay and delegate to it.\n\n3. Convert the test files that start a process, directly or through a helper, and remove a directory recursively without retries: about 250 files and 450 calls. Do it with a script, not by hand, and do not commit the script. Leave files that start no process unchanged, and leave a removal alone when the removal itself is what the test checks. Do not reformat or otherwise edit the files.\n\n4. A policy test beside the other root policy tests fails when a test file that starts a process has a recursive removal that neither retries nor goes through the helper, and names the file and line. An exception needs a reason written in the test.\n\nTest-only changes under packages/ still need a patch changeset (scoped names); read .claude/skills/ndx-release-notes/SKILL.md first."
acceptanceCriteria:
  - "branch-health-conflicts and branch-health-collect wait for the processes they started to exit before removing their directories"
  - "In those two files the beforeEach and afterEach hooks get the same BUDGET_MULTIPLIER limit as the tests (TEST_TIMEOUT_MS), because they run as much git and still have the suite's 30 s"
  - "Every test file that starts a process and removes a temp directory uses a retrying helper"
  - "The helpers share one retry budget and one rule for what happens when retries run out"
  - "A policy test fails when a test file that starts a process adds a bare recursive removal"
  - "Test files that start no process are left unchanged"
priority: "medium"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
