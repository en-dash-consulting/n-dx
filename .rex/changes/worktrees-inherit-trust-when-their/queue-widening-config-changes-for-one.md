---
id: "573df911-3410-4bda-bfb9-a90f05f18060"
type: "task"
title: "Queue widening config changes for one-time review"
slug: "queue-widening-config-changes-for-one"
summary: "Show in one place which lane widened what agents are allowed to do, so you approve each such change once and every later worktree with it runs unattended."
description: "When a checkout's widening part differs from every approved fingerprint, list the differences against the closest approved one (for example: 3 new allow entries in .claude/settings.json, a new MCP server) with the commit and branch that introduced each. Show the queue in `ndx trust status` and on the dashboard. Approving adds that widening fingerprint to the repository's set; until then the checkout runs restricted."
acceptanceCriteria:
  - "ndx trust status lists each widening difference from the closest approved configuration with the commit that introduced it"
  - "The dashboard shows checkouts waiting on a widening approval"
  - "One approval makes every checkout with that widening fingerprint trusted"
priority: "medium"
source: "ndx-capture"
blockedBy:
  - "57bec1e5-7e49-4eeb-b52e-be854c567981"
---
