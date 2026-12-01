---
id: "86c79414-b559-4fb9-b234-f3c85cdb1f60"
type: "task"
title: "Show inbox items on top of Plan and drag them into product areas"
slug: "show-inbox-items-on-top-of-plan-and"
summary: "When the Inbox filter is on, unplaced changes appear at the top of the Plan page and can be dragged onto a product area to place them."
description: "Today inbox items are not surfaced first when the Inbox is clicked/filtered. Render them in a section above the product areas and support dragging one onto an area; the drop records placement through the same server path as rex place_change."
acceptanceCriteria:
  - "With the Inbox filter active, inbox changes render in a section above all product areas"
  - "Dragging an inbox change onto a product area places it there (needsPlacement cleared) via the same server-side placement logic as place_change"
  - "A dropped item disappears from the inbox section and appears under the target area without a full page reload"
  - "A failed placement shows an error and leaves the item in the inbox"
priority: "high"
tags:
  - "design-review"
  - "web"
  - "plan-page"
source: "ndx-capture"
---
