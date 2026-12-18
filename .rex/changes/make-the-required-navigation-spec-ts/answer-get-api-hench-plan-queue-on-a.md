---
id: "e53c4b23-13c2-4b0c-92c3-a971ae5e9cfb"
type: "task"
title: "Answer GET /api/hench/plan-queue on a v1 PRD with { layout: \"v1\" } instead of a 500, and show Ready next as unavailable"
slug: "answer-get-api-hench-plan-queue-on-a"
shortTitle: "Ready next says unavailable on v1 PRDs instead of erroring"
summary: "On projects that still use the older PRD layout, the Live page's Ready next panel shows a red error and the server reports a failure. It should say calmly that the panel needs the newer layout and how to migrate, as other v2-only features already do."
description: "`hench.readyNext` has defaulted to on since 3e9a862ed (2026-11-24). On a v1 PRD, `ndx work --plan-queue` exits non-zero (\"--plan-queue plans a v2 PRD (product/ and changes/); this project is still on v1\"). `handlePlanQueue` (`packages/web/src/server/routes-hench.ts:1606`) passes that through as HTTP 500. `ReadyNext` (`src/viewer/views/live-ready-next.ts`) shows it as a `role=\"alert\"` error, and the browser logs \"Failed to load resource … 500\". Once the CSP fix is in, this fails 3 tests in `navigation.spec.ts`, whose fixture is v1 (`view \"live\"`, `view \"live-task\"`, \"Live pages load at their canonical paths…\"). It also breaks Live capability criterion c53.\n\nFollow the existing v1 precedent in `src/server/routes-rex/product.ts:994`, which answers `200 { layout: \"v1\" }` on a v1 tree:\n- Server: when `prdLayout(ctx.rexDir)` is not `\"v2\"`, `GET /api/hench/plan-queue` answers `200 { layout: \"v1\" }` without spawning `ndx work`. Keep 500 for every real failure on a v2 PRD. The Sidecar Guide lens calls `readQueuePlan` (`routes-sidecar.ts:483`); it must keep working and report v1 sensibly. Choose whether the v1 check sits in `readQueuePlan` or in the handler, and say which and why.\n- Viewer: on `{ layout: \"v1\" }`, `ReadyNext` renders a muted `role=\"status\"` note, not an alert, saying Ready next plans v2 PRDs and naming `<cli> migrate` through `resolveCliLabel`/`useCliName`, as other views do. Type the response so the v1 shape is distinct from `QueuePlan`.\n- Do not change the e2e fixture to v2 to hide this. v1 is still supported, and the fixture exercises it.\n\nTests: a server test (beside `route-feature-gates.test.ts`, or a new `routes-hench-plan-queue` test) shows a v1 project gets `200 { layout: \"v1\" }` with no spawn, and a v2 failure still gets 500. `tests/unit/viewer/live-ready-next.test.ts` gains a v1 case that renders the status note and no alert. Add a patch changeset for `@n-dx/web`."
acceptanceCriteria:
  - "On a v1 PRD, GET /api/hench/plan-queue answers 200 { layout: \"v1\" } without spawning ndx work; on a v2 PRD a planner failure still answers 500."
  - "ReadyNext on { layout: \"v1\" } renders a role=status note naming `<cli> migrate` and no role=alert."
  - "The Sidecar Guide lens's readQueuePlan path still works on v1 and v2 (existing sidecar tests pass)."
  - "The e2e fixture stays v1; with a fresh web build, the three Live tests in navigation.spec.ts log no 500."
  - "Server and viewer unit tests cover the v1 case; a patch changeset for @n-dx/web is added."
priority: "high"
run: {"models":{"claude":"claude-opus-5-5"},"review":true,"reviewModels":{"claude":"claude-opus-5-5"}}
tags:
  - "web"
  - "live"
  - "ready-next"
  - "v1"
---
