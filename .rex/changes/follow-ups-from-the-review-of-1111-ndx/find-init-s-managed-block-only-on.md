---
id: "d4141231-2304-430f-b47a-cc8dd8fba94f"
type: "task"
title: "Find init's managed block only on whole marker lines outside code fences"
slug: "find-init-s-managed-block-only-on"
description: "findManagedBlock (packages/core/assistant-assets.js:443-460) has three edge cases. The end marker is found with indexOf anywhere (line 448), so generated text that quotes it would leave the old block's tail behind on each re-init. Markers inside a fenced code block are taken as the managed block, so a user's documented example above the real block is replaced and the real block is never updated again. A UTF-8 BOM or indentation before the begin marker (line 444) hides the block, so init appends a second full one."
acceptanceCriteria:
  - "Begin and end markers match only as whole lines, tolerating a leading BOM"
  - "Markers inside fenced code blocks are ignored"
  - "Tests cover a quoted end marker, a fenced example above the block, and a BOM-prefixed file"
priority: "medium"
source: "ndx-adversarial-review"
---
