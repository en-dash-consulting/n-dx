---
id: "47163cb6-ef87-4692-bd14-bb2d4436c575"
type: "change"
title: "Refresh the language-pack goldens for the always-present parse report"
slug: "refresh-the-language-pack-goldens-for"
summary: "The change that made every language pack report its parse results, even when clean, did not update the saved expected outputs for the packs, so their golden tests now fail. Regenerate them."
intent: "Follow-up from CI on the versioned-analysis-files change (da77bb00, task 6535016a, commit 'Report parseIssues for every pack that ran, zero counts included'). lang-runtime now always returns the pack's parse report, so each pack's golden facts.json gains a `parse` block (files, sizeLimitBytes, syntaxErrors, oversized, unreadable, notUtf8). tests/integration/pack-golden.test.ts fails for lang-php and lang-python on Linux and Windows CI."
acceptanceCriteria:
  - "Every language pack's pack-golden test passes, with the parse block as the only golden difference"
touches:
  - "b9d3a37a-9227-4a10-87ba-de286cec7fac"
  - "7d36ef27-6a39-42bb-ac8f-39059ac330b2"
priority: "high"
discoveredFrom: {"item":"da77bb00-e07f-4e64-8f47-0edfd6db5e43"}
source: "ndx-capture"
---
