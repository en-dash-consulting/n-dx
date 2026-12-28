---
id: "8a1512c5-8b7c-4dad-99af-7e95811e0411"
type: "task"
title: "Run the coverage floors nightly on main"
slug: "run-the-coverage-floors-nightly-on-main"
summary: "We set minimum levels for test coverage but never check them automatically. A nightly check reports a drop within a day without slowing down pull requests."
description: "Add a scheduled workflow, also startable by hand, that runs scripts/run-all-tests.mjs with --coverage for rex, hench, web, sourcevision, llm-client and root on Linux. Run the suites as separate jobs. Measure root against its floor before turning the schedule on. A failure opens or updates one tracking issue so nobody has to watch the Actions tab. Skip the run when main has not moved since the last one."
acceptanceCriteria:
  - "A nightly run on main checks every suite that has a coverage floor"
  - "A suite below its floor fails its job and opens or updates one tracking issue naming the suite and the numbers"
  - "Pull request CI runs no coverage job"
  - "The workflow holds only the permissions it needs"
priority: "medium"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
