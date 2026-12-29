---
id: "5d6ee424-9dd8-4832-8fce-36f7dde99792"
type: "task"
title: "Blame the sandbox for a confined sign-in failure only when the sandbox can be the cause"
slug: "blame-the-sandbox-for-a-confined-sign"
description: "packages/hench/src/agent/analysis/run-verdict.ts:221-245 and cli-loop.ts:2738 blame every confined auth failure on the sandbox, drop the re-authenticate action, and tell the operator to set NDX_SANDBOX=off. That also happens on Linux/bwrap, and on macOS once this fix means the sandbox is no longer the cause, so a genuinely expired login is misdiagnosed and the operator is steered toward turning off a safety control."
acceptanceCriteria:
  - "A confined auth failure names the sandbox only where the sandbox is a known cause of that failure on that platform; otherwise it keeps the re-authenticate guidance"
  - "The verdict never recommends NDX_SANDBOX=off as the first step when re-authenticating is a plausible fix"
  - "Tests cover a confined expired login on Linux and on macOS"
priority: "high"
source: "ndx-adversarial-review"
---
