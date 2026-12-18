---
id: "feb19ddd-ff55-437b-952f-756c225b5d73"
type: "task"
title: "Drop main-completed items from Codex hardening slots 2, 3 and 6 and restack the plan on main 7e6097a3c"
slug: "drop-main-completed-items-from-codex"
summary: "Takes three already-finished items out of the hardening plan and updates its documents to match today's main."
description: "PRD and coordination-document work only; change no package source and nothing under .rex/product/. Main completed 054e2c9c (slot 2), cde3b8f7 (slot 3) and 5e12c9b2 (slot 6) on 2026-12-02 in 48304632b, cb21e6073 and beee0ca75. The #1104 rebase already kept main's state.yaml for them (completed, no assignee). (1) Through supported rex operations (edit_item / rex update), never hand edits, remove what #1104 added to those three items' Markdown: the codex-hardening and slot-N tags, the run block, blockedBy, and the touches #1104 appended (keep the touches they had on main). (2) Rewire the open tasks that named them as their ordering edge to the remaining predecessor in the same slot: 04dc7d8a was blockedBy 054e2c9c and should be blockedBy 946c5cd9; 64c4375c was blockedBy cde3b8f7 and should be blockedBy 262fd7de; 5992c343 drops 5e12c9b2 and keeps 97acf4e3. Check the work order in docs/coordination/codex-hardening-stack.md before rewiring. (3) Re-check 97acf4e3 (slot 6) against current main: the file it cites, packages/web/src/viewer/views/tooling-summary.ts, was deleted in d0f11344b. Find where the Sidecar tooling vendor label lives now and record whether the defect still reproduces, in the item's description and the backlog table. Do not change its status. (4) Update docs/coordination/codex-hardening-stack.md (baseline section, work-order table rows 2, 3 and 6, backlog reconciliation rows) and docs/coordination/codex-hardening-support-matrix.md so that no slot assigns a completed item, and add a dated restack note naming main 7e6097a3c and the user's 2026-12-04 decision to keep main's completed state. Leave codex-hardening-pr0-validation.json and codex-hardening-pr1-startup.md as historical records. Out of scope: publishing of docs/coordination on the docs site, PR #1107 code, and any slot beyond these edits."
acceptanceCriteria:
  - "054e2c9c, cde3b8f7 and 5e12c9b2 stay completed and carry none of the tags, run block, blockedBy or extra touches that #1104 added; their Markdown matches origin/main apart from lastModified-style bookkeeping"
  - "04dc7d8a is blockedBy 946c5cd9, 64c4375c is blockedBy 262fd7de, and 5992c343 is blockedBy 97acf4e3 only; rex validation reports no new cycle, DAG or schema errors"
  - "codex-hardening-stack.md and codex-hardening-support-matrix.md assign none of the three completed items to a slot and name main 7e6097a3c as the restack base"
  - "97acf4e3's description and backlog row cite the current main code for the Sidecar tooling label and say whether the defect still reproduces"
  - "No file outside .rex/changes/ and docs/coordination/ changes; tests/e2e/cli-dev.test.js and tests/integration/scheduler-startup.test.js pass"
priority: "high"
source: "ndx-capture"
---
