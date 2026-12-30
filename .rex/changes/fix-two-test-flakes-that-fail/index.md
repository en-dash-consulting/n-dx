---
id: "9d71738c-603e-494a-bedf-64d27641c62b"
type: "change"
title: "Fix two test flakes that fail unrelated pull requests"
slug: "fix-two-test-flakes-that-fail"
summary: "Two tests sometimes fail on slow CI machines and block unrelated work. Neither affects users of n-dx."
intent: "Test-only. Change no product code.\n\n1. packages/llm-client/tests/integration/vendor-session.test.ts, 'rejects invalid child identity: parent'. When the forked id equals the parent's, vendor-session.ts starts terminateProcessTree without awaiting it. The fake Codex from forkBinary('parent') exits by itself, so the turn settles and the file ends while that kill is still reading the process table. Files share a worker, and on loaded Linux the /proc read times out and falls back to spawning ps during the next file, where the unit-tier guard fails an innocent unit test (seen: provider-session.test.ts, UnitTierViolation spawn(ps -A ...)). Confirmed by instrumenting terminateProcessTree. Fix: in forkBinary's 'parent' mode only, make the fake keep running after it prints its thread id (setInterval, as the HANG branch of fakeScript does) so the turn can only settle once the session's own kill has stopped it. Add a short comment with the reason. The 'missing' mode must still exit by itself, since no kill starts there. Do not use @vitest-isolate and do not register anything in unit-tier-register.md.\n\n2. tests/e2e/cli-child-cleanup.test.js, readPidRecord waits 2 s for a spawned ndx analyze to write its PID record; a stalled macOS runner missed it. Raise the default wait to 10 s through a named constant with a short comment (it polls, so passing runs are no slower), and include that constant in the explicit timeout of the 'force-kills the SourceVision child after SIGINT interruption' test so the test timeout still exceeds every wait inside it. Leave the shutdown time limits unchanged.\n\n3. Add one .changeset file: patch for @n-dx/llm-client only, body starting 'Test-only:'. Read .claude/skills/ndx-release-notes/SKILL.md first. CI requires it because a file in that package changes."
acceptanceCriteria:
  - "The 'parent' case settles only after the session's own kill stops the fake CLI, and still asserts status failed and the distinct child error"
  - "readPidRecord waits up to 10 s and the SIGINT test's timeout covers that wait plus the existing shutdown limits"
  - "No file under any src/ directory changes"
  - "pnpm exec changeset status --since=origin/main exits 0 once committed"
touches:
  - "3181cbc2-b8b7-45cf-98cc-abccadfe7352"
priority: "high"
source: "PR #1108 CI runs 52400629757 and 52416609780"
---
