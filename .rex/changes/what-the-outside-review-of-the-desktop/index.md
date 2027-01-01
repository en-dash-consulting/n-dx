---
id: "8bd1df2b-44d4-4ebc-b1c2-349a7f0b73ca"
type: "change"
title: "What the outside review of the desktop stack found is put right"
slug: "what-the-outside-review-of-the-desktop"
summary: "An outside review read the eight pull requests of the simplified desktop app. What it found, and what checking it turned up, is corrected in the pull request where each problem starts."
intent: "On 2026-12-31 the pull requests 1283 to 1295 were reviewed by Codex. Each of the 49 findings that still applied was checked against the code, nearly all by running it: 46 are real, 3 partly, none wrong. Checking turned up 8 more. Each task below names the pull request its work starts from. It is done on that pull request's branch and merged up through the ones above it, so no part reaches main with a problem that is known.\n\nOn 2027-01-01 the corrected pull requests were read again. Seven of the twelve new findings were not covered yet. One was this plan's own: it named files nobody else has, and `docs/architecture/desktop-new-look.md` now holds what they said. The others are the last tasks below. Two of them, news from while notifications were off and the Guide covering a page in a narrow window, had been left open before and are corrected after all.\n\nThe CI job of the browser check is adapted when main is merged."
acceptanceCriteria:
  - "Every finding that was confirmed has a test that failed before its correction"
  - "Each correction is in the pull request where its problem starts and in every one above it"
  - "Nothing a person has in the folder, staged or not, ignored or not, is lost, replaced or committed without being said"
touches:
  - "d364ce64-0c5a-4c60-b99c-91094a43d2c1"
priority: "high"
source: "ndx-capture"
---
