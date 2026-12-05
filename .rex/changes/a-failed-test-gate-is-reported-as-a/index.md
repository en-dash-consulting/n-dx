---
id: "311f2c10-8d30-4d10-930b-51f9b488a43f"
type: "change"
title: "A failed test gate is reported as a test-gate failure, and says when it ran inside the sandbox"
slug: "a-failed-test-gate-is-reported-as-a"
shortTitle: "Test-gate failures name the tests and the sandbox"
summary: "When a project's tests fail at the end of a run, the run record should say the tests failed, name them, and point out when the sandbox may be the cause. Today it says nothing explains the failure, so people have to dig through logs."
intent: "Reported by a downstream user (n-dx 0.10.4 plus the MDS-cache fix from #1110, macOS, Claude CLI vendor, sandbox mode on, tool network none). `ndx work --task=<id> --review-mode=self` finished the task, then the test gate (the project's rex test command, a Python `unittest` suite) failed with 10 errors. The run was recorded as failed with `failureReason: \"No recorded signal explains this run's failure.\"`.\n\nWhy the tests failed: ten tests run a step that writes to a hard-coded `/tmp/...` path. Inside the tool sandbox only the project and the sandbox's own TMPDIR are writable, so the write fails with EPERM and the step exits early. Outside the sandbox the suite passes. The project's test was at fault, but nothing in the run record says so.\n\nLikely cause in n-dx: the `testGate` rule in `packages/hench/src/agent/analysis/run-verdict.ts` returns null when `digestFiles` names no files in the failure digest. Python `unittest` output names modules (`test_x (module.Class)`), not file paths, so the rule never matches and `classifyRun` falls through to the `unclassified` verdict.\n\nThe same blind spot hid a different sandbox failure found on 2026-12-04: a symlinked `~/.config/git/config` was denied by the Seatbelt profile and every git call in `ndx work` failed, with nothing in the run record naming the sandbox (fixed separately by task c7bcb23f).\n\nOptional, not required for done: collect Seatbelt denials for the gate's process (for example from the unified log) and attach the denied paths to the run record."
acceptanceCriteria:
  - "A run whose test gate ran and failed is classified as a test-gate failure even when the failure output names no files, and is never given the verdict \"No recorded signal explains this run's failure.\""
  - "Python unittest failures (ERROR: / FAIL: test_x (module.Class)) produce the failing test names in the verdict; when no test names can be parsed, the verdict carries the tail of the gate output instead."
  - "When the test gate ran inside the OS sandbox, the run record says so (backend and tool network), and the verdict names the rule that most often explains a confined-only failure: writes outside the project and TMPDIR are denied, with a hint to compare against an unconfined run."
  - "A test-gate failure from an unconfined run carries no sandbox note."
  - "Tests cover a module-only unittest failure digest, a confined gate failure and an unconfined gate failure."
touches:
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "medium"
tags:
  - "hench"
  - "sandbox"
  - "test-gate"
  - "run-verdict"
source: "ndx-capture"
---
