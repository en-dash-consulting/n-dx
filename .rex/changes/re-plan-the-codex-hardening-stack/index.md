---
id: "b2e51669-0ebb-4c1c-b3d1-f40a68042634"
type: "change"
title: "Re-plan the Codex hardening stack against current main"
slug: "re-plan-the-codex-hardening-stack"
summary: "Main finished three items this stack had planned for later PRs, so the plan has to drop them and restack on today's main."
intent: "Rebasing PR #1104 onto main 7e6097a3c (2026-12-04) conflicted because main completed three items the stack had assigned to future slots: 054e2c9c (slot 2, landed in 48304632b), cde3b8f7 (slot 3, cb21e6073) and 5e12c9b2 (slot 6, beee0ca75). The user chose to keep main's completed state and re-plan slots 2, 3 and 6. The rebase kept main's state.yaml for those items; the remaining plan, dependency and coordination-document changes are this change."
acceptanceCriteria:
  - "The Codex hardening plan assigns no item that main has completed, and its documents name the current main it was restacked on."
touches:
  - "7e14ce05-95ad-4fa4-adc9-73d0c6742566"
priority: "high"
source: "ndx-capture"
---
