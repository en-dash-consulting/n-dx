---
id: "458dd8b8-2a13-4533-a295-df093efc3f35"
type: "change"
title: "Bound the fake Codex CLI's lifetime when the tree kill fails"
slug: "bound-the-fake-codex-cli-s-lifetime"
summary: "A test's stand-in program now stops by itself if the normal way of stopping it fails, so it cannot be left running. Neither affects users of n-dx."
intent: "Test-only. Change only packages/llm-client/tests/integration/vendor-session.test.ts and the PRD record. No product code and no new changeset: .changeset/llm-client-fork-parent-test-flake.md on this branch already covers the file.\n\nFollow-up to 9d71738c, which made forkBinary's 'parent' fake run forever on setInterval until the session kills it. On Windows the fake is cmd.exe -> node. If taskkill cannot start, terminateWindowsTree falls back to killing only cmd.exe, and the node grandchild keeps the inherited pipes open and runs on indefinitely.\n\nFix: in the 'parent' branch of forkBinary only, replace the setInterval with a watchdog, setTimeout(() => process.exit(1), FORK_PARENT_WATCHDOG_MS), a named constant of 30_000 interpolated into the script. The pending timer keeps the fake alive, so no interval is needed. Give the 'rejects invalid child identity: %s' test an explicit timeout through a named constant of 15_000. The watchdog must stay longer than the test timeout: the distinct-child error is set before the kill starts, so an exit within the timeout would let the test pass although the kill failed. Say that in a short comment, and keep the existing comment's reason for staying alive. The 'missing' mode still exits by itself. Leave the two HANG branches of fakeScript alone."
acceptanceCriteria:
  - "In 'parent' mode the fake exits by itself after 30 s if nothing kills it, and still settles on the session's own kill in the normal path"
  - "The test has an explicit timeout shorter than the watchdog, so a failed kill fails the test rather than passing on the watchdog's exit"
  - "No file under any src/ directory changes"
touches:
  - "3181cbc2-b8b7-45cf-98cc-abccadfe7352"
priority: "high"
source: "PR #1267 review comment 5090251478; follow-up to 9d71738c-603e-494a-bedf-64d27641c62b"
---
