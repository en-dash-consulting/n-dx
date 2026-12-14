---
id: "79965f91-81a5-46b8-884f-00e2f4f76dfd"
type: "task"
title: "Make a site's notice code match how the console counts it"
slug: "make-a-site-s-notice-code-match-how"
description: "The code field is documented as 'the pack notice that counts the site', but a database-fed site is counted by two notices, so totals grouped by code do not match the console. Decide the shape before the names are frozen."
acceptanceCriteria:
  - "Either a site carries every notice code that counts it, or the doc states which single notice code is recorded and that totals by code differ from the console"
  - "A test covers a database-fed site"
priority: "medium"
source: "ndx-adversarial-review"
---
