---
id: "0ddc7416-286c-4da2-90e3-ee675ca94fe3"
type: "task"
title: "Fix the three tests that run out of time"
slug: "scale-server-start-waits-to-the"
summary: "Three tests sometimes give up waiting before a busy CI machine finishes. This finds out what each one was waiting for and fixes that, or gives it a wait that suits the machine."
description: "Still open on main as of 2026-12-28:\n- tests/e2e/mcp-transport.test.js: waitForServer (line 49) waits a fixed 8000 ms; it failed the macOS job on the push of #1258.\n- packages/web/tests/integration/branch-health-conflicts.test.ts: hit its 30000 ms test timeout on Windows in runs 46940109490, 48856960734 and 50148861792.\n- packages/web/tests/integration/hub-update-restart.test.ts: \"waiting for quiet\" ran out on macOS in run 51170598112, 2026-12-22. Its earlier wrong-order failure was fixed by 453867e56.\n\nFind each cause before changing a limit: a hang must be fixed, not waited for. Where time is the cause, derive the limit from BUDGET_MULTIPLIER.\n\nChecked and left out: rollback-directories (fixed by 504e3f926), hub-adopted-pid-guard (fixed by 76d712968 and 316598e41), and routes-run-commands (open task 04c0dc00-68a7-452f-a07d-6991d1e3def7)."
acceptanceCriteria:
  - "Each of the three tests has its cause recorded in the commit message"
  - "A limit is raised only where time was the cause, and it derives from BUDGET_MULTIPLIER"
  - "A server that exits early still fails at once with its output"
  - "When a wait runs out, the failure says what state it last saw"
priority: "medium"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
