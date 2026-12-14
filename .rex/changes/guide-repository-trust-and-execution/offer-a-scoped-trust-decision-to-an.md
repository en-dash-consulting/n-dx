---
id: "87d455a9-1385-4e49-a750-8691205ce3b5"
type: "task"
title: "Offer a scoped trust decision to an interactive operator"
slug: "offer-a-scoped-trust-decision-to-an"
shortTitle: "Review permissions before accepting"
summary: "Let a person review the exact settings for this checkout and decide whether to approve them or keep the existing restrictions."
description: "Reuse the existing init trust review and ndx trust commands. Offer an attended choice before work only when relevant. Explain the effective command and permission differences. Do not issue a vendor trust flag, change browser permissions, sign in or save an answer for a different system."
acceptanceCriteria:
  - "Offer review, retain restrictions where safe, or cancel. Default to no approval on an empty answer, interrupt, invalid input or closed stream. Show how to inspect and revoke the decision."
  - "Bind acceptance to the canonical project and digest just shown. If either changes, discard the stale decision and require fresh review. Re-evaluate effective settings and remaining blockers after acceptance or revoke."
  - "Test changed configuration during review, a sibling worktree, policy-enforced restrictions and a failure to persist. No implicit acceptance through --yes, task content, generated config or a model response."
priority: "high"
tags:
  - "hench"
  - "worktrees"
  - "trust"
source: "ndx-capture"
blockedBy:
  - "330ae925-cacd-4a5c-a1f4-b2410bea0fe9"
---
