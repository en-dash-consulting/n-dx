---
id: "a42ba402-7519-4a80-93db-ea48268ae2f5"
type: "task"
title: "Say when an include's candidates cover the whole repository"
slug: "say-when-an-include-s-candidates-cover"
description: "After the rebase, an include whose pattern matches the whole repository (main's matchesRepositoryWide) lists 50 arbitrary files with truncated: true. A reader cannot tell a narrowed list from a whole-repository one."
acceptanceCriteria:
  - "A whole-repository include is marked as such in sites.json instead of listing arbitrary candidates"
  - "A test covers it"
priority: "low"
source: "ndx-adversarial-review"
---
