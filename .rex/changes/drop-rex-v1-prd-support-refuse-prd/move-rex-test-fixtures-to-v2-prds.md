---
id: "2b6de98b-641a-494e-a018-2200c52a85f6"
type: "task"
title: "Move rex test fixtures to v2 PRDs"
slug: "move-rex-test-fixtures-to-v2-prds"
summary: "Moves the PRD tool's own tests onto the current format, keeping old-format tests only where the old format is what they test."
description: "Stage 1. About 192 test files under packages/rex/tests build v1 items (`level: \"epic\"|\"feature\"`, `rex add epic`, prd_tree/ paths). Sort them into three groups:\n- **Subject is layout-neutral** (selection, status, health, verify, reshape, MCP tools): convert to a v2 tree, through `packages/rex/tests/fixtures/v2-tree` or the change-layer store.\n- **Subject is v1 behaviour that stage 3 deletes** (FileStore writes, v1 add, slugs, migrate-to-md, parse-md, folder-tree filenames): leave them, list them in the task's log, and they go with the code.\n- **Subject is migration or import-bundle**: keep them on v1, through the shared v1-fixture helper.\n\nUnit tests that build in-memory `PRDItem` arrays to exercise the internal projection (`layer-projection`, `LEVEL_HIERARCHY`) are not v1 support and stay as they are; see the change's out-of-scope note.\n\nLarge: split into several commits by test directory if that helps review. If it runs past one session, record which directories are left."
acceptanceCriteria:
  - "Every rex test whose subject is layout-neutral runs on a v2 tree"
  - "Tests kept on v1 are either migration/import-bundle tests using the shared v1-fixture helper or are listed in the task log as deleted-with-code in stage 3"
  - "`mcp-tools-list-snapshot.test.ts` is unchanged and passes"
  - "The rex test suite passes with no assertion weakened; any test whose v2 port needed a changed expectation says why in its commit"
  - "No product code changes"
priority: "high"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "v1-removal"
  - "tests"
  - "rex"
blockedBy:
  - "81171884-128a-407f-93fc-e537e43f2485"
  - "91548ed8-4bc3-4924-a60d-a5f26db40b32"
---
