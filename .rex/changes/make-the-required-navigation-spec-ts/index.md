---
id: "86195bbf-f67a-4c1a-b3d6-0fd6ace0dac8"
type: "change"
title: "Make the required navigation.spec.ts pass again on main"
slug: "make-the-required-navigation-spec-ts"
shortTitle: "Fix the failing navigation browser test"
summary: "The dashboard's required browser test fails all 55 of its checks on main with the current Chromium. This fixes the three real causes behind it: a security-policy entry the new browser rejects, a test still expecting a fourth stage that was removed, and a Live panel that errors on older projects."
intent: "`packages/web/tests/e2e-ui/navigation.spec.ts` is a REQUIRED TEST (TESTING.md § Required Tests). On main 083480a8c with @playwright/test 1.66.0 (lockfile) and its Chrome Headless Shell 160.0.8195.19 (revision 1259), it fails 55 of 55 tests. CI does not catch this: TESTING.md § Browser suites says neither Playwright suite runs under `pnpm test` or in CI, and `.github/workflows/` has no Playwright step. The 55 failures have three independent causes.\n\n1. **CSP (54 tests).** `PAGE_CSP` in `packages/web/src/shared/response-headers.ts:35` lists `ws://[::1]:*` in `connect-src`. Chromium 160 logs \"The source list for the Content Security Policy directive 'connect-src' contains an invalid source: 'ws://[::1]:*'. It will be ignored.\" on every page, and every test that asserts zero console errors fails. The CSP3 host-source grammar has no IPv6-literal form. The token also matches nothing: the project server, the hub and the sidecars bind 127.0.0.1 only (`server/start.ts:95`, `hub/hub.ts:72`, `hub/sidecars.ts:66`), and every viewer WebSocket targets `location.host` (`viewer/base-path.ts:100`, `viewer/hooks/use-hub-session.ts:53`, `viewer/views/task-audit.ts:446`, the live-reload snippet in `server/routes-static.ts`).\n\n2. **Stage cards (1 test).** \"a bare URL lands on home…\" expects 4 `.stage-card`s; Home renders 3. The page is right and the test is stale. e4d0cc896 (2026-11-04) raised the count from 3 to 4 when Tune became a fourth stage. d0f11344b (2026-11-20) then folded Tune into Work on purpose (\"the top nav is Analysis, Plan, Work\"): `STAGE_ORDER` is `[\"analyze\",\"plan\",\"work\"]`, and `home-tune-facts.test.ts` asserts that no Tune card exists. That commit updated the unit tests and `happy-click/shell.spec.ts`, which derive the count from `STAGES`, but missed this hard-coded 4 because the spec does not run in CI.\n\n3. **Ready next on a v1 PRD (3 tests, hidden behind cause 1).** With cause 1 removed locally, `view \"live\"`, `view \"live-task\"` and \"Live pages load at their canonical paths\" still fail on \"Failed to load resource: … 500\". The request is `GET /api/hench/plan-queue`. The e2e fixture is a v1 PRD, and `ndx work --plan-queue` refuses v1 (\"--plan-queue plans a v2 PRD … this project is still on v1\"), so `handlePlanQueue` (`server/routes-hench.ts:1606`) answers 500. Live's Ready next then shows a red alert. This has been user-visible on every v1 project since 3e9a862ed (2026-11-24) turned `hench.readyNext` on by default. It breaks Live capability criterion c53 (\"deep-link /live/task/<id> and /live/analyze with zero console errors\"). The fixture's v1 layout is legitimate: v1 is deprecated but still supported until the next release.\n\nRules for every task: never skip, weaken or delete a test, and never raise a timeout. Keep the CSP as strict as it is today for every origin except the loopback forms the dashboard actually uses. Changeset: a patch for `@n-dx/web` where a task changes product code."
acceptanceCriteria:
  - "`pnpm --filter @n-dx/web build` followed by `pnpm --filter @n-dx/web test:e2e-ui -- tests/e2e-ui/navigation.spec.ts` passes all 55 tests locally on Chromium 160 (Playwright 1.66.0)."
  - "No test is skipped, weakened or deleted, and no timeout is raised."
  - "The PR description records that CI does not run the Playwright suites, so this spec is verified locally only."
touches:
  - "ba50eaa7-5f31-4a8d-9e16-6c452882022e"
priority: "high"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "web"
  - "e2e-ui"
  - "required-test"
source: "navigation.spec.ts investigation 2026-12-17 (found while verifying #1010)"
---
