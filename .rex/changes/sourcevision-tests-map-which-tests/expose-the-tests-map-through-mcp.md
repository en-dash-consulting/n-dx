---
id: "c49d7763-04d0-45b3-af08-b9c8c75c20f7"
type: "task"
title: "Expose the tests map through MCP: testedBy on get_file_info and a get_tests_map tool for a file or zone"
slug: "expose-the-tests-map-through-mcp"
shortTitle: "Tests map over MCP"
summary: "Lets an AI assistant ask which tests cover a file or a zone before it changes code."
description: "In `packages/sourcevision/src/cli/mcp.ts` (and wherever `freshData()` loads data files, so tests.json is read and refreshed like the others):\n- `get_file_info` adds `testedBy` (the source entry's list: test, tier, direct) for a source file, and for a test file its tier, reach and behaviours. When tests.json is absent, say so in the result (`testedBy` omitted plus a note to run analyze), never an error.\n- New tool `get_tests_map` taking exactly one of `path` or `zone`: for a file, its source or test entry; for a zone, the zone's source files with `testedBy` and untested exports, and the test files in the zone, plus counts. Unknown path/zone returns the same not-found shape the other tools use.\n- Register it everywhere MCP tools are listed or counted (tool lists in tests, the HTTP transport, any tool manifest).\n\nDocs, all within size budgets: README's sourcevision MCP tool list; `packages/core/assistant-assets/project-guidance.md`'s Sourcevision MCP tools list (one line), then `ndx init --no-commit .` to regenerate the root CLAUDE.md/AGENTS.md (`tests/e2e/agents-md-size-budget.test.js` and `instruction-alignment.test.js` must pass); `docs/packages/sourcevision.md` for the tool.\n\nTests: extend the existing MCP tool tests (no network: use the in-process transport the existing tests use). Patch changesets for `@n-dx/sourcevision` and `@n-dx/core` (assistant assets)."
acceptanceCriteria:
  - "`get_file_info` returns a `testedBy` list for a source file, and a `get_tests_map` MCP tool returns the map for a file or a zone, each covered by MCP tests"
  - "With no tests.json both tools answer with a note, not an error"
  - "The tool is listed in README, project-guidance.md and the regenerated CLAUDE.md/AGENTS.md, and the size-budget and instruction-alignment tests pass"
priority: "medium"
tags:
  - "sourcevision"
  - "testing"
  - "mcp"
blockedBy:
  - "c3795b0a-7e1c-4692-8187-f213ea64e281"
---
