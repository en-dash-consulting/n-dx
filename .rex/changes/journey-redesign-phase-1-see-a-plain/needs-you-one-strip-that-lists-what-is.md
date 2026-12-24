---
id: "cce23bff-6229-4b4d-9679-1f581595574d"
type: "task"
title: "Needs you: one strip that lists what is waiting on the user, built from existing signals"
slug: "needs-you-one-strip-that-lists-what-is"
shortTitle: "Needs you: one strip listing what waits on the user"
summary: "A single place that says what needs the user's attention, and stays out of sight when nothing does."
description: "Show a Needs you strip on Home and a Needs you section in the sidebar, behind the journey flag. Read-only in this phase: each item links to the existing page that resolves it.\n\nCompose the list in the viewer from signals that exist today: failed runs, stuck or unverified runs (see `needsAttention` in `packages/web/src/viewer/hooks/use-live.ts`), a run whose result is ready for review, a trust prompt that is pending, and an Inbox change that needs placement. Each item has a plain title, one sentence of body and one action label.\n\nWhen the list is empty the strip is not rendered and the sidebar section says \"Nothing needs you right now\". The status bar shows the count. Put the composing logic in one pure function so phase 3 can move it server-side unchanged."
acceptanceCriteria:
  - "A failed run, a stuck run and a pending trust prompt each produce one item with a title, a body and an action"
  - "With nothing waiting, the strip is absent from Home"
  - "The composing logic is a pure function with unit tests for each signal and for the empty case"
  - "Each item's action opens the existing page that resolves it"
priority: "high"
tags:
  - "journey-redesign"
  - "web"
blockedBy:
  - "b984f2d1-eba9-4cff-869d-0e51bb188bc1"
---
