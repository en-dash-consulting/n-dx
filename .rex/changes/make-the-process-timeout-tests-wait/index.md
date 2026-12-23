---
id: "b6d0a559-4778-4761-a13c-92e4b2499340"
type: "change"
title: "Make the process-timeout tests wait for their helper program to start"
slug: "make-the-process-timeout-tests-wait"
shortTitle: "Make the process-timeout tests wait for helper start"
summary: "Four sets of tests give a helper program only a moment to start before they stop it, so they fail on a slow Mac although nothing is broken. Making sure the helper really started first lets people trust the Mac check."
intent: "On a slow Intel Mac runner, `Tests (macOS)` failed because a helper program had not started before the command's short timeout fired: `expected null not to be null` on the helper's pid. Slowing every child node start by 700 ms reproduces the same failure in four files:\n\n- packages/llm-client/tests/integration/exec-exited-leader-tree-kill.test.ts (1000 ms window, up to two node starts in a row)\n- packages/llm-client/tests/integration/exec-timeout-tree-kill.test.ts (700 ms window on POSIX)\n- packages/hench/tests/integration/session-bounds-spawn.test.ts, \"the session time limit terminates the tree and marks the result timed out\" (300 ms window)\n- packages/hench/tests/integration/test-gate-kill-tree.test.ts (1500 ms window, three node starts in a row)\n\nAn attempt whose helper never started proves nothing about the kill, so it is inconclusive, not a failure. In each file, run the command with today's window first. Only if the helper processes had not all recorded that they started (and, where the test checks output or ticks, produced the first one), run it once more with a wider window, in a fresh directory or with fresh pid files. Then make every existing assertion against the conclusive attempt. If the second attempt does not start either, the test fails on the existing \"not vacuous\" assertion. A helper that started but survived the kill must fail at once and never cause a second attempt.\n\nRules: keep every existing assertion, and build any that name the window (`timeoutMs`, \"did not finish within 2s\", the duration bounds) from the window the conclusive attempt used, so the bounds stay as discriminating as now. Do not raise any test's own vitest limit: choose the second window so that both windows, plus the kill's waits and the observation time, fit in the limit the test already has. Leave Windows behaviour unchanged. Clean up every process from both attempts, including a detached helper that starts late: give the helpers a bounded lifetime so none can outlive the suite. Skip nothing and use no vitest retry option. Prefer one small helper per package only where two files share it.\n\nAlso in packages/llm-client/tests/integration/vendor-session.test.ts, \"invalidates identity when credentials, config or child environment change\" starts about two dozen programs one after another and took 3.3 s of its 5 s limit on the Intel runner. Split it into separate tests (credentials; config; child environment and project config) that keep every assertion between them, so each uses a fraction of the limit.\n\nAdd one changeset, patch, for @n-dx/llm-client and @n-dx/hench, starting \"Internal:\" because no user sees a difference. Read .claude/skills/ndx-release-notes/SKILL.md first. No product source changes."
acceptanceCriteria:
  - "The four files pass at normal speed and with every child node start delayed by 700 ms"
  - "A second attempt happens only when a helper had not started; a helper that survives the kill still fails the test on the first attempt"
  - "Every existing assertion is kept, no test is skipped, and no vitest time limit is raised"
  - "The vendor-session identity test is split so that every original assertion remains"
  - "One patch changeset names @n-dx/llm-client and @n-dx/hench; no file under a package's src changes"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "high"
discoveredFrom: {"item":"983b42e5-ed53-4bb8-92fd-9c01910b3aaa"}
tags:
  - "ci"
  - "macos"
  - "tests"
source: "conversation"
---
