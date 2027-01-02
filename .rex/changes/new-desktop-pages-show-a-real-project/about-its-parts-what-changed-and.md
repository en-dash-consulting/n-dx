---
id: "0ed33e36-dd85-47c2-b1ea-6e14ba3856ec"
type: "task"
title: "About, its parts, What changed and Pending work"
slug: "about-its-parts-what-changed-and"
summary: "What the project is, what it does part by part, what was kept and when, and everything still to come."
description: "Bring over About and its map of buildings (`pages-product.tsx`, `product-map.tsx`, `iso.tsx`), a part's own page, What changed (`changes.tsx`) and Pending work with its list and map (`pages-product.tsx`), from the store.\n\nReal projects are bigger than the sample: About must read well with 20 parts and 150 abilities (group, then show more), Pending work with 300 requests (search, filter by part, 30 at a time), What changed with 200. Give the map a layout that fits any number of parts up to 24 and falls back to the list above that. A long title wraps to two lines and is never cut in the middle of a word. A sketch is drawn only when the record has one; otherwise the row has none, not an empty frame. When `more` counts older kept requests, What changed says how many are not shown.\n\nCorrecting is drawn only when its acts are in `can`."
acceptanceCriteria:
  - "This repository's own plan opens on About, a part, What changed and Pending work without overlap, cut words or sideways scrolling at 1360 and 930 px wide"
  - "Pending work filters by part and by words, and shows 30 at a time"
  - "The map draws every part or gives way to the list"
  - "Counts on the pages equal the counts in the answer"
  - "A test draws each page with 1 part, 24 parts and none"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "15c9289f-0a9b-4919-a538-4ac14d730977"
---
