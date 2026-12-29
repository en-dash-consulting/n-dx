---
id: "5b4a86b1-4983-43ac-9380-8a246c8ed4d7"
type: "task"
title: "Correct the dependency-ordering claims and stale attribution comments"
slug: "correct-the-dependency-ordering-claims"
description: "The changeset and rex.md say siblings in a cycle, and unrelated siblings, keep their stored order; the algorithm (Kahn's, picking the earliest ready sibling, otherwise the earliest remaining) does not do that. resolveStampActor re-reads config.json, .n-dx.json and .n-dx.local.json on every call, so its 'cached process-wide' comments are stale, and the attribution docs name only the legacy config files, not the .ndx/ layout ones."
acceptanceCriteria:
  - "rex.md and the changeset describe the ordering the algorithm produces"
  - "resolveStampActor's comments match its behaviour"
  - "The attribution docs name the config files on both layouts"
priority: "low"
source: "ndx-adversarial-review"
---
