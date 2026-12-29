---
id: "94261a54-734f-44e7-bd3b-5992b6272661"
type: "task"
title: "Carry parseIssues and packs into workspace aggregate output, or document the exception"
slug: "carry-parseissues-and-packs-into"
description: "analyzers/workspace-aggregate.ts:212-250 (aggregateImports) stamps the aggregated imports.json 1.0.0 with no parseIssues (read as 'no pack ran'), and the aggregated manifest (:372-386) has no packs (read as 'predates the field'), even when member analyses ran packs. The aggregator never merged parseIssues, but the docs and changeset now promise otherwise."
acceptanceCriteria:
  - "Aggregated output carries the members' parseIssues and packs, or the docs state that aggregate files do not carry them"
  - "A workspace test checks whichever is chosen"
priority: "low"
source: "ndx-adversarial-review"
---
