---
id: "82b9c301-02a1-4fc1-941c-1cf8b70909e4"
type: "change"
title: "Main's Windows test legs: processes that outlive their kill"
slug: "main-s-windows-test-legs-processes"
shortTitle: "Windows processes outliving their kill"
summary: "Three Windows tests on main failed once each because a process lived past the point it should have been stopped. This fixes the real Windows bug behind one of them, and makes the other two tests check the right thing and explain themselves when they fail."
intent: "Diagnosis of main's six red CI runs (2026-12-16). Full note: side-session-notes/local_d1d4db95-…/main-windows-ci-diagnosis-2026-12-16.md.\n\nThree runs (49602925266, 49584122050, 49560984796) had no Windows failure: macOS jobs never got a runner (GitHub capacity). Out of scope here.\n\nThe other three are distinct Windows tests, each passing in the other 7 runs examined:\n- 49630583467: hench tests/unit/tools/shell.test.ts \"handles command timeout\" (EBUSY; usual ~600ms, failed at 6.1s). Real bug: taskkill /T snapshots the tree then kills it; a child the shell creates in between survives, and terminateWindowsTree never looks again. Reproduced on macOS by forcing platform win32 with a snapshot-then-kill stand-in for taskkill.\n- 49707377682: web routes-run-commands.test.ts lifecycle (running stayed true ~10.7s, then EBUSY). Cause not determined: the test discards status on failure, and its afterEach (resetRunCommandJobs) drops the slot without stopping the child.\n- 49813552658: web tests/integration/manual-dashboard-cleanup.test.ts \"termination API fails: false\" (vendor still \"alive\" after 10s). Most likely PID reuse: alive() treats any error but ESRCH (EPERM included) as alive, and the finally SIGKILLs by bare PID.\n\nOverlap: #1209 (process-tree reporting) and #1207 (Test health A) fix none of these. Task 1 is #1209's \"option 2b\" Windows orphan cleanup and lands after #1209. Task 3 builds on #1207, which renames routes-run-commands.test.ts into tests/integration/server/.\n\nRules for every task: never skip, weaken or delete a test, never raise a timeout."
acceptanceCriteria:
  - "The three Windows failures from runs 49630583467, 49707377682 and 49813552658 each have a fix or, where the cause is undetermined, diagnostics that name it on the next occurrence"
  - "No test is skipped, weakened or deleted, and no timeout is raised"
touches:
  - "8abe3c45-9434-4862-aeee-0f56f107d130"
priority: "high"
tags:
  - "windows"
  - "ci"
  - "process-tree"
  - "flaky-test"
source: "Diagnosed 2026-12-16 in session main-windows-ci from main CI runs 49813552658, 49707377682, 49630583467; approved by the user (\"Add all three\")."
---
