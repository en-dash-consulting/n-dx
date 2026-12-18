---
id: "fb65fc38-4aae-4cc9-be30-3d614179447f"
type: "task"
title: "Building: show a build's progress as plain-language steps from its event stream"
slug: "building-show-a-build-s-progress-as"
shortTitle: "Building: plain-language build progress steps from events"
summary: "A progress page that says what a build is doing in everyday words, with the technical log one click away."
description: "Build the Building page (one build) and the all-builds list behind the journey flag, read-only.\n\nSource: the run's event stream (kinds in `packages/hench/src/store/run-events.ts`: brief_loaded, files_read, file_edited, tests_run, retry, gate, review_started, review_report, run_finished), reached through the web package's existing gateways and routes. Add a pure mapping from event kind to a plain sentence and group events into steps (understand the request, make the change, check it works). Show the current step expanded with its latest activity lines and timestamps.\n\nPer the display rule, the page is the steps and nothing else. The request text, done-when criteria, cost so far and save point sit behind one \"Request and cost\" link. \"Technical details\" links to today's Live task page. A paused or failed build shows why in one sentence at the top.\n\nStop is shown but links to the existing Live page's stop control in this phase."
acceptanceCriteria:
  - "Every run event kind maps to a plain sentence, with a unit test per kind and a fallback for unknown kinds"
  - "A live build updates its current step without a page reload"
  - "Request text and cost are hidden until Request and cost is opened"
  - "A build that is paused or failed states the reason in one sentence"
  - "The all-builds list shows one row per active build with its step position"
priority: "high"
tags:
  - "journey-redesign"
  - "web"
blockedBy:
  - "b984f2d1-eba9-4cff-869d-0e51bb188bc1"
---
