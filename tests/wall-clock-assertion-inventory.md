# Wall-clock assertion inventory

Every test assertion whose verdict is a function of elapsed time, and what was
decided about it.

**Why this file exists.** A test whose result depends on `(code, machine load)`
rather than `(code)` teaches people to disbelieve red, and then hides a real
regression behind "probably just flaky". `ndx work` runs the full suite as its
post-task gate, so a load flake marks a run failed even though the work
committed — which is how this register came to be written.

**The policy this register serves lives in [TESTING.md](../TESTING.md), Flake
Resistance → Family 2.** Read it first. In short, and in preference order:

1. **Count work, not time.** Traversal steps, call counts, rendered node counts.
   Exact on every machine.
2. **If you must use a clock, assert growth between two sizes**, with the bound
   derived from measurement in both directions and the numbers recorded in place.
3. **Absolute budgets are the weakest tool — hang guardrails only** — and are
   scaled through
   `const BUDGET_MULTIPLIER = Number(process.env["NDX_TEST_TIME_MULTIPLIER"] ?? 20)`.

`tests/e2e/wall-clock-inventory-policy.test.js` scans for three shapes and fails
if a file holding any of them is not named anywhere in this file:

1. **A clock decides a bound** — the file reads a clock and an `expect` whose
   subject names a duration, or subtracts a clock reading in place
   (`expect(Date.now() - started)`), is bounded by a comparison matcher.
2. **A real sleep is the barrier before the assertion** — an awaited non-zero
   `setTimeout`/`sleep` followed by an `expect(` with no `await` in between.
   Nothing here names a duration; the verdict is an ordering or a count that
   real timers produced, and the sleep is a bet on the event landing inside it.
3. **A wall-clock deadline bounds a polling wait** — `Date.now() + timeout`
   paired with a `while`/`if` that compares a fresh clock read against it.
   Nothing names a duration and nothing sleeps before an assertion, so the
   first two detectors are blind to it; the test's *progress* is what the clock
   decides. This is how the family reaches a spawned process, and it is what
   went wrong in `tests/e2e/cli-ci-child-cleanup.test.js` below.

Being listed does not mean an assertion is *good* — it means somebody looked at
it and wrote down why it is still there.

---

## Converted — no clock remains

| Site | Was | Now |
|---|---|---|
| `packages/web/tests/unit/viewer/prd-tree-live-tick-perf.test.ts` | `expect(elapsedMs).toBeLessThan(16 * 10)` around a tick re-render. Observed at 420.10ms under full-suite load; the same file completes in 108ms run alone. | Counts Preact vnode diffs and DOM mutations (`countRenderWork`). A tick must diff under a third of a cold mount's vnodes and must not exceed one DOM mutation per in-progress row. Both regressions injected and confirmed failing. |
| `packages/web/tests/unit/viewer/large-tree-performance.test.ts` | 24 assertions of the form `expect(elapsed).toBeLessThan(N * BUDGET_MULTIPLIER)`, with `BUDGET_MULTIPLIER` hardcoded to `10` rather than read from `NDX_TEST_TIME_MULTIPLIER`. Three tests in this file failed under load and passed on a serial rerun. | Counts `children` reads on an instrumented fixture (`countTreeReads`) and Preact render work. Per-size tests bound reads per node; a separate block bounds each operation's growth across a 7.97x size step to 2x linear. An injected O(n²) measures 62.91x against a 15.94x bound. |
| `tests/e2e/vitest-timeout-failure.test.js:115` | `expect(result.durationMs).toBeLessThan(10_000)` next to an independent `spawnSync` `timeout: 10_000`. Two literals that had to stay equal, presented as a latency budget when a reading at the bound only ever means the child was killed. | Single named `FIXTURE_SPAWN_TIMEOUT_MS`, used for both, with the failure message stating that a reading at the bound means termination and that the guardrail — not the product — is what to raise. |
| `packages/hench/tests/unit/cli/commands/run-loop.test.ts:75` | `expect(elapsed).toBeGreaterThanOrEqual(40)` around a real `loopPause(50)`. A *lower* bound, which multiplier scaling cannot widen — `BUDGET_MULTIPLIER` only helps a `toBeLessThan` — and which a coarse or early-firing platform timer under-fires with the code unchanged. | Fake timers. The test asserts the claim exactly: the promise is still pending after `advanceTimersByTimeAsync(49)` and resolved after one more millisecond. Regression injected by raising `loopPause`'s immediate-resolve threshold from `ms <= 0` to `ms <= 100`: fails. Lines 85 and 99 in the same file still read a real clock and remain in the scaled-budget section below. |
| `packages/web/tests/unit/viewer/dom-performance-monitor.test.ts:824` | `expect(elapsed).toBeLessThan(COUNT_1000_BUDGET_MS)` — 250ms, widened to 500ms under `CODEX_CI` but never scaled by `NDX_TEST_TIME_MULTIPLIER`, so the documented load allowance did not reach it. | Counts pointer moves, reusing the `firstChild`/`nextSibling`/`parentNode` counter the file's linearity test already had — now hoisted to module scope and returning the snapshot alongside the count, so neither test needs its own copy. The walk makes 7002 moves over 2001 nodes (3.50/node); the bound is 6 per node. Regression injected by rescanning siblings from the parent's `firstChild`: 254.12 moves per node, and 15.48× on the linearity test beside it. |
| `packages/web/tests/unit/server/search-index.test.ts:524` | `expect(rebuildElapsed).toBeLessThan(5000)` on a 1000-item rebuild that reads 3.98ms — 1250x headroom, and unscalable, since `5000 * 20` exceeds the package's 30s `testTimeout`. | **Counts work; no clock decides it.** It was first a wall-clock growth ratio across a 16x step (clean 13.61x, bound `sizeRatio * 2` = 32), on the reasoning that load scales both readings together. **CI disproved that at 32.57x on code byte-identical to the branch it failed on.** Load scales both readings together only when it is CPU contention: GC tracks allocation volume, and the two workloads differ in allocation by exactly the factor being measured, so a memory-constrained runner degrades the large reading alone. It now tallies every `get`/`set`/`has` on the three index maps plus each element an iteration yields — which is how the injected regression (re-reading every already-indexed item inside `indexItem`) is paid for. Exact and machine-independent: 31.2 ops/item at 500, 1000 and 8000 items, repeatable to the operation. Clean 15.978x against a 16x step; injected 228.96x; bound `sizeRatio * 1.25` = 20. Less nominal headroom than the 32 it replaces and far more real, because the measurement has no variance to absorb. Limit recorded in place: a regression inside `loadPRD`, or a scan of the `TermEntry[]` arrays, touches no map operation and would pass — the 60s timeout is the only guard left on those. |
| `packages/web/tests/integration/server/routes-search.test.ts:250` | `expect(data.elapsed_ms).toBeLessThan(200)` on a server-measured search that reads 0.15ms. | A nested-span assertion: `elapsed_ms` must be non-negative and strictly smaller than the round trip the client times around it. True on any machine — load inflates both spans — so no clock decides the verdict. **A growth ratio was tried and rejected on measurement:** `elapsed_ms` times `index.search()` alone, which is fixed-cost dominated at route-test sizes (0.150ms at 250 items vs 0.182ms at 1000 — 1.21x for a 4x step). The index's complexity claim stays where the work is, in `search-index.test.ts`. Regression injected by returning `performance.now()` instead of the delta: 1506.64ms against a 1.25ms round trip, fails. Limit recorded in place: a wrong-but-still-nested span (timing the handler rather than the query) passes. |
| `packages/rex/tests/integration/prd-tree-atomic-writes.test.ts` | Three assertions, all inside a `describe.skip` marked DEFERRED: `expect(median).toBeLessThan(500)` and `expect(latency).toBeLessThan(500)` (raw constants, no multiplier) and `expect(addTime).toBeLessThanOrEqual(reserializeTime)` (two adjacent micro-spans with a small expected gap). | Counts files written, via the paths the serializer already reports through `takeSaveFileReport()` — technique 1. A single add writes 2 files (the item and its parent's `index.md`) identically at 6 items and at 1000, a 167× size step; `updateItem` writes that exact pair of paths; a root-level add writes exactly its own file against one-file-per-item for a full serialization of the same tree in the same process. Regression injected by disabling `writeIfChanged`'s skip: 6 vs 2, 39 vs 2, and 40 vs 1 — all three fail. Now unskipped and running: the Mocha-only `this.timeout()` calls that would have thrown under vitest are gone. **Timed out under load at the original fixture sizes** — every one of these paid for a real `saveDocument` of 1110 items before reaching its load-immune assertion, 21.2s and 10.7s idle against a 30s `testTimeout`. The two exact-path-set tests now build 39 items instead (182ms, 130ms — scale buys an exact set nothing), and the size-step test keeps its 1110-item tree behind an explicit `5_100 * NDX_TEST_TIME_MULTIPLIER` per-test timeout, its measured idle worst case times the documented allowance. |

A row naming a bare file converted every clock-decided assertion in it. A row
naming a specific line converted that assertion only; the file keeps other clock
reads, and those are accounted for in their own row further down.

Also fixed alongside them, and the likely cause of the two *non-timing*
assertions in `large-tree-performance.test.ts` that were also seen failing under
load: every `PRDTree` render in that file is now unmounted. `useLiveTick` starts
a real 1s `setInterval` whenever an in-progress row is visible, so each render
used to leave a live interval re-rendering a 500–2000 row tree for the rest of
the run, free to interrupt a later test mid-measurement.

`tests/e2e/cli-ci-child-cleanup.test.js` was on the same list and had a different
cause — not a budget at all. See that file's header: `ndx ci` runs its
documentation phase, ending in a `pnpm docs:build` spawn, *before* the analysis
phase whose children the suite tracks, so pnpm's startup was charged against the
3s deadline for the first PID record (measured: 539ms total, ~490ms of it pnpm).
The docs spawn is now redirected to a stub and the deadline is unchanged;
time-to-first-PID is 111ms.

That fix removed the cost but not the exposure: the 3s deadline was still a raw
constant, and the closing soak for 0.8.0 (`scripts/soak-under-build-load.mjs`)
hit it at 8678ms under concurrent build load. Every wait in that file was then
`BUDGET_MULTIPLIER`-scaled — the two PID-record deadlines, the orphan-reap grace,
the normal-exit grace and the SIGINT case's per-test ceiling — except the mirror
of the product's own 5s force-kill timer, which is not the test's to widen.

**Scaling moved the failure; it did not remove it.** A 20x deadline is still a
deadline, and the verdict was still a function of `(code, machine load)`. The
wait for both PID records is now a promise gate (`waitForPidRecords`) with no
deadline at all: it ends when the records arrive, however long `ndx ci` took to
reach its first tracked spawn, or when the parent process exits without them —
two events, neither of which load can reorder. A parent that dies early is now
reported with its exit code, every record written so far and its stderr, where
the deadline reported "Timed out waiting for required CI child records" for both
that and ordinary slowness. Confirmed falsifiable by asking the gate for a
record kind the fixture never writes: it fails in 1.07s with the exit code,
against the 60s wait and uninformative message the deadline gave.

The EBUSY that followed the timeout on the same run was the same race seen from
teardown: `rm` of the temp directory while the process tree was still exiting,
and every one of those processes is spawned with `cwd: tmpDir`, which on Windows
is an open handle. Teardown now awaits each parent's `exit` before `rm` instead
of retrying through the lock. The `maxRetries` stay for handles the test does not
own — a scanner touching a just-written temp file is nobody's process to wait on.

What remains in the file is `waitForPidExit`, which is a deadline-bounded poll
and should be: what it bounds is the product's own 5s force-kill timer, a
Family 3 guardrail, and it is `BUDGET_MULTIPLIER`-scaled. So the file still
matches detector 3 — deliberately. That detector was added by this work, because
the 2026-09-28 failure had to be found by hand: the deadline it blew named no
duration and slept before no assertion, so neither existing detector could see
it. The registered baseline is below.

---

## Justified — clock retained deliberately

| Site | Assertion | Why it stays |
|---|---|---|
| `packages/hench/tests/unit/tools/shell.test.ts:272` | `expect(elapsed).toBeLessThan(TIMEOUT_COMMAND_LIFETIME_MS / 4)` | A *discriminating* bound: it separates "returned on timeout" (~200ms) from "waited for the command" (~60s). Already in the fraction-of-the-number-it-must-stay-under form TESTING.md prescribes, and deliberately not multiplier-scaled — scaling it to 40s would make both outcomes pass, which is the exact bug that form exists to prevent. |
| `packages/hench/tests/integration/test-gate-kill-tree.test.ts` | `expect(gate.totalDurationMs).toBeLessThanOrEqual(plainTreeBoundMs(windowMs) / stubbornTreeBoundMs(windowMs))` | The acceptance criterion *is* a duration: a timed-out gate must report at most its timeout plus the kill's grace (run 8dc53406 reported 6m 45s over). Both bounds are discriminating and in units of the kill's 5s grace, not multiplier-scaled: plain tree clean timeout+0.1s vs one forced grace timeout+5.1s (bound: half a grace); stubborn tree clean timeout+5.1s vs a second forced grace timeout+10.1s (bound: one and a half). Numbers recorded beside the constants. The timeout is the window of the conclusive attempt: one whose tree had not fully started is retried once with a wider window, and the bound is built from that window, so it stays as discriminating. Liveness of every pid is asserted separately, by count, not by clock. |
| `packages/hench/tests/unit/store/run-change-detector.test.ts:154` | `expect(...mtimeMs).toBeGreaterThan(0)` | Filesystem mtime, not an elapsed measurement. Cannot be 0 for a file that exists. |
| `packages/web/tests/integration/server/routes-hench-audit.test.ts:73` | `expect(info.serverUptime).toBeGreaterThanOrEqual(0)` | Asserts the field is present and non-negative, not that any duration was achieved. Monotonic. |
| `packages/web/tests/integration/server/routes-hench-task-usage-rollup.test.ts:286,287,290` | `expect(...runningMs).toBeGreaterThanOrEqual(90_000)` | The fixture's start is `Date.now() - 90_000` and the server re-reads the clock later, so the delta can only grow. Load makes this *more* true, never less. |
| `packages/web/tests/unit/viewer/dom-performance-monitor.test.ts:988,992` | `expect(...durationMs).toBeGreaterThanOrEqual(0)` | Shape assertions on a recorded duration field. No bound to overshoot. |
| `tests/e2e/cli-preflight-banner.test.js` | `expect(elapsedMs).toBeGreaterThan(PAUSE_FLOOR_MS)` | A *lower* bound around the preflight banner's deliberate pause, which is the acceptance criterion itself ("prints the banner and pauses"). Load can only make a run containing a 600ms sleep take longer, never shorter, so a busy machine cannot turn it red — the direction that makes `routes-hench-task-usage-rollup` safe for the same reason. Its one failure mode is the real one: a regression dropping the `await` and starting the command immediately. The test also asserts the banner reached stderr first, so the bound cannot be satisfied by process startup on a run where no pause was scheduled. Counting is not available here — the pause happens in a spawned CLI process, and what is being guarded is the wait itself, not an amount of work. |
| `packages/rex/tests/unit/store/folder-tree-parser.test.ts:957` | (comment only) | Prose recording that this file already replaced an absolute budget with a growth ratio. The reference implementation of technique 2, alongside `write-path-profile.test.ts`. |
| `packages/web/tests/integration/worktrees-route.test.ts:386` | `await new Promise((r) => setTimeout(r, 1_000))` then `expect(broadcast).not.toHaveBeenCalled()` | Proving an absence: the claim is that serving a worktree arms no second watcher, so the sleep is the window in which a spurious broadcast would show up. Load cannot turn this red — a busier machine makes a stray broadcast *less* likely to land inside the window, never more. The exposure is the opposite one, a false pass when a watcher fires late, which no bound can close; only asserting on the watcher registry itself would. Surfaced by the widened scanner (the `1_000` separator hid it from the old pattern), not newly written. |
| `packages/web/tests/integration/hub-update-handover.test.ts:302` | `await new Promise((r) => setTimeout(r, 300))` then `expect(alpha.executed.map((b) => b.taskId)).toEqual(["queued-1"])` | Proving an absence: a hub started later on the same port must not replay a queue its predecessor already ran, so the sleep is the window in which a second dispatch of `queued-1` would show up. Load cannot turn this red — a busier machine makes a stray replay *less* likely to land inside the window, never more. The exposure is a false pass when a replay arrives late; the `GET /api/hub/queue` assertion just before it, that the new hub holds no entries, is the load-immune half of the same claim. |
| `packages/web/tests/integration/hub-adopted-pid-guard.test.ts` | `await new Promise((resolve) => setTimeout(resolve, ABSENCE_WINDOW_MS))` (1s) then `expect(decoyUntouched(decoy)).toEqual({ signals: [], … })`, in the post-close and reused-pid cases | Proving an absence: the claim is that a decoy recorded as an adopted pid is never signalled, so the sleep is the window in which a SIGTERM would show up. On the pre-fix hub it arrives within milliseconds of the held probe's socket closing (both cases failed 3 of 3 with `SIGTERM` reported and the decoy then SIGKILLed). Load cannot turn this red — a busier machine makes a stray signal *less* likely to land inside the window, never more. The exposure is a false pass when a signal lands late; the load-immune halves are the supervisor's own state (`stopped`, pid dropped) asserted before the window, and `close()` resolving only after every supervisor has settled. The own-pid case needs no window: it records `process.kill` calls synchronously. |
| `packages/web/tests/integration/serve-parent-watch.test.ts` | `await new Promise((r) => setTimeout(r, OUTLIVES_FOR_MS))` (3s) then `expect(await listening(port)).toBe(true)`, in the unwatched, foreign-pid and dead-foreign-pid cases | Proving an absence: a server with no valid `NDX_PARENT_PID` never polls that pid, so the sleep is the window in which a wrong watch would stop it — six of the watch's 500 ms polls, and its IPC disconnect fires at once. Load cannot turn this red: a busier machine makes a stray shutdown *less* likely to land inside the window, never more. The exposure is a false pass when a stray watch acts late. The watched case needs no window: it polls for the port to close. |
| `packages/web/tests/unit/setup/preact-frame-leak-guard.test.ts:46` | `await new Promise((resolve) => setTimeout(resolve, RAF_TIMEOUT + 50))` then `expect(getPendingFrameFallbackTimerCount()).toBe(before)` | Two timers, not a duration: preact's after-paint fallback is armed at `RAF_TIMEOUT`, and this waits `RAF_TIMEOUT + 50`. Timers fire in deadline order, so the fallback has always fired by the time this one does, however far behind the event loop is running — load delays both equally and cannot reorder them. Waiting it out is the point: the canary must not leave the pair pending, or it would trip the very guard it tests. Surfaced by the widened scanner (the `RAF_TIMEOUT + 50` expression hid it from the old pattern). |
| `packages/lang-kit/tests/helpers/call-within-budget.ts`, used by `packages/lang-kit/tests/unit/python-requirements.test.ts`, `python-build.test.ts` (uv glob) and `java-modules.test.ts` (pathological poms) | No assertion and no clock read: two `setTimeout` budgets, `LOAD_BUDGET_MS` (1s) for worker start-up and `CALL_BUDGET_MS` (250ms) for the call, each × `NDX_TEST_TIME_MULTIPLIER`, past which the worker running the call is terminated and the test fails | A hang guardrail for linearity tests on repository input. The work is a synchronous regex or scan, which blocks its thread so vitest's per-test timeout never fires: a regression hung the suite until CI's job timeout and named no test. Off-thread, `worker.terminate()` interrupts the match. Counting is not available — the regressed cost is backtracking inside the regex engine. The calls return in milliseconds, so a load-only overrun needs 5s at the default multiplier; with the specifier pattern reverted to `\s*,?\s*`, the requirements test failed by name at 5.3s instead of hanging. The tests pass `BOUNDED_TEST_TIMEOUT_MS`, which sits above both budgets. |
| `tests/unit/unit-tier-guard.test.js` | `await new Promise((resolve) => setTimeout(resolve, 1))`, `await sleep(1)` and similar 1 ms waits, then `expect(judged()).toEqual(...)` | Each 1 ms wait is the thing under test: the unit-tier guard is shown judging it. The verdict depends only on whether a timer was set and whether it was cancelled by the time `judged()` reads it, never on whether it fired or how long it took, so load cannot flip it. The limit "cancelled after it ran out" is cleared after its rejection is awaited, which is the case the rule must not call a sleep however late it fires; the aborted `timers/promises` wait is aborted in the same turn it is set. |
| `tests/unit/assistant-managed-block.test.js` | `expect(elapsed).toBeLessThan(50 * BUDGET_MULTIPLIER)` (1s by default) around one `wrapManagedBlock` call on 100,000 spaces | A hang guardrail against the old quadratic `/\s*$/` trim. Counting is not available — that work happens inside the regex engine. Measured: ~0.1ms with `trimEnd`, ~6450ms with the regex on an interior run. |
| `packages/hench/tests/unit/validation/completion-test-failure.test.ts` | `expect(performance.now() - started).toBeLessThan(LINEAR_MS)` (2s) around one failure reason built from 100,000 unfinished terminal codes | A hang guardrail against quadratic stripping or redaction. Counting is not available — that work happens inside the regex engine. Measured: under 10ms clean, ~6s when the end of a device string is looked for from every opening, ~10s when a link's payload may hold another link's opening. |
| `packages/rex/tests/unit/store/file-lock-publication.test.ts` | `expect(publication.links.length).toBeGreaterThan(1)` after an `acquireLock` that is expected to time out | A *count* driven by a real timer: how many publication attempts fit inside `acquireTimeoutMs`. Nothing in the assertion names a duration, and the sleep is inside `acquireLock` rather than in the test, so neither scanner shape sees it — the blind spot `wall-clock-inventory-policy.test.js` names in its own header ("a fixed retry count, say"). It failed under a loaded `pnpm validate` on 2026-10-15 with "expected 1 to be greater than 1", one attempt having consumed the whole 80ms window. Counting is not available: the retry loop is the subject, and the only evidence it ran is the attempts it made. Kept, with the budget widened from 80ms to 1000ms against a 10ms delay — measured at 59 attempts, so ~17ms each, turning a 4x margin into 30x. The behavioural claim the test is named for is now asserted without a clock beside it: the incomplete publication is still present and still empty, which a caller that had classified it as stale would have cleared. |
| `packages/llm-client/tests/e2e/config-write-lock.test.ts` | `const end = Date.now() + Number(slowMs); while (Date.now() < end)` in the spawned writer, then `expect(snapshot).toBe("saved")` | The clock is the fixture, not the verdict: a writer in another process announces it is inside `writeConfigUnlessHeld` and then busy-waits 800ms to stand in for a slow save while it holds the config write lock. What is asserted is an ordering the lock decides — the run's `holdConfigForRun` snapshot is taken only after the save lands. Load can only lengthen the write, which keeps the lock held longer and the overlap more certain; it cannot turn the test red. The exposure is the opposite one: a write that finished before the hold was asked for would pass without exercising the wait, which the `writing` handshake before the hold makes unlikely and no bound could rule out. Counting is not available: the claim is about two processes' interleaving, and the only way to hold the lock across that boundary is to be slow inside it. |
| `packages/lang-php/tests/integration/php-concat-chain-scale.test.ts` | `expect(growth).toBeLessThan(GROWTH_BOUND)`: the PHP pack's parse and queries timed as up to five small-then-large pairs at 5,000 and 20,000 `.` operands, passing at the first pair whose growth is under 2x linear (8x for a 4x step) | Technique 2. Counting is not available: the regressed cost is inside tree-sitter's query engine, in WASM, which reports nothing a test can count (the cursor's match limit is never exceeded by the regressed patterns). Clean 3.8x to 4.3x (30–34 ms → 128–134 ms); with the `binary_expression`-rooted guards and instanceof patterns restored, 15.94x for the same 4x step (369 ms → 5.9 s at 1,250 → 5,000). The small size is 5,000 rather than 2,500, where the clean reading was 17 ms, short enough to fit one scheduler slice while the large one does not. Pairs, not a best of three per size: with twice as many busy threads as cores the small reading still sometimes lands in one clean slice while every large reading is preempted, and best-of-three read 10.9x to 11.9x in 4 of 15 rounds on clean code; one pair read 8x or more in 17 of 100 pairs, and no run of five pairs failed in 20. A quadratic regression fails every pair. The per-test timeout, 30 s × `NDX_TEST_TIME_MULTIPLIER`, is a hang guardrail only: a regressed run at the large size takes over 90 s. |
| `packages/llm-client/tests/integration/exec-exited-leader-tree-kill.test.ts` | Up to `EXIT_POLLS` (80) polls of `EXIT_POLL_MS` (25ms) while the killed worker's pid still answers `kill(pid, 0)`, then `expect(isAlive(pid)).toBe(false)` | Waiting out an exit already under way, not betting on an event. On macOS a SIGKILLed process leaves its process group before its pid stops answering (`ps` shows `E`), so the tree kill, which resolves when `kill(-pgid, 0)` fails, can return while the pid still answers: with no wait the freeze case failed 27 of 48 runs at six in parallel. The loop exits the moment the pid is gone, so load only lengthens it up to the 2s bound; a worker that survived the kill keeps answering and still fails. The exposure is a pid that takes over 2s to finish exiting under extreme load. Counting is not available: the claim is that another process is gone. |

---

## Open — clock-derived and not yet converted

Every site in the first table below follows the documented policy; they are
listed because policy-compliant is not the same as good. The second table holds
the four unscaled budgets the scan could not see until 2026-10-21, when it
learned to read a clock subtracted in the `expect` subject.

### Open, scaled through `BUDGET_MULTIPLIER`

These follow the documented policy for a standalone hang guardrail, so they are
policy-compliant today. They are listed because TESTING.md is explicit that "if
the claim is really about complexity, prefer rule 2 and delete the budget rather
than scaling it" — and every one of these is named for a complexity claim.

| Site | Assertion |
|---|---|
| `packages/rex/tests/unit/core/tree-hardened.test.ts:642,652,661,670` | `expect(elapsed).toBeLessThan(100 or 50 * BUDGET_MULTIPLIER)` — "guards against super-linear traversal" |
| `packages/rex/tests/unit/core/item-token-rollup.test.ts:323` | `expect(elapsed).toBeLessThan(50 * BUDGET_MULTIPLIER)` |
| `packages/rex/tests/unit/analyze/dedupe.test.ts:291` | `expect(elapsed).toBeLessThan(2000 * BUDGET_MULTIPLIER)` |
| `packages/sourcevision/tests/unit/analyzers/dedup-findings.test.ts:193` | `expect(elapsed).toBeLessThan(1000 * BUDGET_MULTIPLIER)` |
| `packages/llm-client/tests/unit/cli-provider.test.ts:82` | `expect(elapsed).toBeLessThan(2000 * BUDGET_MULTIPLIER)` |
| `packages/hench/tests/unit/cli/commands/run-loop.test.ts:85,99` | `expect(elapsed).toBeLessThan(50 or 200 * BUDGET_MULTIPLIER)` |
| `packages/web/tests/integration/server/routes-search.test.ts:288` | `expect(roundTripMs).toBeLessThan(500 * BUDGET_MULTIPLIER)` |
| `packages/web/tests/unit/server/search-index.test.ts:550` | `expect(searchElapsed).toBeLessThan(200 * BUDGET_MULTIPLIER)` |
| `tests/unit/file-permissions.test.js:89` | `expect(performance.now() - start).toBeLessThan(250 * BUDGET_MULTIPLIER)` — bounds a hang in the `icacls` ACE regex on a 200k-repeat `:(` line. Technique 1 does not apply: the cost is the regex engine's backtracking, which nothing in the call can count, and a ratio on sub-millisecond work is unreliable (TESTING.md, rule 2). Measured: 19,888 ms with `[^)]` (the regression it guards), 0.8 ms with `[^()]`, against a 5 s default budget. |
| `tests/unit/web-hub-mode.test.js:66` | `expect(performance.now() - start).toBeLessThan(250 * BUDGET_MULTIPLIER)` — bounds a hang in `slugifyProjectId`'s trailing trim on a 100k-repeat interior `-.` run. Same reasoning as the row above. Measured: 25,333 ms with `[-.]+$`, 0.7 ms with the lookbehind, against a 5 s default budget. |
| `packages/web/tests/unit/hub/new-project.test.ts:143` | `expect(performance.now() - start).toBeLessThan(250 * BUDGET_MULTIPLIER)` — twin of the `web-hub-mode` row for the hub's copy of `slugifyProjectId`; same input, same measurements. |
| `packages/llm-client/tests/unit/redact.test.ts` ("long lines stay linear") | `expect(performance.now() - started).toBeLessThan(BUDGET_MS)`, `BUDGET_MS = 100 * NDX_TEST_TIME_MULTIPLIER` — bounds a hang in the assignment-key and URL-scheme scans on five 100 KB shapes (hyphenated, dotted, base64url, repeated `token-`, repeated `db-pass-`). Same reasoning as the `file-permissions` row: the cost is regex backtracking, which nothing can count. Measured: 7.5–28 s per shape with the unbounded `[A-Za-z0-9_.-]*?` key prefix and `[a-z0-9+.-]*` scheme, 21–84 ms bounded, against a 2 s default budget. |
| `packages/sourcevision/tests/unit/analyzers/needs-work.test.ts` ("pathsInText — long runs stay linear") | `expect(performance.now() - started).toBeLessThan(BUDGET_MS)`, `BUDGET_MS = 100 * NDX_TEST_TIME_MULTIPLIER` — bounds a hang in the needs-work rule's file-path scan on three 100 KB shapes (`-`, `-` then `/-`, `-/`), the CodeQL `js/polynomial-redos` shapes. Same reasoning as the `file-permissions` row. Measured: 4,104–5,281 ms per shape with the old `[\w@.-]+(?:\/[\w@.-]+)+\.[A-Za-z0-9]+` pattern, 1–2 ms with the `pathsInText` scanner, against a 2 s default budget. |
| `tests/e2e/restart-advice-policy.test.js` ("matches a --filter value however it is joined, in linear time") | `expect(performance.now() - started).toBeLessThan(25 * BUDGET_MULTIPLIER)` — bounds a hang in the policy's own `pnpm build / install` pattern on a 28-unit `\t=! -F` / ` =! -F` run, the CodeQL `js/redos` shape. Same reasoning as the `file-permissions` row. Measured: 5,699–7,075 ms with the two ambiguous filter-value forms the pattern had before (`[\s=]+\S+`, then `(?:\s*=\s*\|\s+)\S+`), at most 0.09 ms with `(?:\s*=\s*\|\s+)[^\s=]\S*`, against a 500 ms default budget. |

### Open — unscaled, surfaced by the widened detector

`expect(Date.now() - started).toBeLessThan(n)` names no duration word, so the
scan did not see the first four until it learned the in-place subtraction. The
fifth names `elapsed` but was skipped anyway: the old regex's `g` flag carried
`lastIndex` from one file's `.test()` into the next. All five predate the
register's "no unscaled budgets" claim and were never looked at; they are
written down here so that claim is true again in the only sense that matters —
every site has been read. None is multiplier-scaled. Three of them cannot be,
because their bound's job is to sit below another number.

| Site | Assertion | What it bounds |
|---|---|---|
| `tests/unit/web-port-occupant.test.js:443` | `expect(Date.now() - started).toBeLessThan(3_000)` after `probeStatusEndpoint(port, 300)` against an occupant that accepts the connection and never answers | Guards the probe's own 300 ms timeout firing at all: without it the probe hangs behind the wedged server until vitest's per-test timeout, which names nothing. Unscaled, 10× the timeout it sits above — load has to hold a 300 ms timer for 2.7 s to flip it. Could take `BUDGET_MULTIPLIER`; nothing else in the test depends on the figure. |
| `tests/unit/web-port-occupant.test.js:772` | `expect(Date.now() - started).toBeLessThan(2_000)` after `waitForPortFile(dir, 10_000, 10, …, () => false)` | *Discriminating*: separates "gave up when the server was gone" (one 10 ms poll) from "ran out the 10 s clock". The bound's job is to sit below 10 000, so it cannot be multiplier-scaled — ×20 would pass both outcomes, the `shell.test.ts:272` shape. 200× the expected reading. |
| `packages/llm-client/tests/unit/process-tree.test.ts:477` | `expect(Date.now() - started).toBeLessThan(5000)` around `terminateProcessTree` with `forceKillTimeoutMs: 150` and a member that never reads as stopped | Guards the bounded best-effort: the kill must give up after the force-kill timeout instead of waiting for a `Z` state that never comes, which would hang until the per-test timeout. Unscaled, 33× the timeout it sits above. |
| `packages/web/tests/integration/server/routes-hench-run-tail.test.ts:295` | `expect(Date.now() - writtenAt).toBeLessThan(1_000)` after `vi.waitFor(…, { timeout: 1_000 })` for the appended-content frame | The test's named claim *is* a latency: the tailer polls every `RUN_TAIL_POLL_MS` (250 ms) and a frame must follow an append within a second. The `waitFor` already fails at the same bound, so this restates its verdict rather than adding one — but it is a real SLA with four polls of headroom, unscaled, and the most load-sensitive site in this table. Scaling it means scaling the `waitFor` timeout with it. |
| `packages/llm-client/tests/integration/vendor-session.test.ts` ("stops a CLI that ignores SIGTERM within 2 s") | `expect(Date.now() - started).toBeLessThan(2000)` around `session.interrupt()` on a fake CLI that ignores SIGTERM | *Discriminating*: the Sidecar's requirement is that an interrupt stops the turn within 2 s, so the bound is the requirement and cannot be multiplier-scaled. It separates the 500 ms `INTERRUPT_GRACE_MS` escalation (the whole test measured ~0.7 s) from the 5 s background force-kill default (measured past 5 s, the regression it guards). Counting cannot replace it: the claim is about the kill's latency. |
| `packages/rex/tests/unit/core/requirements-trace.test.ts:82` | `expect(elapsed).toBeLessThan(250)` around one `findNextTask` over a 30-epic, 3 330-item tree | *Discriminating*: separates the linear selection from the quadratic one it replaced, which its comment records at ~500 ms here. The bound's job is to sit below that, so it cannot be multiplier-scaled — ×2 already passes the regression. The clean reading is not recorded. Counting `findNextTask`'s inner visits would replace the clock. |

---

## Not clock-derived, but load-sensitive for a different reason

A second family: real timers driving an *ordering* or a *count*. Nothing in
these assertions names a duration, so the clock detector cannot see them — they
were listed by hand here until 0.8.0, which is the arrangement that goes stale.
**`wall-clock-inventory-policy.test.js` now scans for them too**: an awaited
non-zero sleep followed by an `expect(` with no `await` in between. The hand
list below is now a record of what was done, not the mechanism.

### Converted

| Site | Was | Now |
|---|---|---|
| `packages/web/tests/unit/server/register-scheduler.test.ts` | `expect(maxConcurrent).toBe(1)` after a real 150ms sleep with a 15ms interval and a 50ms callback, and `expect(callCount).toBeGreaterThanOrEqual(1)` after 100ms with a 30ms interval. A starved event loop delivers no tick in either window, and `maxConcurrent` comes back 0 with the overlap guard working perfectly. | Fake timers. The overlap test holds one cycle open with a gate across ten firings and asserts `getTaskUsage` was called once, then releases it and asserts the next firing runs a cycle — the guard must also let go. The interval test asserts nothing fired at 29ms and one tick fired at 30ms. Regressions injected: disabling the `running` guard gives 10 concurrent calls against a bound of 1; adding 5ms to the resolved interval fails the second — where `≥ 1` after 100ms passed it. |
| `packages/web/tests/integration/seam-register-scheduler.test.ts` | Four real 50–100ms waits for a 10ms interval, then `toHaveBeenCalled()` / `expect(fired).toBe(true)`. | Each test waits on a promise the injected callback resolves. A seam that never fires now trips vitest's timeout ("never called") instead of failing an assertion about something that merely had not happened yet. The broadcast test also gained the assertion it was named for: it slept 80ms and then checked only `collectAllIds`, never `broadcast`. |
| `packages/hench/tests/unit/store/run-retention-scheduler.test.ts` | `expect(broadcasts.length).toBeGreaterThanOrEqual(1)` after a 600ms wait on a 50ms interval. The comment acknowledged 100–200ms event-loop delays under full-monorepo load; the response had been to widen the window rather than remove the dependency on it. | Gated on the first `broadcast` call. |
| `packages/rex/tests/unit/store/file-lock.test.ts` | `expect(order).toEqual([...])` in two tests, resting on a real 5ms delay landing inside a real 50ms / 300ms critical section. | Promise gates: the holder signals that it owns the lock, the waiter is created, and the holder is released only afterwards — an unbounded hold rather than a 300ms approximation of one. An intermediate assertion proves the waiter did not run while the holder was inside. **Measured limit, recorded so it is not re-derived:** removing the in-process mutex is caught only intermittently, because the file lock refuses the second entrant independently and produces a rejection whose timing the filesystem decides. What the conversion guarantees is that the *passing* verdict is not a timing accident. |
| `packages/hench/tests/unit/queue/execution-queue.test.ts` | `expect(order).toEqual([...])` after a 10ms "allow all microtasks to settle" sleep, and three "simulate async work" sleeps of 1–10ms — one of them `Math.random() * 5`, so the interleaving a passing run exercised was unknown and unrepeatable. | `release()` shifts and resolves synchronously, so the FIFO test releases all three slots and awaits the three acquisitions; hand-off order is then microtask order. Work sleeps became microtask yields, staggered by index rather than by `Math.random()`. Injecting LIFO insertion fails the converted test in 0ms with a real diff — while the neighbouring unconverted FIFO test, which awaits each acquisition before the next release, deadlocks and reports a 30s timeout instead. |
| `packages/web/tests/unit/viewer/elapsed-time-memoization.test.ts` | `expect(formatElapsed(...)).toBe("30s")` on a fixture built from `Date.now()` a few statements before `formatElapsed` reads the clock again; a second of drift flips the string. | `vi.setSystemTime` pins the instant for the block. Fake timers were already installed by the outer `beforeEach`, but nothing fixed the instant they started from, so the two reads were equal by luck rather than by construction. |

`packages/rex/tests/integration/concurrent-write-lost-update.test.ts:224,284`
looks like this family and is not: its ordering is forced by explicit promise
gates, so load cannot reorder the verdict. Its `await sleep(150)` is a
*negative* window — it only gives the bug more chance to appear, and the gate
decides the verdict — which is why the scanner's `await`-free rule does not
flag it. That distinction is the rule, not an exemption: a sleep that must be
long enough for *correct* behaviour is the defect; a sleep that widens the
window for *broken* behaviour is sound.

### Open — real sleep before the assertion, not yet converted

Captured mechanically by the scanner at the time it was added, not reviewed
one by one. They are listed so the gate ratchets: anything **not** on this list
that matches must be converted or argued for. Do not read inclusion as
approval — read it as "this existed before the detector did".

Waiting on a spawned process or CLI:

- `tests/e2e/cli-prd-no-json-writes.test.js`
- `tests/e2e/cli-refresh.test.js`
- `tests/e2e/cli-start.test.js`
- `tests/e2e/cli-web.test.js`
- `tests/e2e/pair-programming-timeout-tree-kill.test.js`
- `tests/e2e/stop-orphan-children.test.js`
- `tests/integration/exec-interrupt-forwarding.test.js`
- `tests/integration/scheduler-startup.test.js`
- `tests/unit/web-port-occupant.test.js`
- `packages/hench/tests/integration/commit-msg-timer.test.ts`
- `packages/hench/tests/integration/git-mutation-failures.test.ts`
- `packages/hench/tests/integration/livelock-cli-spawn.test.ts`
- `packages/hench/tests/integration/stale-commit-msg-quarantine.test.ts`
- `packages/llm-client/tests/integration/exec-timeout-tree-kill.test.ts`
- `packages/rex/tests/e2e/cli-no-json-writes.test.ts`
- `packages/rex/tests/integration/backup-snapshots.test.ts`

Waiting on a server or socket:

- `packages/web/tests/integration/hench-runs-dashboard.test.ts`
- `packages/web/tests/integration/ws-health-integration.test.ts`
- `packages/web/tests/integration/server/routes-commands.test.ts`
- `packages/web/tests/integration/server/websocket.test.ts`
- `packages/web/tests/unit/server/ws-health-tracker.test.ts`

Waiting on a viewer effect or render:

- `packages/web/tests/unit/viewer/a11y-semantic-html.test.ts`
- `packages/web/tests/unit/viewer/next-steps-panel.test.ts`
- `packages/web/tests/unit/viewer/prune-diff-tree.test.ts`
- `packages/web/tests/unit/viewer/tier3-surfaces.test.ts`
- `packages/web/tests/unit/viewer/tree-event-delegate.test.ts`
- `packages/web/tests/unit/viewer/workspace-switcher.test.ts`
- `packages/web/tests/unit/viewer/workspaces-view.test.ts`

---

## Polling waits bounded by a wall-clock deadline

A third family, and the last one to get a detector. `const deadline = Date.now()
+ TIMEOUT_MS` with a `while (Date.now() < deadline)` around a read: of a pidfile,
an HTTP endpoint, a process table, a log. Nothing names a duration and nothing
sleeps before an assertion, so detectors 1 and 2 are both blind — yet if the
thing being waited for has not happened by the deadline, the suite fails with the
code unchanged. That is the same `(code, machine load)` verdict the whole
register exists for, reached by a different road.

Most of these are legitimate: TESTING.md, Family 3 is explicit that a bounded
poll around a real process is a hang guardrail, and a guardrail has to have a
bound. **Being listed here is not an accusation.** The distinction that matters
is between a poll that bounds a hang and a poll whose expiry *is* the verdict,
and that distinction cannot be seen in a regex — which is why it is written down
instead.

### Converted

| Site | Was | Now |
|---|---|---|
| `tests/e2e/cli-ci-child-cleanup.test.js` — `waitForPidRecords` | `while (Date.now() < deadline)` re-reading `ci-child-pids.jsonl` until the required records appeared, first at a raw 3000ms and then at `3000 * BUDGET_MULTIPLIER`. Failed at 9277ms under full-suite load on 2026-09-28 with "Timed out waiting for required CI child records", on a run where the product worked. | A promise gate with no deadline: it ends when the records arrive, or when the CLI parent exits without them. Both outcomes are events. The failure path gained the parent's exit code, the records written so far and its stderr. Falsification recorded in the narrative above. The file still matches this detector, by design — `waitForPidExit` bounds the product's own 5s force-kill timer and is a genuine guardrail. |

### Scaled — still a deadline, now with the load allowance

| Site | Was | Now |
|---|---|---|
| `tests/e2e/mcp-transport.test.js` — `waitForServer` | A fixed 8000ms poll of the port file and `/`, inside a 15000ms `beforeAll`. Failed twice on the Intel Mac CI job (159576714083, 162141524665) with no server output and no early exit, while other tests in those jobs started the same server; the passing file takes up to 7.3s there. | `SERVER_START_TIMEOUT_MS = 2_000 * BUDGET_MULTIPLIER` (40s at the default); the hook's limit is that plus 10s. Still a hang guardrail: an early exit fails at once. Either failure carries stdout, stderr and the last poll state (no port file, or the port it named and why the fetch failed). |

### Registered baseline — not reviewed one by one

Captured mechanically when the detector was added, exactly as the sleep list
above was. They are listed so the gate ratchets: anything **not** on this list
that matches must be converted or argued for. Do not read inclusion as approval.

**One measured fact about all of them: none scales its deadline with
`NDX_TEST_TIME_MULTIPLIER`.** The documented 20x load allowance reaches none of
these waits, which is the same exposure `cli-ci-child-cleanup.test.js` had before
it blew up. That is a finding, not a fix — converting or scaling fifteen files
belongs in its own task, with each deadline measured rather than multiplied on
sight.

Waiting on a spawned process or CLI:

- `tests/e2e/cli-child-cleanup.test.js`
- `tests/e2e/cli-orphan-cleanup.test.js`
- `packages/hench/tests/integration/rollback-prompt.test.ts`
- `packages/hench/tests/unit/agent/lifecycle/rollback-prompt-message.test.ts`
- `packages/hench/tests/unit/agent/shared-lifecycle.test.ts`
- `packages/hench/tests/unit/store/run-log.test.ts`

Waiting on a server, hub or daemon:

- `tests/e2e/cli-start-hub.test.js`
- `tests/e2e/cli-start-two-projects.test.js`
- `tests/e2e/mcp-transport-hub.test.js`
- `packages/web/tests/integration/hub-admission.test.ts`
- `packages/web/tests/integration/hub-admission-auth.test.ts`
- `packages/web/tests/integration/hub-daemon.test.ts`
- `packages/web/tests/integration/hub-registry-heal.test.ts`
- `packages/web/tests/integration/workspace-scoped-prd-writes.test.ts`
- `packages/web/tests/integration/workspace-slot-dispatch.test.ts`

---

## Adding a new timed assertion

1. Try technique 1 first. For a tree or graph operation,
   `packages/web/tests/helpers/tree-work-count.ts` already counts traversal
   steps and Preact render work; `dom-performance-monitor.test.ts` counts DOM
   accesses.
2. If you reach for a clock, prefer a growth ratio, derive the bound by
   measuring clean *and* injecting the regression, and record both numbers next
   to the constant. `write-path-profile.test.ts` and `folder-tree-parser.test.ts`
   are the worked examples.
3. A ratio only cancels load when both readings face the same preemption risk.
   Measured here: `diffItems` timed across an 8x size step read 7.7x idle and
   46.5x loaded, because the small-size batch fits in a clean scheduler slice and
   the large one does not. Check that before trusting a ratio on cheap work — and
   be willing to conclude a ratio is not available. `SearchIndex.search` is
   fixed-cost dominated at any size a route test would serve (0.150ms at 250
   items, 0.182ms at 1000 — 1.21x for a 4x step), so the route's budget became a
   containment assertion instead.
4. A ratio's bound comes from the separation you measure, not from a convention.
   `folder-tree-parser.test.ts` uses `sizeRatio * 4` because its injected
   quadratic reads 128x against a linear 11x. `SearchIndex.rebuild` re-reads and
   re-parses the PRD file on every call, so I/O dominates the linear baseline and
   compresses the gap — clean 13.61x against an injected 63.26x, where `* 4`
   would be 64 and let the regression pass. Its bound is `sizeRatio * 2`. Copying
   the headroom from a neighbouring test is how a ratio goes quietly vacuous.
5. Absolute budget as a last resort, scaled through `BUDGET_MULTIPLIER`, named
   for the property it guards rather than for a millisecond figure — and never
   where the bound's job is to sit below another number.
6. Add a row here.
