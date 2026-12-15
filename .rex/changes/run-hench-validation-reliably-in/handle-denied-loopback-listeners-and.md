---
id: "d06fc868-0781-4a9a-80e4-4434e5f64098"
type: "task"
title: "Handle denied loopback listeners and isolate machine settings in gate fixtures"
slug: "handle-denied-loopback-listeners-and"
shortTitle: "Bound local fixture startup"
summary: "Tests should explain when a local service cannot start and avoid long waits caused by a developer's machine settings."
description: "Implementation PR 2. Reproduce stalled local HTTP fixtures in the root suite, including web-stop-permission, hub-faults and mcp-shim-bridge. Compare the bind-aware launcher with the version in #1107 and coordinate ownership of its child environment fix. Use the smallest reproducible fixtures to separate socket denial, host Git ignore rules, user configuration and command lookup. Do not assume every host discrepancy has the same cause."
acceptanceCriteria:
  - "Exercise loopback available and denied paths. A refused listener settles promptly with a specific reason, releases resources and never waits for a full per-test timeout. Normal environments still exercise the network assertions."
  - "Keep fixtures deterministic with a disposable home, known Git settings and tool resolution where needed. Include the globally ignored .env case and the static-command update-check regression without changing the operator's files."
  - "Verify the intended runner environment reaches Vitest projects. Report which checks ran, were unavailable or were skipped under an existing policy. A missing required fixture cannot silently produce a successful mandatory gate."
  - "Demonstrate the confined run keeps external networking denied. Do not broaden exclusions, disable confinement or require a larger timeout to make the tests pass."
priority: "high"
tags:
  - "hench"
  - "validation"
  - "worktrees"
source: "ndx-capture"
blockedBy:
  - "b9050665-a699-4469-95aa-02b3d3eeca63"
---
