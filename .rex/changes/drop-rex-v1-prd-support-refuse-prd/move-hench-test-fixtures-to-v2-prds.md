---
id: "e09707bc-3101-4c6e-bf02-850b309469e7"
type: "task"
title: "Move hench test fixtures to v2 PRDs"
slug: "move-hench-test-fixtures-to-v2-prds"
summary: "Moves the autonomous agent's tests onto the current PRD format, so its task picking, review and commit steps are tested the way they actually run."
description: "Stage 1. About 67 test files under packages/hench/tests build v1 PRDs (`rex add epic`, `level: \"epic\"`, `.rex/prd_tree` staging paths). Convert them to v2 trees. Pay attention to the tests of the uncommitted-work gate, `commitResetDeferredChanges`, review dedupe and inbox dirs (`reviewDedupeDir`, `reviewInboxDir`), and completion-metadata commits. Today each of these asserts a `prd_tree/` path; on v2 the paths are `product/` and `changes/`, and the v2 assertions must already exist or be added before stage 3 deletes the v1 paths.\n\nTests whose subject is the v1 staging path are listed in the task log for deletion in stage 3; they are not converted."
acceptanceCriteria:
  - "Every hench test whose subject is layout-neutral runs on a v2 tree"
  - "Each hench staging or gate behaviour that has a v1 test also has a v2 test asserting product/ and changes/ paths"
  - "v1-only tests left in place are listed in the task log"
  - "The hench test suite passes; no product code changes"
priority: "high"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "v1-removal"
  - "tests"
  - "hench"
blockedBy:
  - "81171884-128a-407f-93fc-e537e43f2485"
---
