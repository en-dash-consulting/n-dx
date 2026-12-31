---
id: "a03135ee-274e-49db-8d23-1f18fcfa6c0f"
type: "change"
title: "Claude fixer still executes commands from the operator's hooks"
slug: "claude-fixer-still-executes-commands"
shortTitle: "Managed hooks still run in the Claude fixer"
intent: "Verdict: must-fix\n\nOn an organization-managed macOS workstation, configure an Edit PostToolUse formatter hook through Claude Code's MDM policy, with no managed-settings.json or drop-ins. Hench's file scan returns undefined and starts the fixer. When the fixer edits feature.ts, Claude runs the managed formatter anyway because --setting-sources excludes user, project and local settings only. If the formatter changes a previously clean helper.ts, the fixer snapshot lists helper.ts and Hench can commit it as a repair.\n\nEvidence: packages/hench/src/agent/lifecycle/claude-managed-hooks.ts:41\n\nThe new startup gate handles managed JSON files. MDM and server-managed settings are separate delivery mechanisms. [Claude Code settings](https://code.claude.com/docs/en/settings#check-what-your-organization-enforces) and [Claude Code hooks](https://code.claude.com/docs/en/hooks#disable-or-remove-hooks).\n\nExpected: Verify the effective managed policy for the restricted session or defer the fix when Hench cannot establish that the session is command-free."
acceptanceCriteria:
  - "A Claude fix session cannot invoke a policy-delivered command hook. When the effective managed settings cannot be checked, defer the findings without running the fixer."
touches:
  - "6eb227af-ffb2-4f39-8f62-d4afbad09a57"
priority: "high"
tags:
  - "ndx-adversarial-review"
  - "severity:high"
source: "ndx-adversarial-review"
---
