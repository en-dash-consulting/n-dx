---
id: "17498845-f68d-4e06-9b08-4f735202a409"
type: "task"
title: "Fix the Retry button in the Shipped section"
slug: "fix-the-retry-button-in-the-shipped"
summary: "Fixes the Retry in the Shipped section, which today cannot be clicked, so a failed load can be retried."
acceptanceCriteria:
  - "Retry in the Shipped section is clickable and keyboard focusable"
  - "Clicking Retry re-fetches the Shipped data and shows a loading state"
  - "On success the section renders the data; on failure the error and Retry remain"
  - "A test covers a failed load followed by a successful retry"
priority: "high"
tags:
  - "design-review"
  - "web"
  - "work-page"
  - "bug"
source: "ndx-capture"
---
