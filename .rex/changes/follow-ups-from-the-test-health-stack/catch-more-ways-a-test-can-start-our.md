---
id: "dd232e72-3126-40e6-ba1c-524c593ad53f"
type: "task"
title: "Catch more ways a test can start our CLIs unprotected"
slug: "catch-more-ways-a-test-can-start-our"
description: "Thread: https://github.com/en-dash-consulting/n-dx/pull/1207#discussion_r5024435310. unharnessedCliSpawns in tests/e2e/hermetic-spawn-policy.test.js does not see promisify(execFile), an argument list built in a variable, a spawn helper exported from another file, or a CLI path computed at run time (published-package-loadability.test.js). It does not scan packages/*/tests/integration, where about 20 files start a built CLI. A run-time marker was considered and not chosen, because it puts a test-only branch in product entry points."
acceptanceCriteria:
  - "The scan reports each shape named above, with a case for each"
  - "packages/*/tests/integration is scanned, and every file it finds starts the CLI through the harness"
  - "EXCEPTIONS stays empty"
priority: "low"
source: "review of #1207"
---
