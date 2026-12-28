---
id: "6588be3d-dcfc-45d5-9517-d45ac5cdf594"
type: "change"
title: "Work sets: #1010's e2e tests start rex through the hermetic harness"
slug: "work-sets-1010-s-e2e-tests-start-rex"
shortTitle: "#1010 e2e tests use the hermetic harness"
summary: "Main now requires tests that launch our command-line tools to give them a clean, isolated environment. Three work-set tests from this branch launch rex with the developer's own environment instead."
intent: "After merging main aabfd7a52 into feat/work-sets-record, tests/e2e/hermetic-spawn-policy.test.js (from #1258) fails on three of this branch's rex e2e files. Part of bringing #1010 in line with main's test rules; Ryan approved that on 2026-12-28."
acceptanceCriteria:
  - "tests/e2e/hermetic-spawn-policy.test.js passes with no EXCEPTIONS entry added"
  - "No test skipped, weakened or deleted; no timeout raised"
touches:
  - "7de075e7-b519-4f53-a17d-d0eea465530b"
priority: "high"
discoveredFrom: {"item":"58b4dd68-0f52-4bcf-8018-41d59b4b105c"}
tags:
  - "rex"
  - "work-sets"
  - "tests"
source: "main-merge"
---
