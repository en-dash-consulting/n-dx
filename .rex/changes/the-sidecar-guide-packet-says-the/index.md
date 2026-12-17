---
id: "43c626a8-db9f-4d0e-853a-fc7cd73e2c55"
type: "change"
title: "The Sidecar Guide packet says the planner \"did not answer\" on a v1 PRD instead of saying the project is on v1"
slug: "the-sidecar-guide-packet-says-the"
summary: "On older projects the Sidecar's Guide context says the task planner did not answer, which reads like a fault. It should say plainly that Ready next plans the newer PRD format and name the migrate command."
intent: "Verdict: should-fix, severity low (ndx-adversarial-review of task e53c4b23, run 2a14a0e6).\n\nScenario: v1 PRD (no `.rex/product/`), hench.readyNext on, the Sidecar Guide lens builds its packet. `readQueuePlan` (packages/web/src/server/routes-hench.ts) now returns `{ ok: false, layout: \"v1\", failure: \"...still on v1. Run '<cli> migrate'...\" }` without a spawn. The packet source in packages/web/src/server/routes-sidecar.ts:368-371 (`queuePlan`) maps every non-ok read to `null`, and packages/web/src/server/sidecar/packet-builders.ts:868-869 turns `null` into the gap \"the planner did not answer. Run `ndx work --plan-queue --format=json` to see why\". The agent then tells the operator the planner failed, when the real state is a supported-but-unplannable v1 tree. `propose_run_plan` (routes-sidecar.ts:483) already passes the v1 reason through; only the packet path drops it.\n\nReachable: Sidecar Guide lens on any v1 project with hench.readyNext on (the default since 3e9a862ed). Not covered: sidecar-packets tests only exercise the null gap.\n\nOptions:\n1. (Recommended) Widen `PacketSources.queuePlan` to return `QueuePlan | { unavailable: string } | null` (or a read result), and have the Guide packet builder emit a gap with the v1 reason. Cost: a type change across packet-sources.ts (both interfaces + the redacting wrapper), routes-sidecar.ts and packet-builders.ts, plus one test. Risk: low.\n2. Check `prdLayout` inside the Guide packet builder's source and emit a v1 gap there. Cheaper, but duplicates the v1 rule that readQueuePlan now owns."
acceptanceCriteria:
  - "On a v1 PRD the Sidecar Guide packet's queue-plan section states that Ready next plans v2 PRDs and names `<cli> migrate`, not \"the planner did not answer\""
  - "On a v1 PRD building the Guide packet spawns no `ndx work --plan-queue`"
  - "A planner failure on a v2 PRD still yields the existing \"did not answer\" gap"
  - "A sidecar-packets (or routes-sidecar) unit test covers the v1 packet text and fails if the reason is dropped"
touches:
  - "1710be37-554f-47bf-a9e0-609a6ab90768"
priority: "low"
discoveredFrom: {"item":"e53c4b23-13c2-4b0c-92c3-a971ae5e9cfb","run":"2a14a0e6-e70b-47a2-bd58-802c17b68541"}
tags:
  - "ndx-adversarial-review"
  - "severity:low"
  - "web"
  - "sidecar"
  - "v1"
source: "ndx-adversarial-review"
---
