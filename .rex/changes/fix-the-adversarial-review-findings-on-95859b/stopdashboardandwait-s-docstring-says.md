---
id: "4f3ba688-84bc-405e-8ad2-01f50f482b17"
type: "task"
title: "stopDashboardAndWait's docstring says it waits for every descendant, which its Windows branch does not"
slug: "stopdashboardandwait-s-docstring-says"
shortTitle: "Correct the Windows wait claim in the dashboard helper"
description: "Verdict: should-fix (docs). Severity low. Introduced by #1226; lands on a branch from #1226's head (packages/web/tests/e2e-ui/helpers/fixture-project.ts).\n\nThe Windows branch runs `taskkill /T /F` and then waits only for the direct dashboard process; runTaskkill counts any taskkill exit code as complete, so a partial tree kill (exit 255) resolves quietly. The docstring for cleanupFixtureProject/stopDashboardAndWait says it returns only once the server and every process it started are gone. A scratch test with four held-open grandchildren could not trigger EBUSY (8/8 clean), and the e2e-ui specs that call it do not run in CI, so the code change is not worth making now.\n\nFix: say in the docstring that on Windows the helper relies on taskkill /T /F and waits for the dashboard process only."
acceptanceCriteria:
  - "The docstring of stopDashboardAndWait and cleanupFixtureProject describes the Windows branch accurately"
priority: "low"
tags:
  - "ndx-adversarial-review"
  - "severity:low"
source: "ndx-adversarial-review"
---
