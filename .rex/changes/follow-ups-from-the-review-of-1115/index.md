---
id: "5263f913-b1aa-4b70-a2ac-05399dc3a1a2"
type: "change"
title: "Follow-ups from the review of #1115: analyze without init and workspace discovery"
slug: "follow-ups-from-the-review-of-1115"
summary: "ndx analyze can now run without init and write only its own folder, but a committed symlink can send its writes outside the repository, running it in the home folder writes into n-dx's own data, and discovered repositories go stale. Close those gaps."
intent: "Adversarial review of PR #1115 (feat/analyze-without-init, change dda019c0 'Analyze a repository without ndx init, writing only to its own output folder, and discover many at once'). The rebase-time test breakage is already fixed on the branch. The code these tasks fix lands with #1115; start them once it has merged."
touches:
  - "b9d3a37a-9227-4a10-87ba-de286cec7fac"
priority: "high"
source: "ndx-adversarial-review"
---
