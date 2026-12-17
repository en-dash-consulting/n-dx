---
id: "c17b726e-c51c-4b60-9b14-12d2371e0f5f"
type: "task"
title: "Describe the loopback tool network as the standing default, not an interim grant"
slug: "describe-the-loopback-tool-network-as"
shortTitle: "Loopback described as standing default"
summary: "Updates the docs and code comments so they present local-only network access as the lasting default for sandboxed test commands, with what it can and cannot reach on each platform, instead of as a stop-gap."
description: "The user decided the loopback tool network (commit b4627ff42, task 69b4370d) is the standing approach, not an interim grant until 9a63b049. b4627ff42 wrote \"interim\" wording in packages/llm-client/src/sandbox.ts (header Network bullet: \"an interim grant until the confined loopback validation change (9a63b049) moves required network assertions onto fixtures the run owns; the default then returns to `none`\"), packages/hench/src/guard/git-hooks.ts, README.md (OS sandbox section), SECURITY.md, and .changeset/sandbox-loopback-tool-network.md (\"This is an interim grant until confined loopback validation moves required network tests onto fixtures the run owns\"). Rewrite each to state the per-platform reach as the accepted design: on Linux a private per-run loopback (bwrap --unshare-net) that reaches no host listener; on macOS Seatbelt can name an exact port but not a range or the run's own ephemeral listeners, so loopback reaches every listener on the host's loopback, which is the accepted trade-off; operators who want loopback denied on macOS set sandbox.network to none. Narrowing macOS further where Seatbelt can enforce it stays with change 9a63b049 and may be mentioned as possible future narrowing, not as a planned return to none. Keep the changeset's existing package list and its user-facing structure (per .claude/skills/ndx-release-notes/SKILL.md)."
acceptanceCriteria:
  - "sandbox.ts, git-hooks.ts, README.md, SECURITY.md and the changeset no longer call loopback interim or say the default will return to none; they state the per-platform reach (private per-run loopback on Linux, host-wide loopback on macOS as the accepted trade-off)."
  - "No behaviour change: no source logic, profile rule or test assertion changes."
  - "No test is skipped, excluded or weakened and no timeout is raised."
priority: "high"
tags:
  - "hench"
  - "llm-client"
  - "sandbox"
  - "docs"
source: "ndx-capture"
blockedBy:
  - "69b4370d-d294-4278-8f96-50d607289c73"
---
