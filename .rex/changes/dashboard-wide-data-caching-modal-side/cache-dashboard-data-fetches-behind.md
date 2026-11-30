---
id: "428b2a61-1eec-47ae-9b52-32be8214e4fe"
type: "task"
title: "Cache dashboard data fetches behind statistics"
slug: "cache-dashboard-data-fetches-behind"
summary: "Stops the dashboard from loading the same data over and over for its statistics by caching it and refreshing only when something changed."
acceptanceCriteria:
  - "Statistics views share one cached fetch per data source instead of each issuing its own request"
  - "Navigating between pages does not re-fetch data that has not changed"
  - "The cache is invalidated by the existing live-update/WebSocket signals or an explicit refresh"
  - "A test asserts that two consumers of the same data trigger one request"
priority: "high"
tags:
  - "design-review"
  - "web"
  - "performance"
  - "statistics"
source: "ndx-capture"
---
