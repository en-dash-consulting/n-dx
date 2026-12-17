---
id: "573df911-3410-4bda-bfb9-a90f05f18060"
type: "task"
title: "Review queue for widening changes, with approvals bound to what was reviewed"
slug: "queue-widening-config-changes-for-one"
shortTitle: "Review queue bound to reviewed config"
summary: "Show in one place which lane widened what agents may do, and make sure an approval covers exactly what you looked at, so one review lets every matching lane run unattended."
description: "When a checkout's widening part matches no active approval, list its differences from the closest approved profile (for example: 3 new allow entries in `.claude/settings.json`, a new MCP server) with the commit and branch that introduced each, and show the full effective grants beside the diff. Show the queue in `ndx trust status` and on the dashboard.\n\nApprovals bind to what was reviewed. Today the dashboard's accept route records whatever the config is at that moment (`routes-trust.ts`), and `carryTrustOver` records trust after a task-settings save that changes one run block (`task-run-settings.ts`). With repository scope both matter more: accepting must name the repository, the scope and the widening digest that was reviewed, and a stale review is refused with a fresh diff. A task-settings save stays checkout-local and never creates a repository-wide approval.\n\nDelivery order: ships with the approval-store and registration tasks."
acceptanceCriteria:
  - "ndx trust status lists each widening difference from the closest approved profile, with the commit that introduced it and the full effective grants"
  - "The dashboard shows checkouts waiting on a widening approval"
  - "Accepting requires the reviewed repository, scope and widening digest; reviewing configuration A, changing the checkout to B, then accepting leaves B unapproved"
  - "A dashboard task-settings save never creates a repository-wide approval"
  - "One approval makes every registered checkout with that widening fingerprint trusted"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "57bec1e5-7e49-4eeb-b52e-be854c567981"
  - "28a8fa41-d363-4500-92d4-a84695ea128d"
---
