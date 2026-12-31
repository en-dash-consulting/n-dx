---
id: "ce002f81-5c60-47f6-a367-1c1ecc47c9b6"
type: "change"
title: "See the fixed flaky tests pass a first full CI run on Windows and macOS"
slug: "see-the-fixed-flaky-tests-pass-a-first"
shortTitle: "First full CI run of the flaky fixes"
summary: "The flaky-test fixes have only been run on one Mac, but most of these failures happened on Windows. This stays open until a full CI run shows them passing there."
intent: "Split from \"Fix the tests that fail, then pass on rerun\" (7505896e-8236-421e-8d49-8b7a79b89855), which closed when its last task did, before this check had been made (review of PR 1265, 2026-12-31).\n\nPR 1265 has not had a full ci.yml run. It gets one when it is next to merge and has the `ci:run` label. Use the first finished run on the PR's head at that point; a run cut off by a lost runner does not count either way.\n\nRecord on this change: the run's link, its commit, and the link of each Windows and macOS job that ran one of the five files. The macOS job does not block a merge, so look at it by hand. If one of the five fails and passes on rerun, this check has failed: find the cause and open a follow-up, and do not raise a limit to quiet it."
acceptanceCriteria:
  - "The first full CI run of PR 1265 passes credential-store-writers, branch-health-conflicts, branch-health-collect, mcp-transport and hub-update-restart on Windows and macOS without a rerun"
  - "The run and its Windows and macOS job links are recorded on this change"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "high"
discoveredFrom: {"item":"7505896e-8236-421e-8d49-8b7a79b89855"}
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
