---
id: "d09598e1-97cc-4799-aafd-62d416ff0b63"
type: "task"
title: "Raise the hench llm-gateway export ceiling to 262 for readCodexEffectiveConfig after the rebase onto main"
slug: "raise-the-hench-llm-gateway-export"
summary: "Puts back the gateway limit and docs that this PR's export needs, now that main has raised the same limit."
description: "Approved by the user on 2026-12-09 as the resolution of the rebase conflict in b4b37da55 (fix: preserve Codex executor MCP binding work and open blockers). Main raised the packages/hench/src/prd/llm-gateway.ts export ceiling to 261 (sandbox exports from #1163); this PR re-exports one more name, readCodexEffectiveConfig, and had set the ceiling to 251. The rebase kept main's side of docs/architecture/gateways.md and tests/e2e/architecture-policy.test.js, so the PR's three edits must be re-applied on top of main's text, changing nothing else: (1) tests/e2e/architecture-policy.test.js, the llm-gateway entry in BOUNDARY_FILES: maxExports 261 -> 262, and prepend to main's description: 'Raised from 261 to 262 for readCodexEffectiveConfig: executor MCP routing and private temp validation share the native config reader. '. (2) docs/architecture/gateways.md, the hench src/prd/llm-gateway.ts row in the gateway table: its export ceiling becomes 262 (main's row currently says 258). (3) docs/architecture/gateways.md, after the 'Hench re-exports disableCwdCommandSearch ... (ceiling 252)' paragraph and before the 'Web has no llm-client gateway' paragraph, add: 'Hench re-exports `readCodexEffectiveConfig` (ceiling 262): executor MCP binding and private temp validation share the same bounded native configuration protocol, without copying auth or provider settings.' No package source, PRD item or other test changes; no changeset (docs and policy test only)."
acceptanceCriteria:
  - "tests/e2e/architecture-policy.test.js holds the hench llm-gateway entry at maxExports 262, and its description starts with the readCodexEffectiveConfig reason followed by main's existing text unchanged"
  - "docs/architecture/gateways.md gives the hench llm-gateway row export ceiling 262 and has the readCodexEffectiveConfig paragraph after the disableCwdCommandSearch paragraph"
  - "tests/e2e/architecture-policy.test.js, tests/e2e/cli-dev.test.js and tests/integration/scheduler-startup.test.js pass"
  - "The commit touches only those two files and the task's PRD state"
priority: "high"
source: "ndx-capture"
---
