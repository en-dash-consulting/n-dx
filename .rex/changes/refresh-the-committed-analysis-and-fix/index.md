---
id: "ff6f4d5e-b4e6-40ba-8e2f-66a864229bfb"
type: "change"
title: "Refresh the committed analysis and fix its zone checks"
slug: "refresh-the-committed-analysis-and-fix"
summary: "The saved map of our code that the architecture checks read is two months old, so those checks judge code that has since changed. This refreshes the map, fixes the two checks that would fail on it, and warns when it gets old again."
intent: "Trust in CI, PR 1 of 5 (audit of #1258, 2026-12-28).\n\nThe tracked .sourcevision baseline was analysed at 77aa2d7f7 on 2026-10-22, 4,226 commits before a29609f44. It has never seen the files #1258 added, such as tests/unit-tier-guard.mjs and tests/hermetic-harness.mjs. The zone gates in tests/e2e/architecture-policy.test.js read that baseline in CI.\n\nMeasured in a throwaway clone of a29609f44: the suite passes 159 of 159 on the October data. After `sourcevision analyze --deep --fast .` (72 zones, was 62) it fails 2 of 159: \"no cycles exist among production zones\" and \"COHESION_EXCEPTIONS contains no stale entries\". So the refresh cannot merge without the other tasks here.\n\nThe refresh is a full (model-backed) scan, not --fast, because --fast replaces the model-written zone descriptions. Its zones can differ from the static trial, so the gates must be rerun on the real output."
acceptanceCriteria:
  - "The committed .sourcevision baseline is a full deep analysis of a commit that contains the main commit this PR is based on and this branch's zone settings"
  - "Every test in tests/e2e/architecture-policy.test.js passes against the committed baseline, with no zone gate skipped"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "high"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
