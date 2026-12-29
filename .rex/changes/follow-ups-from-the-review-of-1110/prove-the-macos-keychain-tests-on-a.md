---
id: "dea450d1-28e0-4e80-8ed2-f81919381c59"
type: "task"
title: "Prove the macOS keychain tests on a Mac and make their positive case unconditional"
slug: "prove-the-macos-keychain-tests-on-a"
description: "The macOS-only tests have never run green in CI: 'Tests (macOS, hench)' was cancelled after 1h23m with no steps (run 46939517482), the authoring runs used --skip-test-gate, and the two darwin tests in packages/hench/tests/unit/guard/sandbox.test.ts (around lines 345, 361, 374) assert their positive case only inside if (mds). The live test was fixed after the rebase and passes locally."
acceptanceCriteria:
  - "The macOS hench job runs these tests to completion in CI and they pass"
  - "On darwin the tests fail when the MDS cache path cannot be resolved, instead of skipping the assertion"
priority: "high"
source: "ndx-adversarial-review"
---
