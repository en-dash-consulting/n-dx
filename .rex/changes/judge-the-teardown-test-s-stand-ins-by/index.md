---
id: "2d583ada-c10b-40bc-a4bd-258014e0f85d"
type: "change"
title: "Judge the teardown test's stand-ins by connection, not PID, so cleanup never kills a recycled PID"
slug: "judge-the-teardown-test-s-stand-ins-by"
shortTitle: "Teardown test stand-ins: judge by connection, not PID"
summary: "Review found the dashboard teardown test could, after a stand-in process exits, force-kill an unrelated process that reused its number. This tracks each stand-in by a live connection instead."
intent: "Review on en-dash-consulting/n-dx#1221, comment 4957072884 (must fix), on `packages/web/tests/integration/server-teardown-children.test.ts`: when the tool exits but the leaf survives, `expectTreeGone` waits up to GONE_WITHIN_MS (20 s) while the tool's PID is free for reuse; afterEach then SIGKILLs every recorded PID, which can hit an unrelated process that took it. Passing cases also keep both exited PIDs in `recorded`. `packages/web/tests/helpers/stand-in-liveness.ts` (from #1215, on main) already solves this for Windows PID reuse: each stand-in connects to a test-owned server, an open connection means the stand-in itself is alive, and only still-connected stand-ins are killed."
touches:
  - "8abe3c45-9434-4862-aeee-0f56f107d130"
priority: "high"
discoveredFrom: {"item":"c6bc630a-90e0-436f-b2d6-3f0f3264ed80"}
tags:
  - "test-hygiene"
  - "web"
  - "review-fix"
---
