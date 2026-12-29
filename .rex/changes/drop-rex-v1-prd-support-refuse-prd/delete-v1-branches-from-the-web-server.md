---
id: "617bd5e3-bca8-4600-a7e5-a2c180259e04"
type: "task"
title: "Delete v1 branches from the web server routes and dashboard views"
slug: "delete-v1-branches-from-the-web-server"
summary: "Removes the dashboard's second set of screens and server answers for old-format projects, which no project can reach any more, so each screen has one version to maintain."
description: "Stage 3. It runs before 73ebc410, which removes the rex exports this code imports. About 25 server files and 30 viewer files branch on the layout.\n\n- **Server.** Examples: routes-rex/product.ts, placement.ts, product-areas.ts, apply.ts, health.ts, people.ts, reads.ts, items.ts, routes-hench.ts, routes-hench-prep.ts, routes-live-task.ts, routes-live.ts, routes-sidecar.ts, routes-status.ts, routes-validation.ts, routes-rex-analysis.ts, prd-io.ts, merge-history.ts, branch-health/conflicts.ts, sidecar/* and start.ts. Also the plan-queue `{layout:\"v1\"}` answer that #1235 added. Three files import rex exports that 73ebc410 removes:\n  - `start.ts`: drop its `ensureLegacyPrdMigrated` call, its v1 cache branch that reads `tree-meta.json`, and the `.rex/` watcher's `prd.md`, `prd_*.md` and `tree-meta.json` names\n  - `routes-rex/restore.ts`: delete the restore route and its viewer entry point, because `rex restore` goes\n  - `routes-hench.ts`: drop its `checkTreeConformance` use\n- **Viewer.** Examples: stages.ts `v1Tiles` and `StageDef.v1Tiles`, stage-pages.ts, stage-tiles.ts, stage-side-panels.ts, use-prd-layout.ts, use-project-status.ts, use-product-read.ts, use-live-task.ts, guide.ts, smart-add-input.ts, search-overlay.ts, top-nav.ts, plan-*.ts, inbox*.ts, live-*.ts, product-*.ts, analysis.ts, view-meta.ts, merge-graph.ts and rex-dashboard.ts.\n\nA project with no PRD still reaches this code: `ndx start` runs on a project that has not run `ndx init`, on purpose, and rex's `prdLayout` now answers \"none\" for it (ba56b7e6). So for each `prdLayout(rexDir) !== \"v2\"` / `layout === \"v1\"` arm, delete the v1 answer, and keep or add a \"none\" answer naming `ndx init` wherever a project with no PRD can reach it. Delete an arm outright only where it cannot. In particular:\n- `readQueuePlan` in routes-hench.ts keeps its `layout: \"none\"` answer (\"this project has no PRD yet. Run 'ndx init'\") and drops the v1 one.\n- routes-rex/product.ts's guards are what stop `loadPrdModel` running without product/. On \"none\" they answer the no-PRD empty state instead of calling it.\n- The other server callers to check: placement.ts, apply.ts, product-areas.ts, people.ts, health.ts, routes-status.ts, routes-sidecar.ts, sidecar/change-set.ts, routes-live-task.ts, routes-rex-analysis.ts, routes-validation.ts and start.ts. In the viewer, `use-live-task.ts` and `live-summary.ts` type `prdLayout` as \"v1\" | \"v2\"; it becomes \"v2\" | \"none\".\n- The Product, Changes, Plan, queue and Inbox empty states name `ndx init`, never `ndx migrate`.\n\nDelete the v1-only views and tiles. Where the viewer only needs to know whether a PRD exists, reduce `use-prd-layout` and the server field it reads to that. The HTTP API is not a declared surface; hub extension endpoints are, and keep their shapes. Delete the web tests and Playwright specs listed for deletion in the stage-1 task log.\n\nFollow packages/web/AGENTS.md layering. Verify the dashboard in a browser on a v2 fixture (Plan, Inbox, Live, Product and Analysis pages render) and on a project with no PRD (each page names `ndx init`)."
acceptanceCriteria:
  - "No file under packages/web/src compares a PRD layout to \"v1\" or defines v1-only tiles or views"
  - "web no longer imports ensureLegacyPrdMigrated, getAvailableBackups, restoreFromBackup or checkTreeConformance; the restore route is gone"
  - "Hub extension endpoint responses are unchanged"
  - "Every deleted web test or spec case tests a v1-only view or response this task removes on purpose and is named, with that behaviour, in the commit message; navigation.spec.ts and the other required tests (TESTING.md) are kept and pass"
  - "Web unit, integration and Playwright suites pass, and the main dashboard pages render on a v2 fixture in a browser"
  - "web architecture and gateway policy tests pass; a patch changeset for @n-dx/web"
  - "On a project with no PRD (no product/, prd_tree/, prd.md or prd.json), every dashboard page and the plan-queue answer name `ndx init`, never `ndx migrate`, and no route calls `loadPrdModel` without product/; a test covers it"
priority: "medium"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "v1-removal"
  - "web"
  - "cleanup"
blockedBy:
  - "ed63e266-3588-4cd2-83b1-c6ed30e2af08"
---
