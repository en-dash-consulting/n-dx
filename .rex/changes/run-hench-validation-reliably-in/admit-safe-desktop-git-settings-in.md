---
id: "d85e51df-0ec8-4141-a4b6-538170d845d8"
type: "task"
title: "Admit safe desktop Git settings in confined worktree validation"
slug: "admit-safe-desktop-git-settings-in"
shortTitle: "Verify desktop Git settings"
summary: "Make the same tracked-file checks work in linked projects created by either desktop assistant. Keep private settings protected."
description: "Address the configuration and fixture review on #1185. The current verifier refused all 13 sampled Claude Desktop worktrees with core.untrackedCache enabled. A real tracked-file lookup returned 128 in confinement. Repair the malformed negative fixtures and compare the same checks with the host. Keep all changes in the validation path."
acceptanceCriteria:
  - "Parse a limited set of safe section, key and value combinations, including core.untrackedCache and known inert GitHub CLI, editor and pull settings. Refuse unreviewed settings including arbitrary dashed keys, command execution, includes, hooks and credential-bearing options. No whole-section or whole-directory grants."
  - "Use valid multiline Git syntax in negative tests. Confirm Git parses the intended options, cover safe controls and keep sibling, pointer, symlink, credential and metadata write protections."
  - "Exercise a desktop-style config.worktree in native confinement and compare tracked file and diff results with the host in actual Claude and Codex worktrees. Report unsupported platforms explicitly."
priority: "high"
tags:
  - "hench"
  - "validation"
  - "worktrees"
source: "ndx-capture"
blockedBy:
  - "b9050665-a699-4469-95aa-02b3d3eeca63"
---
