---
id: "c63c5449-cbf2-4feb-9297-40f84713d3e3"
type: "change"
title: "Fix the test-gate bootstrap's opt-out, entry-point guidance and once-per-project claim"
slug: "fix-the-test-gate-bootstrap-s-opt-out"
summary: "An adversarial review of the new test-gate bootstrap found three gaps: a documented way to keep the test check mandatory doesn't work, the agent can set up tests the check can't find, and the \"only once\" promise only holds per copy of the project."
intent: "Follow-up to change 7ba8f114 (Bootstrap the test gate on projects with no test command), from /ndx-adversarial-review of feat/test-gate-bootstrap. Three findings, one task each: the saved `skipTestGate: false` opt-out is ignored in the default config (high, must-fix); the bootstrap brief permits test entry points the gate cannot auto-detect (medium, should-fix); the \"once per project\" record lives in gitignored, per-checkout run history (medium, should-fix)."
acceptanceCriteria:
  - "All three tasks under this change are completed."
touches:
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "high"
discoveredFrom: {"item":"7ba8f114-adbd-443d-8c83-115cda930051"}
tags:
  - "ndx-adversarial-review"
  - "severity:high"
  - "hench"
  - "test-gate"
source: "ndx-adversarial-review"
---
