---
id: "4b41a013-dcf5-416a-9a6f-950243668d3f"
type: "task"
title: "Add get_tests_map to the Hench MCP authority contract as a sourcevision read tool"
slug: "add-get-tests-map-to-the-hench-mcp"
shortTitle: "get_tests_map in the Hench MCP contract"
summary: "Main's new list of which project-data tools an unattended agent may call does not know about the tests map tool this change adds, so a test fails. This adds the tool to that list as a read-only lookup."
description: "Found by 882dc137's test gate (run 784e6e10) and confirmed outside the sandbox at 5e5a64e2a (main 3ca256f14 merged in as 5093afe6c). The sourcevision MCP server's tools include `get_tests_map` (added by this change, 122402e9a), but `MCP_CONTRACT.sourcevision.read` in `tests/helpers/hench-mcp-contract.js` (from main's #1201) does not list it. Neither side fails alone; it is the merge of the two. Three root tests read that contract and fail on the same missing entry (full root run at 5e5a64e2a, against origin/main):\n- `tests/unit/hench-mcp-contract.test.js` > \"keeps name-only unattended grants limited to pure lookups\";\n- `tests/e2e/codex-mcp-contract.test.js` > \"tool list parity with manifest > sourcevision: independently pins all tools and resources\";\n- `tests/e2e/mcp-transport.test.js` > \"MCP HTTP transport (e2e) > sourcevision: HTTP exposes the independent inventory and rejects invalid requests\".\n\nChange:\n- Add `get_tests_map` to `MCP_CONTRACT.sourcevision.read` in `tests/helpers/hench-mcp-contract.js`. It is a pure lookup over `tests.json` (no write, no LLM, no network), like `get_route_tree` and `get_readiness`. Check that against the tool's handler in `packages/sourcevision/src/cli/mcp*` before adding it; if it writes or calls out, stop and say so instead.\n- If `docs/architecture/hench-mcp-access.md` or another doc lists the sourcevision read tools one by one, add it there too.\n\nConstraints: change no production file and no n-dx config (`.claude/settings.json`, `.n-dx.json`, `.hench/config.json`, `.mcp.json`). Do not skip, weaken or delete a test, and do not raise a timeout. Do not remove or loosen any other contract entry. No changeset: test-only.\n\nOut of scope: `tests/unit/desktop-preview-workflow.test.js` (main #1222) also fails at 5e5a64e2a, under PR 1's unit-tier guard (it spawns bash). That is PR 1's guard meeting main and is not this task's.\n\nTests: the three above, `tests/integration/hench-mcp-cli-capability.test.js`, and the required `tests/e2e/cli-dev.test.js` and `tests/integration/scheduler-startup.test.js`, in the foreground. Commit before you finish."
acceptanceCriteria:
  - "tests/unit/hench-mcp-contract.test.js, tests/e2e/codex-mcp-contract.test.js and tests/e2e/mcp-transport.test.js pass, with get_tests_map listed under sourcevision's read tools and no other contract entry changed"
  - "get_tests_map is confirmed read-only (no write, LLM or network call) from its handler before it is listed as a read tool"
  - "No production file and no n-dx config changes; no test is skipped, weakened or deleted"
priority: "high"
tags:
  - "mcp"
  - "hench"
  - "merge-interaction"
source: "pr3-882dc137-test-gate"
---
