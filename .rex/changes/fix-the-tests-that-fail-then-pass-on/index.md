---
id: "7505896e-8236-421e-8d49-8b7a79b89855"
type: "change"
title: "Fix the tests that fail, then pass on rerun"
slug: "fix-the-tests-that-fail-then-pass-on"
summary: "Some tests fail at random and pass when run again, which costs reruns and teaches people to ignore red results. This fixes the most frequent ones at their cause."
intent: "Trust in CI, PR 3 of 5 (audit of #1258, 2026-12-28).\n\nOf 111 failed CI test jobs reviewed, 28 passed on a rerun of the same commit. 17 failed jobs hit a fixed time limit and 7 failed removing a temp directory with EBUSY. Some of those tests were fixed later in December; the tasks here cover only what is still open on main. The most frequent single failure is the credential store takeover test.\n\nRelated open work, not repeated here:\n- 04c0dc00-68a7-452f-a07d-6991d1e3def7, stop run-commands test children on reset\n- 4391fb11-096a-40cb-9b7b-5a2d2fa6374d, sweep Windows descendants taskkill /T missed\n- 9e686849-8294-4651-b152-e418da2737a6, the product-side reused-PID lock hazard"
acceptanceCriteria:
  - "Each test file named in the tasks (credential-store-writers, branch-health-conflicts, branch-health-collect, mcp-transport, hub-update-restart) passes 20 consecutive rounds on macOS while other test files run beside it, and the pull request states the count"
  - "The check that the pull request's first full CI run passes those files on Windows and macOS without a rerun is tracked as its own open change, ce002f81-5c60-47f6-a367-1c1ecc47c9b6"
  - "No test is removed, skipped or given fewer rounds to make it pass"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
