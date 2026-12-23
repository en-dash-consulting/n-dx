---
"@n-dx/desktop": patch
---

Test-only: `pnpm test:coverage` now measures n-dx Desktop instead of failing on it.

Desktop gains a `test:coverage` script that runs its tests through the bind-aware runner with the shared coverage settings, writes `packages/desktop/coverage/`, and fails below floors set from what the suite measures today. `scripts/run-all-tests.mjs --coverage` now refuses, before running anything, a selection that includes a package with no `test:coverage` script.
