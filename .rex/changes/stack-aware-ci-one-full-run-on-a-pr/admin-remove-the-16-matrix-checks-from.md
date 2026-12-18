---
id: "28bd70d3-49bf-4414-b893-549b62d05638"
type: "task"
title: "Admin: remove the 16 matrix checks from ruleset 15662432, leaving stack-verified as the only required status check"
slug: "admin-remove-the-16-matrix-checks-from"
shortTitle: "Admin: drop the 16 matrix checks from the ruleset"
summary: "The last step: once the new check has proven itself, an admin removes the old per-job required checks, so a stack only needs its one full run."
description: "Done by a repository admin with the PUT body from PR B's description. Keep strict_required_status_checks_policy, CODEOWNERS review and every other rule unchanged. Afterwards, open a one-PR change, label ci:run, and confirm it merges on stack-verified alone; confirm a PR with no run is blocked."
acceptanceCriteria:
  - "Ruleset 15662432's required_status_checks lists only stack-verified (integration 15368), other rules unchanged"
  - "A PR with a green ci:run merges; a PR with no run is blocked"
priority: "medium"
tags:
  - "ci"
  - "stacked-prs"
  - "operator"
  - "admin"
blockedBy:
  - "e1ae5f96-27db-40f8-932a-779a13089b05"
---
