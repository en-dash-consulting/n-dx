---
id: "9329d197-e551-4693-af26-0d5da1272d77"
type: "change"
title: "Fix: the Codex hub candidate test reads the developer's own Codex config and fails when it lists an MCP server"
slug: "fix-the-codex-hub-candidate-test-reads"
summary: "One web test fails on any machine whose personal Codex setup has an MCP server configured, because the test reads that personal setup instead of a clean one. Isolating it stops false failures on developer machines."
intent: "`packages/web/tests/integration/codex-hub-candidate.test.ts`, case \"rechecks aliases before later turns and refuses a substituted snapshot\", expects `candidate.codex.turnConfigFlags()` to be `[]`. On a machine whose `~/.codex/config.toml` declares `[mcp_servers.node_repl]` it returns `-c mcp_servers.node_repl.enabled=false -c mcp_servers.node_repl.command=\"ndx-sidecar-disabled\"`: the Sidecar's rule that disables every MCP server the user's Codex config lists (`llm-client/src/codex-project-config.ts`). The test therefore depends on the developer's Codex home. Seen 2026-12-09 on Windows on branch capture/plan-area-scan-button, and it fails the same way with that branch's changes stashed, so the branch did not cause it. CI has no user Codex config, so it probably passes there; that is not confirmed. Point the test at an empty Codex home (CODEX_HOME or the option the candidate takes), and check the neighbouring cases in the file for the same dependence."
acceptanceCriteria:
  - "The test passes on a machine whose ~/.codex/config.toml declares an MCP server."
  - "The test reads a Codex home it creates itself, never the developer's."
  - "A case covers the other direction: with an MCP server in the test's Codex home, turnConfigFlags returns the flags that disable it."
  - "No other case in the file reads the developer's Codex home."
touches:
  - "1710be37-554f-47bf-a9e0-609a6ab90768"
priority: "medium"
discoveredFrom: {"item":"8fd69c84-eb33-4288-915c-07e679bd918d"}
tags:
  - "tests"
  - "sidecar"
  - "codex"
source: "ndx-capture"
---
