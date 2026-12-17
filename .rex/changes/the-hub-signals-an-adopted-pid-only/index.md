---
id: "7498a9fa-914e-478c-90a8-74cbc0e1557c"
type: "change"
title: "The hub signals an adopted pid only after the server confirms it, tells macOS processes apart by start time, and never strands an unready child at handover"
slug: "the-hub-signals-an-adopted-pid-only"
shortTitle: "Hub signal guards: review fixes for #1223"
summary: "Follow-up to the hub signal guards: the hub now checks with the server itself before it may ever stop a process, tells processes apart reliably on macOS, and no longer leaves a half-started server behind when one hub hands over to the next."
intent: "Review of PR #1223 (threads 4957552299, 4957552309, 4957552321, 4957552331) found four gaps in the signal guards that change dda4cecc added. (1) attach() records the adopted process before its health probe succeeds, so a failed probe followed by stop() signals the recorded pid; any server answering on the recorded port with any projectDir also passes. (2) On macOS the identity (lsof group, command, cwd, executable) is the same for two Node processes in one group and directory, so a reused pid passes. (3) A child still starting at a stopChildren:false close is left running with a record the next hub cannot adopt, so a second server starts. (4) The guard test's stand-in setup never rejects on a listen error, so a loopback-denied run waits out every timeout. Scope: packages/web/src/hub/{children,process-identity}.ts and the hub guard tests; the PR #1221 test files stay untouched."
acceptanceCriteria:
  - "The hub signals a pid it did not spawn only after /api/status confirms both the project and that pid, and the identity it re-checks includes a start time on every platform."
  - "A child that has not published its port is stopped at a stopChildren:false close, so the next hub never runs a second server for the project."
  - "The four review threads on PR #1223 each have a test that fails on 1eb0307420 and passes with the fix."
touches:
  - "f95ede7e-3b79-4370-9c8b-0174c83ead4c"
priority: "high"
discoveredFrom: {"item":"dda4cecc-30de-4e55-8d14-d9faf97c8567"}
tags:
  - "hub"
  - "process-lifecycle"
  - "safety"
  - "review-fix"
source: "PR #1223 review"
---
