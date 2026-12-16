---
id: "8c1d0595-7f7c-46fe-80cb-27b9a61a9464"
type: "change"
title: "Dashboard Start stayed on Starting… for over a minute on a fresh server"
slug: "dashboard-start-stayed-on-starting-for"
shortTitle: "Dashboard Start hangs on first click"
summary: "On a newly started dashboard, the first click on Start can hang with no feedback; it was not reproduced on a second try."
intent: "Recording the demo on Windows with a single-project server (`ndx start --here --background`), the first click on a task's Start button showed \"Starting…\" for more than 60 seconds with no error. The server answered POST /api/hench/execute with a 409 sandbox refusal in under 0.1 s when called directly, and a second click on the same server showed the refusal within 5 s. Suspected cause: the first GET /api/hench/prep/:taskId on a cold server (vendor catalog / CLI readiness checks) runs long, and the button has no bound on it."
acceptanceCriteria:
  - "The slow first start is reproduced, or it is recorded that it does not reproduce"
  - "If it reproduces, the Start button shows progress or an error within a bounded time instead of staying on Starting…"
  - "The cause is fixed, or captured as its own item"
touches:
  - "be267023-2d02-452c-8248-b8eef65a2f2c"
priority: "low"
tags:
  - "demo-walkthrough"
  - "bug"
source: "ndx-capture"
---
