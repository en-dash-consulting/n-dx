---
id: "8a2ac2c1-08fa-422e-a389-45435d508f66"
type: "task"
title: "Regenerate the pack goldens for the parse report"
slug: "regenerate-the-pack-goldens-for-the"
description: "Run each language pack's test:update-goldens script (packages/lang-*/package.json, backed by packages/lang-runtime/scripts/update-pack-goldens.mjs) for every pack whose tests/integration/pack-golden.test.ts fails, at least lang-php and lang-python. Review each regenerated golden: the only difference allowed is the new top-level `parse` block (files, sizeLimitBytes, syntaxErrors, oversized, unreadable, notUtf8) that lang-runtime now always returns. Any other difference is a regression to report, not to accept. Do not change pack or runtime code. Add a patch changeset for each pack whose fixtures changed."
acceptanceCriteria:
  - "pack-golden.test.ts passes for every language pack"
  - "The goldens' only change is the parse block"
  - "No source file under packages/*/src changes"
priority: "high"
source: "ndx-capture"
---
