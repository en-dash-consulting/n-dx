---
id: "2215dc25-a74c-4d10-a992-7bde505968a9"
type: "task"
title: "Explain refused Git metadata during confined validation"
slug: "explain-refused-git-metadata-during"
shortTitle: "Explain Git validation refusals"
summary: "Help operators distinguish a broken project link from a setting that prevents validation. Give them a safe next step without exposing private values."
description: "Address the diagnostic on #1185 and reconcile #1187 after verifying both fixes. A healthy worktree list cannot explain a rejected config file. Carry a bounded verification reason into failed validation, distinguish metadata and configuration errors and surface the actionable reason ahead of generic Git output. Required listener availability is tracked separately under Rex 9a63b049."
acceptanceCriteria:
  - "Distinguish a nonreciprocal worktree link, unsafe metadata, unavailable metadata and refused config. Name only fixed file labels and safe known keys. No raw values, paths, dynamic subsections, credentials or terminal controls in the generated hint."
  - "A failed confined Git read reports the actionable cause in the run record and CLI. Keep unrelated assertions distinct and preserve command exit, queue and launch semantics. Never retry unconfined or grant broader access."
  - "Recheck both desktop worktrees and native negative fixtures, rerun scoped and startup checks and document observed results and remaining loopback scope in the validation chain before final completion."
priority: "high"
tags:
  - "hench"
  - "validation"
  - "worktrees"
source: "ndx-capture"
blockedBy:
  - "d85e51df-0ec8-4141-a4b6-538170d845d8"
---
