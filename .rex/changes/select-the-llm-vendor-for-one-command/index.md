---
id: "c3afd658-961f-4c24-a073-34cc256fcbbe"
type: "change"
title: "Select the LLM vendor for one command"
slug: "select-the-llm-vendor-for-one-command"
summary: "Choose Codex or Claude for a single run without changing what teammates or other sessions use."
intent: "On main 3901c045b, ndx work --vendor=codex --task=<id> --resolve . still selected Claude when the checkout specified Claude. A vendor-only local override also inherited the standard Claude model. Let users explicitly select a vendor for one invocation, independent of Desktop or terminal, across orchestration and the model-backed Rex and SourceVision commands. Keep vendor separate from cli/api transport and honor authentication, policy, review and test gates."
acceptanceCriteria:
  - "ndx work --vendor=codex and --vendor=claude override local and shared vendor defaults for one invocation. --resolve reports the same active vendor, source, model, transport and reviewer as execution. Omitting the flag preserves current behavior."
  - "Model-backed ndx analyze and plan, ndx rex and ndx sv and their direct CLI equivalents propagate the selection to child commands. Help documents supported commands, precedence and the separate --provider setting."
  - "A compatible explicit model outranks the selected vendor’s saved task and project pins. A Claude default cannot leak into Codex or vice versa. Reject incompatible explicit pins, invalid vendors and unsupported routes before spawning, with no silent fallback."
  - "Regression tests exercise concurrent invocations choosing different vendors, existing CLI login, saved review pins and settings-only resolution. Shared, local and global config remain byte-identical after success, refusal and cancellation."
touches:
  - "e4b6edfe-b8e0-4b6a-87d6-b0a79cca4eeb"
  - "7e14ce05-95ad-4fa4-adc9-73d0c6742566"
priority: "high"
tags:
  - "codex"
  - "cli"
  - "vendor-selection"
source: "ndx-capture"
---
