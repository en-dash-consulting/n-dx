---
id: "e66cf08b-d060-48af-9f94-452dc18c0a43"
type: "task"
title: "Delete v1 paths from hench, graview and core"
slug: "delete-v1-paths-from-hench-graview-and"
summary: "Removes the old-format handling left in the agent, the product map and the ndx command line, so each follows only the current PRD layout."
description: "Stage 3. It runs before 73ebc410, which removes the rex exports this code imports.\n\n- **hench.**\n  - `uncommitted-work-gate.ts` (`reviewDedupeDir`, `reviewInboxDir` taking `\"v1\" | \"v2\"`) and `cli-loop.ts:1967`, which pass `prdLayout`'s answer; with v1 gone they need no layout parameter, and \"none\" never reaches review.\n  - `shared.ts`'s `.rex/prd_tree` staging, in completion-metadata and `commitResetDeferredChanges`.\n  - `run.ts`'s v1 `findNextTask` path, its `--reset-deferred` staging, and its `checkTreeConformance` import.\n  - `review-repairs.ts`, `adversarial-review.ts`'s prd_tree folder path, and `planning/prompt.ts`.\n\n  - `tree-meta.json` (capability 9cea889f c1–c3). It is the v1 tree's sidecar, and the v2 writer never writes it. Hench lists it as a PRD commit path in `PRD_WRITE_PATHS` (uncommitted-work-gate.ts), stages it and includes it in the completion commit and commit prompt (shared.ts, around lines 2478–2494), and re-exports `TREE_META_FILENAME` from `prd/rex-gateway.ts`. Drop it from all of these along with the prd_tree entry, and drop the gateway re-export; file-classifier.ts only mentions it in a comment.\n\n  - The epic modes (capabilities be267023, 9cea889f c6 and c7). `refuseEpicFlagsOnV2` refuses `--epic` and `--epic-by-epic` on v2, so `runEpicByEpic` and the epic scoping in run.ts are unreachable. Delete them, but keep parsing both flags and refusing them with today's message (be394022 c4). Drop them from hench's and core's help, which still advertise them.\n  - `tools/rex.ts`'s `!v2` cascade through `reconcileAutoCompletions` (03266251 c16).\n\n  Stage only product/ and changes/. Keep `isRootLevel`/`isWorkItem` where they serve the internal projection.\n- **graview** (outside the freeze). Snapshot and emit `layout: \"v1\" | \"v2\"` (`emit.ts`, `snapshot.ts`, cli/index.ts message), and the v1-only proposed product layer (`sources/proposed.ts`, and the `codeFiles` path in `sources/requirements.ts`), with the `mapProposed` fact and `proposed` fields in `n-dx.graview.json`, their use in graview-face's home screen, and the `graview.proposeProductLayer` setting (1fadb108 c44). Drop `layout` from the snapshot or narrow it to \"v2\" | \"none\", keeping today's result for a project with no PRD, and update graview-face if it reads the field.\n- **core.**\n  - `sample-app.js` `installV1Items`/`removeV1Items`. migrate-chain.js keeps its steps.\n  - The `rex-prd` merge driver, which is pinned only to `prd_tree/**`: drop the pin from `gitattributes-pins.js` and its `merge.rex-prd.*` git config registration. `ndx init` removes both from projects it wrote them into. A stale pin left behind is harmless: with no driver configured git falls back to its text merge, and v2 projects have no prd_tree/ files.\n  - Re-check help.js and `ndx init` text for v1 mentions.\n  - Do **not** delete `pair-programming.js`'s PRD excerpt. 6f000f83 makes it read v2.\n\nba56b7e6 already removes the hench slug-migration tests. Delete the remaining v1-only hench tests listed in the hench stage-1 task log, plus the merge-driver pin tests."
acceptanceCriteria:
  - "hench source has no prd_tree path, no v1/v2 layout parameter and no `checkTreeConformance` import; completion and reset-deferred commits stage only product/ and changes/"
  - "graview emits no v1 layout and has no v1-only source; graview and graview-face tests pass"
  - "core's sample app has one (v2) install and remove path; `ndx migrate` is unchanged"
  - "`ndx init` no longer writes the rex-prd merge pin or its git config, and removes both where an earlier init wrote them"
  - "Every deleted test is of behaviour this task removes on purpose (v1 staging cases listed in the hench stage-1 log, and the merge-pin tests) and is named, with that behaviour, in the commit message; required tests (TESTING.md) are untouched"
  - "hench, graview and core suites, cli-dev.test.js and scheduler-startup.test.js pass; patch changesets for the touched scoped packages"
  - "hench source no longer names `tree-meta.json` or imports `TREE_META_FILENAME`; the completion gate, completion commit and commit prompt cover only product/ and changes/"
  - "`ndx work --epic-by-epic` and `--epic` are still refused with the message that v2 has no epic level, neither appears in help, and no epic loop code is left in hench; graview declares no proposed map"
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
