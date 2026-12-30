---
id: "e986823b-972a-423b-8886-11bc7b7b98e7"
type: "change"
title: "Fix the adversarial review findings on the sandbox loopback and PRD-read pull requests (#1227, #1229)"
slug: "fix-the-adversarial-review-findings-on"
shortTitle: "Sandbox loopback and PRD-read review fixes"
intent: "Adversarial review of #1227 (loopback tool network) and #1229 (tool children read the PRD and hench config, pyenv) on 2026-12-17. One must-fix security defect in the bubblewrap plan and three should-fix accuracy and portability defects. Each is a task below with its trigger, evidence and the recommended fix."
acceptanceCriteria:
  - "Every task under this change is completed"
  - "The scoped llm-client sandbox tests and tests/e2e/prd-line-endings.test.js pass"
touches:
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "critical"
tags:
  - "ndx-adversarial-review"
  - "severity:critical"
source: "ndx-adversarial-review"
---
