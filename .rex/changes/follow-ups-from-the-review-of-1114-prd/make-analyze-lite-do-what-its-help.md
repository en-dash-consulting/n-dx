---
id: "f79000c0-a877-4f8b-9167-a4076ca677df"
type: "task"
title: "Make analyze --lite do what its help says, or stop offering it"
slug: "make-analyze-lite-do-what-its-help"
description: "No sourcevision code reads --lite, on the PR branch or on main. Help says 'File-name-only scan' and the docs say it skips LLM enrichment, and the new Model use section leaves --lite out, so a user who picks --lite to keep code off a model still gets the default model use."
acceptanceCriteria:
  - "Either --lite skips every model call and the help and docs say so, or it is removed from help and docs and refused or ignored with a notice"
  - "A test checks no model call is made under --lite if it is kept"
priority: "medium"
source: "ndx-adversarial-review"
---
