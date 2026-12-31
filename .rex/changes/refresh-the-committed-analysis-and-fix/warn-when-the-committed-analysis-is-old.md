---
id: "24cd945f-afba-4ade-b601-d2455902f4fe"
type: "task"
title: "Warn when the committed analysis is old"
slug: "warn-when-the-committed-analysis-is-old"
summary: "The saved map of our code went two months without a refresh and nobody was told. A warning in CI makes that visible without blocking anyone."
description: "Read analyzedAt and gitSha from .sourcevision/manifest.json in CI and emit a warning annotation once the baseline is more than 30 days or 1,000 commits old. It never fails the job. Counting commits needs history the checkout may not have; when it is missing, use the date alone and say so."
acceptanceCriteria:
  - "CI shows a warning naming the baseline's age when it is over 30 days or 1,000 commits old"
  - "The warning never fails a job or blocks a merge"
  - "A shallow checkout falls back to the date and does not error"
  - "Tests cover a fresh baseline, an old one and a missing manifest"
priority: "medium"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
