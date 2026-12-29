---
id: "f79000c0-a877-4f8b-9167-a4076ca677df"
type: "task"
title: "Make analyze --lite do what its help says, or stop offering it"
slug: "make-analyze-lite-do-what-its-help"
description: "No sourcevision code reads --lite, on the PR branch or on main. Help says 'File-name-only scan' and the docs say it skips LLM enrichment, and the new Model use section leaves --lite out, so a user who picks --lite to keep code off a model still gets the default model use."
acceptanceCriteria:
  - "Under the existing 'ndx analyze --lite .' invocation no model call is made: either --lite runs a model-free scan and the help and docs say so, or --lite is retired and the command exits nonzero before any model call, with help and docs updated to match. Ignoring --lite and continuing into default model use is not acceptable"
  - "A test runs 'ndx analyze --lite .' with a recording provider and checks that no model call is made, whichever outcome is chosen"
priority: "medium"
source: "ndx-adversarial-review"
---
