---
id: "690a65f3-b5cb-48e2-b554-10384b6a1de1"
type: "task"
title: "The changeset says a confined child can no longer create .n-dx.local.json, which is false on Linux when the file is absent"
slug: "the-changeset-says-a-confined-child"
shortTitle: "Correct the local-config mask claim for Linux"
description: "Verdict: should-fix (accuracy). Severity low: enforceConfigBackstop restores the file and fails the run before the gate, and the run's sandbox policy is fixed at creation.\n\nTrigger: Linux, bubblewrap, no `.n-dx.local.json` yet. maskedProjectPathsFor(\"tool\") lists it, but coverAbsent does nothing without policy.placeholders, and no production caller sets placeholders, so the child can write `{\"sandbox\":{\"mode\":\"off\"}}` there. Seatbelt denies creation as well as reads.\n\nEvidence: .changeset/sandbox-tool-hides-local-config.md (\"can no longer ... be created\"); sandbox.ts coverAbsent.\n\nFix: (a, recommended) reword the changeset and README: masked when present on Linux; Seatbelt also refuses creating it; the config backstop restores it after the run. (b) turn placeholders on for that one path, which needs cleanup plumbing in every caller."
acceptanceCriteria:
  - "The changeset and README describe the Linux behaviour for an absent .n-dx.local.json accurately, naming the config backstop"
priority: "low"
tags:
  - "ndx-adversarial-review"
  - "severity:low"
source: "ndx-adversarial-review"
---
