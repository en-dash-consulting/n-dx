---
id: "5e151452-9411-4f40-a51a-f41ec746b1ad"
type: "task"
title: "Close three unit-tier gaps: per-platform register cleanup, synchronous spawns via require, and saved timer handles"
slug: "close-three-unit-tier-gaps-per"
shortTitle: "Close the unit-tier guard and register gaps"
summary: "The check that keeps unit tests fast and self-contained has three holes a reviewer found: it can delete exemptions for other operating systems, it misses processes started a certain way, and it misses one kind of hidden wait. This closes all three."
description: "Codex review of #1207, three should-fix threads, all reproduced. (1) scripts/unit-tier-register.mjs:232: `compare()` proves a row stale only for process.platform, but `--write` drops the whole row. Subtract only the recorded platform from a stale row's systems and delete the row only when its set becomes empty; a missing file still loses the whole row. (2) tests/unit-tier-guard.mjs:499: with the guard active for an unregistered unit file, `createRequire(import.meta.url)('node:child_process').spawnSync(...)` and `execFileSync` run with no violation, because only `ChildProcess.prototype.spawn` is patched and the CJS module bypasses the Vitest alias. Wrap the real module's sync entry points (spawnSync, execSync, execFileSync, and the async exec/execFile/fork where they bypass the prototype) with the existing depth check so nothing counts twice, then syncBuiltinESMExports(); exercise one through a CommonJS helper. (3) tests/unit-tier-wait-scan.mjs:252: `await new Promise(resolve => { const timer = setTimeout(() => resolve(1), 5) })` is missed by `findPromiseWaits` (the kept-handle skip) and by the runtime guard (guardTimer only tracks the promise's own resolver). Exempt a saved handle only on evidence of cancellation (a clearTimeout/clearInterval of that name), with cases for this uncancelled wait and a genuinely cancelled limit. `node scripts/unit-tier-register.mjs record` must still read 0/0/0 afterwards with no row added; if the tightened guard finds a real offender, move that test rather than register it."
acceptanceCriteria:
  - "A test shows `--write` removing only the recorded platform from a stale row, and deleting the row when no platform remains"
  - "A guarded unregistered unit file that calls spawnSync or execFileSync through createRequire('node:child_process') gets a UnitTierViolation, counted once"
  - "findPromiseWaits reports the saved-handle uncancelled wait and still exempts a handle that is cleared; the runtime guard agrees on both"
  - "`unit-tier-register.mjs record` reads 0 unregistered, 0 stale, 0 missing with no register row added; no existing test skipped, weakened or deleted, no timeout raised"
priority: "medium"
tags:
  - "test-health"
  - "review-followup"
  - "unit-tier"
---
