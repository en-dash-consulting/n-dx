---
id: "5ca47d22-4eed-43c3-97bf-4ecff4d31c11"
type: "change"
title: "Follow-ups from the review of #1110: hench's vendor sandbox and confined sign-in failures"
slug: "follow-ups-from-the-review-of-1110"
summary: "The fix that lets the Claude CLI read its keychain login inside hench's sandbox works, but review found that it blames the sandbox for every sign-in failure, can leave tasks silently stuck, and was never proven on a Mac. Fix those before relying on it."
intent: "Adversarial review of PR #1110 (feat/hench-sandbox-keychain-mds, change 68ddc78a 'hench's vendor CLI sandbox lets the Claude CLI read its keychain login on macOS 14'). The code these tasks fix lands with #1110; start them once it has merged. Paths and lines refer to the #1110 head."
touches:
  - "1bb0333a-d834-4e68-81d6-d728c2f8fcef"
priority: "high"
source: "ndx-adversarial-review"
---
