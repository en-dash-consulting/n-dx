---
id: "d8a15160-2d34-419e-9ecc-3dd48ff508a4"
type: "task"
title: "Verify and report the mandatory gate outcome across checkout and trust states"
slug: "verify-and-report-the-mandatory-gate"
shortTitle: "Verify confined gate outcomes"
summary: "Show which checks ran, how long they waited and what the operator can do when a required check is blocked."
description: "Implementation PR 3. Exercise the complete Hench validation path after the preceding fixes, using disposable projects and scripted vendor sessions. Compare equivalent ordinary and linked checkouts. Cover trusted and untrusted command selection without modifying any real trust record. Publish a concise evidence table with revisions, commands, platform and results for the final stack."
acceptanceCriteria:
  - "Run the real gate with scripted Claude and Codex sessions and confirm the same validation rules. A trusted fixture uses its configured command and an untrusted fixture uses safe auto-detection without executing repository-defined overrides."
  - "Expose the selected command and its source, time queued, time executing, exit result and the first useful failure reason in the CLI and persisted run record. Distinguish a failed assertion, inaccessible Git state, denied fixture, timeout and a command that never launched."
  - "Prove a passing gate allows completion, a genuinely failing suite holds completion and a missing required check is visible. Preserve prior explicit skip and launch-failure semantics. Never derive a pass from an unconfined rerun."
  - "Run the required startup suites and scoped regressions. Record a real confined macOS linked-worktree gate outcome with no relaxed safeguards, and compare with the ordinary checkout. Report remaining failures and unsupported platforms separately."
priority: "high"
tags:
  - "hench"
  - "validation"
  - "worktrees"
source: "ndx-capture"
blockedBy:
  - "d06fc868-0781-4a9a-80e4-4434e5f64098"
---
