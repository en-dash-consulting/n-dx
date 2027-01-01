---
id: "87d455a9-1385-4e49-a750-8691205ce3b5"
type: "task"
title: "Offer a scoped trust decision to an interactive operator"
slug: "offer-a-scoped-trust-decision-to-an"
shortTitle: "Review permissions before accepting"
summary: "Let a person review the exact settings for this checkout and decide whether to approve them or keep the existing restrictions."
description: "Reuse the existing init trust review and ndx trust commands. Offer an attended choice before work only when relevant. Explain the effective command and permission differences. Do not issue a vendor trust flag, change browser permissions, sign in or save an answer for a different system.\n\nBinding a decision to the reviewed digest is built once, in the review-queue task of change 454333c3 (573df911); this prompt uses it rather than implementing its own. Accepting here makes the checkout accepted; it never turns an inherited lane's restrictions into a repository-wide approval."
acceptanceCriteria:
  - "Offer review, retain restrictions where safe, or cancel. Default to no approval on an empty answer, interrupt, invalid input or closed stream. Show how to inspect and revoke the decision."
  - "Acceptance goes through the reviewed-digest binding of task 573df911: if the canonical project or the digest just shown changes, the stale decision is discarded and fresh review is required. Re-evaluate effective settings and remaining blockers after acceptance or revoke."
  - "Test changed configuration during review, policy-enforced restrictions and a failure to persist. A sibling worktree created with plain git gets no trust from this checkout's decision; a registered n-dx worktree shows as inherited, not accepted. No implicit acceptance through --yes, task content, generated config or a model response."
priority: "high"
tags:
  - "hench"
  - "worktrees"
  - "trust"
source: "ndx-capture"
blockedBy:
  - "330ae925-cacd-4a5c-a1f4-b2410bea0fe9"
  - "573df911-3410-4bda-bfb9-a90f05f18060"
---
