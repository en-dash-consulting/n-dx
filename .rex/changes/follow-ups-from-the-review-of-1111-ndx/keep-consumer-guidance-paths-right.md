---
id: "1bf0cd10-4533-4363-a61d-6616adb7abbf"
type: "task"
title: "Keep consumer guidance paths right after ndx migrate-layout"
slug: "keep-consumer-guidance-paths-right"
description: "Consumer guidance names {{rexDir}} paths resolved at init time (packages/core/assistant-assets.js:361-379), and packages/core/migrate-layout.js does not rewrite CLAUDE.md or AGENTS.md. After migrating, CLAUDE.md still says .rex/product/ until init runs again. Before #1111 CLAUDE.md was layout-independent."
acceptanceCriteria:
  - "After ndx migrate-layout, the managed block names the new layout's paths, or migrate-layout tells the operator to re-run init"
  - "A test covers the migration"
priority: "low"
source: "ndx-adversarial-review"
---
