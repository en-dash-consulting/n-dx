---
id: "bc6786b9-fd24-4bfd-8d4f-f0a9a2c1064f"
type: "change"
title: "Classify assign_to_branch in the hench MCP authority contract inventory"
slug: "classify-assign-to-branch-in-the-hench"
shortTitle: "Classify assign_to_branch in MCP contract"
summary: "The new branch-assignment tool must be listed in the independent record of what each assistant role may call. Until it is, three contract tests fail after main merged into the work-sets PR."
intent: "Merging main into #1010 (feat/work-sets-record, merge e1f8d062f) brought in #1201's independent rex MCP inventory (tests/helpers/hench-mcp-contract.js). The live rex server now also exposes assign_to_branch, so three root tests fail on tool-list parity: tests/unit/hench-mcp-contract.test.js, tests/e2e/codex-mcp-contract.test.js and tests/e2e/mcp-transport.test.js. docs/architecture/hench-mcp-access.md says #1010 must classify assign_to_branch explicitly and keep it outside the unattended read grant. Ryan decided on 2026-12-17: classify it as persist. It always writes state.yaml delivery rows, has no preview mode, and rex's own mcp-tools-access.test.ts already marks it write."
acceptanceCriteria:
  - "assign_to_branch is listed in MCP_CONTRACT.rex.persist in tests/helpers/hench-mcp-contract.js, and in no read or mixed list"
  - "docs/architecture/hench-mcp-access.md records the classification in place of the 'If #1010 introduces assign_to_branch' note"
  - "assign_to_branch stays out of hench's AGENT_REX_MCP_TOOLS and out of every unattended read grant"
  - "tests/unit/hench-mcp-contract.test.js, tests/e2e/codex-mcp-contract.test.js and tests/e2e/mcp-transport.test.js pass; no test is skipped, weakened or deleted, and no timeout is raised"
  - "No product code changes"
touches:
  - "1bb0333a-d834-4e68-81d6-d728c2f8fcef"
  - "7e14ce05-95ad-4fa4-adc9-73d0c6742566"
priority: "high"
discoveredFrom: {"item":"79595df8-b15d-4de9-8306-1f4b2836c917"}
tags:
  - "hench"
  - "rex"
  - "mcp"
---
