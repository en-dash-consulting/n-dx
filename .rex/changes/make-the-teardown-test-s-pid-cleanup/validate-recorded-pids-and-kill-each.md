---
id: "c6bc630a-90e0-436f-b2d6-3f0f3264ed80"
type: "task"
title: "Validate recorded pids and kill each one independently in the teardown test"
slug: "validate-recorded-pids-and-kill-each"
shortTitle: "Validate Recorded Pids, Then Kill Each Independently in Teardown Test"
summary: "Only record a real process number from the test's pid files, and keep cleaning up the rest when one process has already gone."
description: "Test-side only; no product source changes. Addresses en-dash-consulting/n-dx#1221 review comments 4956822099 (must fix) and 4956822103 (should fix).\n\n1. New helper `packages/web/tests/helpers/orphan-pids.ts`:\n   - `waitForPidFile(file, { timeout, interval })`: inside one `vi.waitFor`, read the file (a missing file or an empty/partial read retries), and accept only a positive safe integer (`/^\\d+$/` on the trimmed contents, > 0). Return the pid; never return 0, NaN or a negative number. Removing the file stays with the caller, after a valid read.\n   - `killEach(pids, signal = \"SIGKILL\", killImpl = process.kill)`: attempt every pid. Ignore ESRCH (already gone). Collect any other error and, after every pid was attempted, throw one error naming each failing pid (AggregateError or equivalent). Skip anything that is not a positive integer as a second guard.\n2. `packages/web/tests/integration/server-teardown-children.test.ts`: `recordPid` uses `waitForPidFile` (same 60 s / 200 ms waits as today) and pushes and removes the file only after a valid read. afterEach uses `killEach(recorded.splice(0))`, no separate isAlive pre-check needed. Assertions, cases and timeouts unchanged.\n3. Unit tests `packages/web/tests/unit/helpers/orphan-pids.test.ts` (the existing home of helper tests):\n   - an empty pid file filled on a later tick: only the real pid is returned;\n   - contents like \"\", \"0\", \"-1\", \"12abc\" are never accepted (times out / keeps waiting);\n   - killEach where the first kill throws ESRCH still attempts the second pid and does not throw;\n   - killEach where a kill throws EPERM still attempts the remaining pids, then throws naming the EPERM pid.\n   Use an injected kill function; never signal real pids in the unit test.\n4. Do not skip, weaken or delete any case, and do not raise timeouts."
acceptanceCriteria:
  - "A pid file that is empty when first seen and filled on a later tick records only the real positive pid; 0, negative or non-numeric contents are never recorded"
  - "Cleanup attempts every recorded pid even when an earlier kill throws ESRCH, ignores ESRCH, and reports any other kill error after the loop"
  - "New unit tests in packages/web/tests/unit/helpers/orphan-pids.test.ts cover both behaviours with an injected kill function"
  - "server-teardown-children.test.ts passes and leaves no sourcevision analyze or orphan-tree leaf process behind"
  - "Only files under packages/web/tests change"
priority: "high"
tags:
  - "test-hygiene"
  - "web"
  - "review-fix"
---
