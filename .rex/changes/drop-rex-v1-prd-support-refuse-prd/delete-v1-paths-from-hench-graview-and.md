---
id: "e66cf08b-d060-48af-9f94-452dc18c0a43"
type: "task"
title: "Delete v1 paths from hench, graview and core"
slug: "delete-v1-paths-from-hench-graview-and"
summary: "Removes the old-format handling left in the agent, the product map and the ndx command line, so each follows only the current PRD layout."
description: "Stage 3.\n\n- **hench.** `uncommitted-work-gate.ts` (`reviewDedupeDir`, `reviewInboxDir` taking `\"v1\" | \"v2\"`), `cli-loop.ts:1967`, `shared.ts`'s `.rex/prd_tree` staging in completion-metadata and `commitResetDeferredChanges`, `run.ts`'s v1 `findNextTask` path and `--reset-deferred` staging, `review-repairs.ts`, `adversarial-review.ts`'s prd_tree folder path, and `planning/prompt.ts`. Stage only product/ and changes/. Keep `isRootLevel`/`isWorkItem` where they serve the internal projection.\n- **graview** (outside the freeze). Snapshot and emit `layout: \"v1\" | \"v2\"` (`emit.ts`, `snapshot.ts`, cli/index.ts message), and the v1-only proposed product layer (`sources/proposed.ts`, and the `codeFiles` path in `sources/requirements.ts`). Drop `layout` from the snapshot or fix it to \"v2\", and update graview-face if it reads the field.\n- **core.** `sample-app.js` `installV1Items`/`removeV1Items`; any remaining prd_tree reads; migrate-chain.js keeps its steps. Re-check help.js and `ndx init` text for v1 mentions.\n\nDelete the v1-only tests listed in the hench stage-1 task log."
acceptanceCriteria:
  - "hench source has no prd_tree path and no v1/v2 layout parameter; completion and reset-deferred commits stage only product/ and changes/"
  - "graview emits no v1 layout and has no v1-only source; graview and graview-face tests pass"
  - "core's sample app has one (v2) install and remove path; `ndx migrate` is unchanged"
  - "Every deleted test is of behaviour this task removes on purpose (expected: hench slug-migration-offer and slug-migration-stops-the-run, about 18 cases, plus v1 staging cases listed in the hench stage-1 log) and is named, with that behaviour, in the commit message; required tests (TESTING.md) are untouched"
  - "hench, graview and core suites, cli-dev.test.js and scheduler-startup.test.js pass; patch changesets for the touched scoped packages"
priority: "medium"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "v1-removal"
  - "hench"
  - "graview"
  - "core"
  - "cleanup"
blockedBy:
  - "ed63e266-3588-4cd2-83b1-c6ed30e2af08"
---
