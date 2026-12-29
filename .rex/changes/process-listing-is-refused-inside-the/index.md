---
id: "7d9869c1-e3d3-46e8-b929-4bbb08c38d75"
type: "change"
title: "Process listing is refused inside the macOS tool sandbox, so the gate's tree-kill tests fail there"
slug: "process-listing-is-refused-inside-the"
shortTitle: "Process listing refused in macOS sandbox"
summary: "Inside hench's macOS sandbox the test commands cannot list running processes, so two tests that check the gate cleans up stray processes fail there. The obvious fix would let sandboxed commands see every process on the machine, so this needs its own design."
intent: "Found while working the interim loopback change (5d2f01d8). Two tests in packages/hench/tests/integration/test-gate-kill-tree.test.ts fail inside the confined gate on macOS because the process-tree walker in packages/llm-client/src/process-tree.ts cannot list processes: it tries ps, then pgrep -P walked one parent at a time.\n\nMeasured at 3f7184e8d with the real tool profile built from dist (network none and vendor alike): /bin/ps is setuid root, and sandbox-exec refuses to exec it (\"execvp() of '/bin/ps' failed: Operation not permitted\") even under the profile (version 1)(allow default), so no allow rule fixes ps. pgrep fails with \"sysmond service not found\"; adding (allow mach-lookup (global-name \\\"com.apple.sysmond\\\")) makes it work, but sysmond answers for every process on the host, outside the sandbox included (pgrep -P of the unconfined parent shell returned its pid), so it is not a narrow same-sandbox rule and was not added. Options to weigh: list processes through a non-setuid path limited to the sandbox's own descendants (for example sysctl KERN_PROC with process-info scoped to same-sandbox), have the unconfined parent do the walk, or accept the gap on macOS and say so."
acceptanceCriteria:
  - "The two test-gate-kill-tree tests pass inside the confined gate on macOS, or the gap is documented with the reason and the tests' sandbox-only failure is reported as such rather than as a test failure."
  - "Any new Seatbelt rule lets a confined process see only processes in its own sandbox; it does not open host-wide process listing (com.apple.sysmond) or exec of setuid binaries."
  - "No test is skipped, excluded or weakened and no timeout is raised."
touches:
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "medium"
discoveredFrom: {"item":"5d2f01d8-b803-4af3-8538-075a12c09468"}
tags:
  - "hench"
  - "sandbox"
  - "macos"
  - "test-gate"
source: "ndx-capture"
---
