---
id: "57d861ee-b717-40e0-816c-70773810baed"
type: "task"
title: "Correct the docs on which zone checks CI runs"
slug: "correct-the-docs-on-which-zone-checks"
summary: "Our testing guide says CI skips five architecture checks that it actually runs. Correcting it stops people from dismissing a real failure."
description: "TESTING.md (\"Which architecture gates run where\") and the ANALYSIS_ABSENT comment in tests/e2e/architecture-policy.test.js say .sourcevision/* is gitignored and that the five zone gates are skipped in CI. The analysis files are tracked, and the gates run in CI against that committed baseline.\n\nAlso revisit the paragraph on why CI does not generate the analysis: the zones CI judges change only when someone commits a refresh, so a failure appears on the refresh PR."
acceptanceCriteria:
  - "TESTING.md and the comment both say the zone gates run in CI against the committed baseline"
  - "TESTING.md says how and when to refresh the baseline, and that the refresh PR must fix any gate it turns red"
priority: "medium"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
