---
id: "109e2e98-8dfb-4482-8b79-654beb78b592"
type: "change"
title: "Sidecar port retry: re-check permission, stops and time before starting again"
slug: "sidecar-port-retry-re-check-permission"
shortTitle: "Sidecar port retry: review fixes from #1271"
summary: "Review found that the new retry could start an extension the user had just turned off, or count a deliberate stop as a crash. This closes those gaps before the retry ships."
intent: "Fixes the review of en-dash-consulting/n-dx#1271 (review 6566730606, comments 5103281257, 5103281264, 5103281275, 5103281281, 5103281288). Follows change c41f40a9. Code: SidecarManager.start() and launch(), portLost() and reportsAddressInUse() in packages/web/src/hub/sidecars.ts. Each finding was reproduced on 71eee539d.\n\n1. Must fix. A retry reuses the first plan and memory check. With the planner switched to `refused` at the lost-port log, ensure() answered ok after two starts and one planner call; with memory dropped below the floor there, it also started again. Before every retry, check the memory floor and ask for a fresh plan, and launch with that fresh plan. A refusal answers as it does for a first start, with one launch and no crash. Keep the closed and generation checks after every await, so a stop or shutdown during the re-plan still wins.\n\n2. Must fix. When the deadline passes during healthy() or sleep(), the loop ends without looking at the handle, so a deliberate stop is recorded as a timeout crash (stop() returned true, recentCrashes 1). main has the same fault on a first start, and one fix covers both. After the loop, a sidecar that was stopped on purpose is answered as a stop, with no crash; one that exited by itself records exactly one crash and its exit; only one still running is stopped and recorded as a timeout.\n\n3. Should fix. The time is not checked after portLost(), the re-plan or freePort(), so a child is spawned and torn down at once when the budget has gone (two starts). Cap the listener probe by the time left, and check the shared deadline right before each retry's spawn. When it has passed, spawn nothing, answer the one 503 timeout failure and record one crash. Do not raise SIDECAR_START_TIMEOUT_MS or give a retry its own budget.\n\n4. Should fix. reportsAddressInUse() reads everything the launch wrote, synchronously: a 200 MB log blocked the hub for 328 ms and grew it by 393 MB for an unrelated crash. Read asynchronously, and only a capped tail (a small named constant, for example 64 KB) that starts no earlier than this launch's offset. When the tail starts after the offset, drop its first, partial line, so a cut port number cannot match. An error further back is left to the listener check.\n\n5. Should fix. The test \"leaves a sidecar stopped during a retry on another port stopped, with no crash and no process\" ends with isPidAlive() on a pid whose process has already exited, which fails if Windows reuses the number. Prove the exit by a signal from the fixture or by the original child handle instead, and keep the one-start and stopped-state checks.\n\nUpdate the \"Lazy start\" bullet in docs/architecture/extensions.md if its wording no longer matches. This PR's own changeset, .changeset/web-sidecar-lost-port-retry.md, is not on main yet: edit it if needed, do not add a second one. The existing test \"never marks running a sidecar that loses its port to a server that answers health first\" must pass unedited. Never skip, weaken or delete a test, and never raise a timeout."
acceptanceCriteria:
  - "A test shows an extension refused by the planner after its port is lost is started once, answers with the planner's refusal and records no crash"
  - "A test shows that available memory at or below the floor after a lost port prevents a second start and records no crash"
  - "A test stops an already spawned retry during its final health poll, past the deadline, and finds it stopped with no crash; the same holds for a first start"
  - "A test shows that when the start time runs out before a retry's spawn, nothing more is spawned, the answer is one 503 timeout failure and one crash is recorded"
  - "A test with a log larger than the cap finds a bind error for the port near its end, and the read never covers more than the cap or anything before this launch's output"
  - "No assertion in the retry tests decides that a process exited by checking only its process ID"
  - "Each new test fails without the fix it covers"
  - "The existing test for a server that answers health first on the lost port passes unedited, and no timeout is raised"
touches:
  - "3a95f9ce-cc60-4ca1-a2f9-89cdbfc7f14d"
priority: "high"
discoveredFrom: {"item":"c41f40a9-afb9-4e79-8ed1-7c44461cfe57"}
tags:
  - "extensions"
  - "hub"
  - "sidecar"
  - "review-fix"
source: "ndx-capture"
---
