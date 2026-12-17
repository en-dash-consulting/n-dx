---
id: "a16ac41f-e1a5-4244-af78-340c70d8971d"
type: "change"
title: "Fail a hench test file that leaves a run file open"
slug: "fail-a-hench-test-file-that-leaves-a"
shortTitle: "Fail hench test that leaves run file open"
summary: "Adds a check to the hench tests that fails, every time, the one test file that leaves a run's log or events file open. Without it, a leak like the Node 26 one only shows up now and then, and the blame lands on an innocent test."
intent: "Follow-up to #1208 (change 3528b820), which closed the run files five hench tests left open. A new leak would again surface only sometimes, as \"A FileHandle object was closed during garbage collection\" on Node 26, blamed on whichever test ran during garbage collection. Add a portable guard that fails the file that caused it, on every run. Separate PR after #1208, which stays byte-identical to PR 2's fix. Decided overnight by the top-level hub on the user's delegation (overnight-judgement-calls.md, 2026-12-16); run only with the user's yes."
touches:
  - "982f45e5-cb5f-41be-84a3-3736378247c9"
priority: "medium"
discoveredFrom: {"item":"3528b820-6865-4a5f-8949-e557b46f97c6"}
tags:
  - "hench"
  - "tests"
  - "node26"
---
