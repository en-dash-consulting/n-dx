---
id: "6e342bbc-9fe9-474d-a64e-7b5e7984ee48"
type: "task"
title: "Drag Plan items between filters/sections and between product areas"
slug: "drag-plan-items-between-filters"
summary: "Lets the user reorganise the plan by dragging an item to another status section or another product area, instead of editing it field by field."
acceptanceCriteria:
  - "Dragging an item onto a status filter/section updates its status through the same path as update_task_status"
  - "Dragging an item onto another product area re-places it on that area"
  - "Drops that are not allowed (invalid status transition, incompatible target) are refused with a visible reason and no write"
  - "A keyboard alternative (move-to menu) exists for each drag action"
priority: "medium"
tags:
  - "design-review"
  - "web"
  - "plan-page"
source: "ndx-capture"
---
