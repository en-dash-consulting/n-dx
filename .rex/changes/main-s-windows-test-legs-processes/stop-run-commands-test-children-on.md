---
id: "04c0dc00-68a7-452f-a07d-6991d1e3def7"
type: "task"
title: "Stop run-commands test children on reset and report why a run did not finish"
slug: "stop-run-commands-test-children-on"
shortTitle: "Run-commands tests: stop children, report status"
summary: "A dashboard test that runs a small script once waited far too long on Windows, and its cleanup then left the script running. This makes cleanup stop anything still running and makes the test say what it saw, so the next failure explains itself."
description: "Addresses packages/web routes-run-commands.test.ts \"lifecycle > runs a command to completion and reports its output\" (main run 49707377682: status.running still true after about 10.7s at line 179, then EBUSY rmdir run-cmd-routes-* in afterEach). Usual duration is 0.65–3.6s.\n\nRoot cause not determined; this task does not claim to fix it. Two defects found:\n1. afterEach calls resetRunCommandJobs(), which only does runSlots.clear(). It never stops the child, so any lifecycle failure leaves the cmd.exe → python tree alive, and that becomes the second EBUSY error. The product already has shutdownRunCommands(), which tree-kills.\n2. When the poll runs out, the test throws away the job status (output, error), so the logs cannot say why.\n\nFix: resetRunCommandJobs (or the afterEach) stops each running child through the product's tree kill and waits for its exit before clearing. When the lifecycle poll runs out, the test fails with the job's label, output tail, error, elapsed time and child PID.\n\nSequencing: #1207 renames this file to packages/web/tests/integration/server/routes-run-commands.test.ts. Base this work on #1207's branch or wait for it to merge."
acceptanceCriteria:
  - "Resetting run-command jobs between tests stops any running child through the product's tree kill and waits for it to exit"
  - "A failed lifecycle test leaves no child behind and produces no second EBUSY error"
  - "When the lifecycle poll runs out, the failure message carries the job status: label, output tail, error, elapsed time and child PID"
  - "Fail-first: a test starts a detected long-running command, calls the reset, and expects the child's own exit event; it never fires before the fix"
  - "No assertion is removed or loosened and no timeout or poll budget is raised"
  - "Built on #1207's rename (tests/integration/server/routes-run-commands.test.ts), not on the old path"
priority: "medium"
tags:
  - "windows"
  - "web"
  - "flaky-test"
---
