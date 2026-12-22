---
id: "46b92e17-b6fa-4734-878a-32a4b2710229"
type: "change"
title: "Fix the adversarial review findings on the unsigned desktop preview workflow (#1222)"
slug: "fix-the-adversarial-review-findings-on-46b92e"
shortTitle: "Unsigned preview workflow review fixes"
intent: "Adversarial review of #1222 on 2026-12-17. Injection, permissions, pinned actions, the attest job's isolation and the file checks held up. Three should-fix findings, to land before the first preview is published."
acceptanceCriteria:
  - "Every task under this change is completed"
  - "tests/unit/desktop-preview-workflow.test.js and the desktop updater tests pass"
touches:
  - "d364ce64-0c5a-4c60-b99c-91094a43d2c1"
priority: "medium"
tags:
  - "ndx-adversarial-review"
  - "severity:medium"
source: "ndx-adversarial-review"
---
