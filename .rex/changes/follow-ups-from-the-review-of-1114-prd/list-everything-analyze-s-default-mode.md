---
id: "9c45b0d1-c7d0-4a9f-be7e-fb0390bfa73b"
type: "task"
title: "List everything analyze's default mode sends to a model"
slug: "list-everything-analyze-s-default-mode"
description: "The Model use list is incomplete: judgment evidence also carries exported symbol names, exported declaration names and test file names (zone-symbols.ts via enrich-judge.ts), and the primer sends CONTEXT.md. 'Source file bodies are not sent' is still true."
acceptanceCriteria:
  - "The Model use section names symbol names, declaration names, test file names and CONTEXT.md"
  - "tests/integration/analyze-help-parity.test.js still passes"
priority: "low"
source: "ndx-adversarial-review"
---
