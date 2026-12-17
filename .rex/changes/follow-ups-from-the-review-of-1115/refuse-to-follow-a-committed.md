---
id: "56677fd4-14cb-4b69-aa2e-0b64504777ec"
type: "task"
title: "Refuse to follow a committed .sourcevision or .ndx symlink out of the repository"
slug: "refuse-to-follow-a-committed"
description: "A .sourcevision or .ndx symlink committed in a repository sends analysis writes outside the repository and outside <dir>. After the rebase onto main, one such repository also aborts the whole discover batch."
acceptanceCriteria:
  - "ndx analyze and sv workspace --discover refuse an output folder that resolves outside the analysed repository, naming it, and write nothing there"
  - "In --discover the refused repository is skipped with a reason and the batch continues"
  - "Tests cover both"
priority: "high"
source: "ndx-adversarial-review"
---
