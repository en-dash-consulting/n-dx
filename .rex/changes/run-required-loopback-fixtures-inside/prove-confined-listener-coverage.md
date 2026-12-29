---
id: "07e8f297-ccfb-461a-aa55-d0d94de0110a"
type: "task"
title: "Prove confined listener coverage through the mandatory gate"
slug: "prove-confined-listener-coverage"
shortTitle: "Verify required network checks"
summary: "Show that passing checks can finish and that missing or broken checks still block completion."
description: "Run ordinary and linked checkout fixtures with both scripted vendor paths and the actual Hench gate. Compare trusted and restricted command selection. Record differences by OS and repeat the previously failing root cases."
acceptanceCriteria:
  - "Verify the web stop, hub faults and MCP bridge cases actually run their required assertions under confinement. Report executed, skipped, unavailable and failed cases separately."
  - "Demonstrate a passing fixture, a real failing assertion, unavailable isolation and concurrency. Verify the saved gate outcome, queue and execution times, completion decision and absence of leftover listeners."
  - "Record scoped regressions, required startup checks and native platform evidence. Report the actual repository gate outcome separately from fixture results and flag any unresolved blocker."
priority: "high"
tags:
  - "hench"
  - "worktrees"
  - "validation"
  - "loopback"
source: "ndx-capture"
blockedBy:
  - "95e9c0a2-ec39-408f-a3cf-94d067e41b8a"
---
