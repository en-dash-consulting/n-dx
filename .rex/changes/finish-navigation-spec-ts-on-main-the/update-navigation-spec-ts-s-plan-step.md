---
id: "b1f3e483-95a1-49c2-826e-2ae6d9b8c094"
type: "task"
title: "Update navigation.spec.ts's Plan step to the tile layout: the Tasks tile, not a collapsible stage section"
slug: "update-navigation-spec-ts-s-plan-step"
shortTitle: "navigation.spec reads Plan's Tasks tile, not a section"
summary: "One browser test still looks for the Plan page's old fold-out Tasks section, which the page replaced with tiles in November. The test should check the page as it is now, so the whole navigation suite passes again."
description: "With the CSP, stage-card and plan-queue fixes in (10866d852, fd96eb335, 04763bb6c), `packages/web/tests/e2e-ui/navigation.spec.ts` passes 54/55 on Chromium 160 (after `pnpm --filter @n-dx/web build`, then `npx playwright test tests/e2e-ui/navigation.spec.ts` in packages/web). The one failure is `navigation.spec.ts:119`, \"a bare URL lands on home; a stage tab and a section link update the active view\". The stage-card check at the top now passes. Clicking the Plan card goes to `/plan` and lights the Plan tab. Then the test waits for `.stage-section[data-view=\"prd\"] .stage-section-toggle` with aria-expanded=\"true\" and times out: the element is not there.\n\nCause: the test is stale, the page is right. Since 80f82a1a8 (2026-11-05, \"Plan renders Product, Inbox, Open changes and Validation as tiles\"), the Plan stage has `sections: []` in `src/viewer/views/stages.ts` and renders a tile grid (`src/viewer/views/stage-tiles.ts`) with modes Create/Preparation. On a v1 PRD (the e2e fixture is v1, keep it so), Create shows `v1Tiles: [{ view: \"prd\", cols: 8, rows: 2 }, { view: \"product\", ... }]`. The DOM shows a `section.stage-tile[data-tile=\"prd\"]` region named \"Tasks\". Its header button is `.stage-tile-head` (\"Open Tasks\", aria-haspopup=dialog), and its body previews the PRD tree with \"E2E Fixture Epic\" visible. Opening the tile shows a full-screen modal whose `.stage-tile-open-page` (\"Open ↗\") navigates to the view's own page. The `.stage-section-toggle` / `.stage-section-open` collapsible model (stage-pages.ts `Section`) no longer applies to Plan. The cause stayed hidden behind the stale `toHaveCount(4)` stage-card assertion earlier in the same test. `.stage-link-next` (components/stage-links.ts) still exists.\n\nFix the test's Plan step to the current page and keep its intent: Tasks shows the PRD's items on arrival (the tree renders rows, not an empty frame); its own page (`/prd`) shows them and keeps the Plan tab lit; the next-stage link steps on to Work; no console errors. Use the tile's stable hooks (`.stage-tile[data-tile=\"prd\"]`, `.stage-tile-head`, `.stage-tile-open-page`), following the path a user takes to reach the page. Do not change the viewer to suit the test, do not move the fixture to v2, do not raise any timeout (keep 10_000), and do not skip or delete assertions. Check the other tests in the file for the same stale section model; fix only those that fail. Test-only: no changeset."
acceptanceCriteria:
  - "navigation.spec.ts:119 asserts Plan's Tasks through the tile layout (data-tile=\"prd\") and still checks that the fixture epic is visible, that /prd shows it with the Plan tab lit, and that the next-stage link reaches /work with no console errors"
  - "No timeout is raised above 10_000 ms and no assertion is skipped or deleted; the e2e fixture stays v1; no viewer source changes"
  - "With a fresh `pnpm --filter @n-dx/web build`, `npx playwright test tests/e2e-ui/navigation.spec.ts` in packages/web passes 55/55"
priority: "high"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "web"
  - "e2e-ui"
  - "test"
---
