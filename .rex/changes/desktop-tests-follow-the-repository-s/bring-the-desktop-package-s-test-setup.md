---
id: "0b67aeb9-eb6d-4841-b97c-db9306d2755b"
type: "task"
title: "Bring the desktop package's test setup into line and add its suite to CI and release tests"
slug: "bring-the-desktop-package-s-test-setup"
shortTitle: "Fix desktop test setup and CI groups"
summary: "Makes the desktop tests follow the shared rules and run automatically on every system the project checks."
description: "CI failures to fix (run 49463075918, \"Tests (Linux, root+llm-client)\"):\n1. `tests/e2e/vitest-hidden-spawn-policy.test.js`: `packages/desktop/vitest.config.ts` must spread `hiddenChildProcessAlias` into `resolve.alias`.\n2. `tests/e2e/vitest-max-workers-policy.test.js`: it must set `maxWorkers: testMaxWorkers()`.\n3. `tests/unit/release-validation.test.js`: `desktop` is in no test group.\n\nDo:\n- Update `packages/desktop/vitest.config.ts` following `packages/graview/vitest.config.ts`: both imports, plus the shared `setupFiles` that apply to it (color, session and exit-trace at least; the ndx-home one too if any test touches the per-user folder). Skip coverage unless a rule requires it.\n- Add `desktop` to the `rex+sourcevision` group's `suites` in BOTH `.github/workflows/release.yml` and `.github/workflows/ci.yml`, after `graview-face`. Keep the two lists identical.\n- The suite will now run on Linux and Windows too. Read `packages/desktop/tests` for anything that only passes on a Mac (path separators, `process.getuid`, file modes, hard-coded `/`), and make those tests platform-neutral or skip them where the app itself is Mac-only, with the reason. Do not change app behaviour to do it.\n- Do not weaken or exempt any policy test.\n\nVerify by running, and quoting the results of: the three tests above; every other root test that scans packages (`open-source-scope`, `layout-literal-policy`, `shell-spawn-inventory-policy`, `credential-isolation-setup-policy`, `ci-grammar-steps`, `architecture-policy`, `instruction-alignment`, `published-package-loadability`, `published-imports-resolved`, `wall-clock-inventory-policy`, `fixed-group-versions`, `docs-command-refs` in `tests/e2e`, and `vitest-timeout-policy`, `source-build` in `tests/unit`); and the desktop suite, typecheck and build."
acceptanceCriteria:
  - "The three failing policy tests pass without being changed"
  - "The desktop suite is in the same test group in ci.yml and release.yml"
  - "Desktop tests do not depend on macOS unless skipped with a stated reason"
  - "The listed root policy tests and the desktop suite pass"
priority: "high"
tags:
  - "desktop"
  - "ci"
  - "testing"
---
