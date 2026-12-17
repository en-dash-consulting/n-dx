---
id: "6f000f83-20b3-4abd-b9b2-91e81b331b4b"
type: "task"
title: "Make ndx export, self-heal and the sample app read v2 PRDs instead of prd_tree/"
slug: "make-ndx-export-self-heal-and-the"
shortTitle: "Ten words or fewer, no quotes, no period:"
summary: "Fixes three ndx commands that still look for the old PRD folder: publishing the dashboard fails outright on current projects, and two others undercount or install old-format sample items."
description: "Stage 1. This is a live v2 bug fix, and it lands before the refusal.\n\n- `packages/core/export.js` `runExport` (about line 463) treats a missing `<rexDir>/prd_tree` as a missing prerequisite. On every v2 project `ndx export` fails with \"Missing .ndx/rex/prd_tree … Run 'ndx init' and 'ndx plan' first\". `buildDeployManifest` (line 383) counts `.md` files under prd_tree/, so on v2 `itemCount` is 0. Check for the v2 tree (`product/` or `changes/`) instead, and count v2 work items.\n- `packages/core/cli.js` `countPrdTreeItems` (about line 2866), used by self-heal to report how many items `rex recommend --accept` wrote, walks prd_tree/ only. Count v2 changes and tasks instead; prefer asking rex through a spawn (for example `rex status --format=json`) over walking files, since core is spawn-only.\n- `packages/core/sample-app.js` installs and removes v1 items when the project has no v2 tree (`installV1Items`/`removeV1Items`). Leave the v1 branch for stage 3, but cover the v2 branch with a test if it lacks one.\n\ntests/e2e/cli-export.test.js builds a v1 tree by hand; move it to v2 as part of this fix."
acceptanceCriteria:
  - "`ndx export` succeeds on a v2-only project (product/ and changes/, no prd_tree/) and its deploy manifest reports the v2 item count"
  - "self-heal reports the number of v2 items written on a v2 project"
  - "Each fix has a regression test on a v2 fixture that fails before the fix"
  - "A patch changeset for @n-dx/core describes the export fix in user terms"
priority: "high"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "v1-removal"
  - "core"
  - "bug"
---
