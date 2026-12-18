---
id: "93975054-79cb-4b56-8722-260f8871d39a"
type: "change"
title: "Review fixes for the unsigned preview pull request"
slug: "review-fixes-for-the-unsigned-preview"
shortTitle: "Preview PR review fixes"
summary: "Fixes four problems a review found in the preview release before it reaches main: the release workflow could carry on when GitHub gave no answer, could sign files it never checked, the app's update message promised more than it can keep, and the plan said the download page had shipped."
intent: "Review of #1222 by ryrykeith (2026-12-17 04:12Z): one must-fix and three should-fix inline comments, all confirmed against a5164096f. The fixes land on #1222 itself, because the preview workflow runs only from main and a follow-up PR would put the broken version guard there first. Item 4 (the download page task 97886758 marked completed and its change d2a623f5 marked done) was fixed by reopening both with rex; the page ships in the separate docs PR from feat/ndx-desktop-preview-docs."
touches:
  - "d364ce64-0c5a-4c60-b99c-91094a43d2c1"
priority: "critical"
discoveredFrom: {"item":"d2a623f5-9390-45c7-96fa-ffccd3ee40b4"}
---
