---
id: "6a7bff07-0812-4c56-b73c-0a0630dee7a7"
type: "change"
title: "The fix session retains permission to commit its own edits"
slug: "the-fix-session-retains-permission-to"
shortTitle: "Fixer can still commit its edits"
summary: "Inherited Claude permissions can still let the fixer commit the work before Hench records it."
intent: "Verdict: must-fix\n\nUse a Claude project whose local permissions authorize staging and commits with the repository directory supplied through Git's -C option. The fixer edits feature.ts and uses those authorized commands. The new deny rules match only when the subcommand immediately follows git. The executor's working directory and Git storage remain writable to the fixer, and its HEAD check only prints a warning. The fixer-created commit stays in history without the review trailers and feature.ts is absent from the snapshot handoff because it is already clean.\n\nEvidence: packages/hench/src/agent/lifecycle/adapters/claude-cli-adapter.ts:177"
acceptanceCriteria:
  - "Prevent the fixer from staging or committing with inherited settings. Hench should retain ownership of the index and commit."
touches:
  - "6eb227af-ffb2-4f39-8f62-d4afbad09a57"
priority: "high"
tags:
  - "ndx-adversarial-review"
  - "severity:high"
source: "ndx-adversarial-review"
---
