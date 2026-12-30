---
id: "61903825-3414-4e94-99b6-a126e663b085"
type: "change"
title: "Finish navigation.spec.ts on main: the Plan step still expects the pre-tile Tasks section"
slug: "finish-navigation-spec-ts-on-main-the"
shortTitle: "Finish the navigation browser test: Plan tiles"
summary: "After the three fixes in the earlier change, the dashboard's required browser test passes 54 of 55. The last check still looks for the Plan page's old fold-out Tasks section; it should check the tiles the page has shown since November."
intent: "Follow-up to change 86195bbf, which closed when its last task did although its goal (55/55) was not met. A fourth cause surfaced once causes 1-3 were fixed; it was hidden behind cause 2 in the same test. `navigation.spec.ts:119` \"a bare URL lands on home; a stage tab and a section link update the active view\" expects `.stage-section[data-view=\"prd\"] .stage-section-toggle` on Plan; Plan has rendered a tile grid since 80f82a1a8 (2026-11-05). The page is right; the test is stale. CI runs no Playwright suite, so this is verified locally only. Rules: never skip, weaken or delete a test; never raise a timeout; keep the e2e fixture v1."
acceptanceCriteria:
  - "With a fresh `pnpm --filter @n-dx/web build`, `npx playwright test tests/e2e-ui/navigation.spec.ts` in packages/web passes 55/55 on Chromium 160 (Playwright 1.66.0)."
  - "No test is skipped, weakened or deleted, and no timeout is raised."
touches:
  - "ba50eaa7-5f31-4a8d-9e16-6c452882022e"
priority: "high"
discoveredFrom: {"item":"86195bbf-f67a-4c1a-b3d6-0fd6ace0dac8"}
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "web"
  - "e2e-ui"
  - "required-test"
source: "navigation-spec lane 2026-12-17"
---
