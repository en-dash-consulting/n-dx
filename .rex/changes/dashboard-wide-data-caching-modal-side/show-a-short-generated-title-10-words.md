---
id: "961dfc0c-d140-4504-8d13-40c8efbe7001"
type: "task"
title: "Show a short generated title (10 words or fewer) outside the detail panel"
slug: "show-a-short-generated-title-10-words"
summary: "PRD items show a short, distinct title of ten words or fewer everywhere except their open detail panel, which keeps the full title, so lists are easier to scan."
description: "Distinct from the existing summary field (1-2 sentences). Generate a short title at capture/edit time (LLM where available) and store it on the item; fall back to a deterministic truncation of the full title when generation is unavailable."
acceptanceCriteria:
  - "Each PRD item can carry a short title of at most 10 words, stored with the item"
  - "The short title is generated when an item is created or its title changes, with a deterministic truncation fallback when no LLM is available"
  - "Every dashboard surface outside the open detail panel shows the short title by default"
  - "The open detail panel shows the full title"
  - "Existing items without a short title fall back to the truncation without errors"
priority: "medium"
tags:
  - "design-review"
  - "web"
  - "rex"
source: "ndx-capture"
---
