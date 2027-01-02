---
id: "1af4dd68-c7b2-4963-acb0-af0008a6c6b5"
type: "change"
title: "Close the gaps review found in the faster command starts"
slug: "close-the-gaps-review-found-in-the"
summary: "Fixes three weak spots found in review before the faster commands ship: the release step can't alter a developer's own copy, a failed attempt is fully undone, and a busy dashboard stays within its limit on open files."
intent: "Review of PR 1277 found three gaps in \"Make rex and hench commands start faster in released builds\", each reproduced on dd443bd3f. They are fixed on the same branch, before that PR merges.\n\n- `scripts/bundle-clis.mjs` refuses only when the package folder itself is in the checkout, not when its `dist` links there.\n- The same script stops rolling back at the first package it cannot restore.\n- Two reads at the start of `loadPrdModel` bypass the process-wide read limit: 64 overlapping loads had 80 reads in flight against a limit of 32."
acceptanceCriteria:
  - "Each of the three reproductions from the review no longer happens, and a test covers each"
  - "The behaviour and output of rex, hench and ndx commands are unchanged"
touches:
  - "d364ce64-0c5a-4c60-b99c-91094a43d2c1"
  - "6e8679d3-2efa-4b4b-b6b6-d7b23f422a71"
priority: "high"
discoveredFrom: {"item":"22f42ba0-4e18-404f-b493-29f7e40d0fbe"}
tags:
  - "review-fix"
source: "ndx-capture"
---
