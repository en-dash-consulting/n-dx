---
id: "7fa4780d-6268-4df5-9715-1d94a1249945"
type: "change"
title: "Make the exited-command timeout test wait for its worker to start"
slug: "make-the-exited-command-timeout-test"
shortTitle: "Make the exited-command test wait for its worker"
summary: "One test gives a helper program a single second to start, so on a busy build machine it fails although nothing is broken. Making sure the helper really started first stops it from blocking unrelated work from merging."
intent: "`Tests (macOS)` failed on PR 1276 (CI run 52873302513, head 2230ced67), which does not touch this code: packages/llm-client/tests/integration/exec-exited-child-output-open-windows.test.ts, \"reports the kill as not complete, without claiming a signal\", at `expect(readPid()).not.toBe(null)`, after 1016 ms. The same test runs in the required Windows llm-client job.\n\nCause, reproduced on 444264922: exec gets a 1000 ms timeout. Inside it a parent node must start, spawn a second node, and that worker must write pid.txt and print \"tick 1\". Delaying the worker's start by 1200 ms gives the same failure every time. The code under test behaves correctly. Change b6d0a559 fixed this race in four other files and missed this one.\n\nDo, in that one test file only:\n- Use the existing `untilStarted` helper (packages/llm-client/tests/helpers/until-started.ts), as exec-exited-leader-tree-kill.test.ts in the same folder does. Windows [1000, 3000] ms, on every OS including Windows.\n- An attempt counts as started only when the worker recorded its pid and stdout contains \"tick 1\". Otherwise run once more, in a fresh directory. If the second attempt does not start either, the test fails on its existing \"not vacuous\" assertions.\n- Make every existing assertion against the attempt that counted. Keep them all: exitCode null, pid recorded, \"tick 1\" in stdout, treeKill `{ complete: false, exitedWithOutputOpen: true }`, and a warning that does not claim a signal.\n- Clean up every attempt's directory in afterEach, through the stop file (`stopHelpers`), never by signalling a recorded pid. A failure in one directory must not skip the others.\n- Keep the test's own vitest limit at 16 s. Skip nothing and use no vitest retry option.\n- Say in a short comment why the second window exists.\n\nLeave no delay hook or debug code in the test. No product source changes. Add one new patch changeset for @n-dx/llm-client starting \"Internal:\", because no user sees a difference; read .claude/skills/ndx-release-notes/SKILL.md first.\n\nTo check: temporarily make worker.js wait 1200 ms before its first line (for example `Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 1200)`), see the test pass on its second attempt, then remove the delay."
acceptanceCriteria:
  - "The test passes at normal speed and with the worker's start delayed by 1200 ms"
  - "A second attempt happens only when the worker had not recorded its pid and printed its first tick; a worker that never starts still fails the test"
  - "Every existing assertion is kept, the test is not skipped, and its 16 s limit is not raised"
  - "Cleanup covers every attempt's directory and signals no recorded pid"
  - "One patch changeset names @n-dx/llm-client; no file under a package's src changes"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "high"
discoveredFrom: {"item":"b6d0a559-4778-4761-a13c-92e4b2499340"}
tags:
  - "ci"
  - "tests"
source: "ndx-capture"
---
