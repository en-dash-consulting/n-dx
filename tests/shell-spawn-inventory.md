# Shell-spawning tests

Every test site that runs a shell as a real process, and how it is guarded.

`sh` is not on PATH in a stock Windows shell. It ships with Git for Windows
(`C:\Program Files\Git\usr\bin\sh.exe`), which Git Bash exposes and
PowerShell/cmd.exe do not. Before the guards below, the same commit passed from
Git Bash and failed from PowerShell — and none of the failure messages mentioned
a shell. Two of those investigations were opened as suspected regressions during
a merge.

The `sh` indirection is deliberate everywhere it appears and must not be replaced
by spawning `node` directly. libuv assigns every non-detached child it spawns on
Windows to a global job object, so a node-spawns-node tree reaps itself when the
parent dies and the test passes without proving anything — an earlier version of
the orphan test was vacuous for exactly that reason. `sh -c` is also the real
production path (`execShell`).

## Two kinds of dependency

**Scaffolding.** The shell stands in for a non-libuv intermediate so the process
tree is worth testing. A missing shell is a test-environment problem, and the
test skips.

**Under test.** hench's tools used to run `exec("sh", ["-c", cmd])` on *every*
platform, which made a POSIX shell a genuine runtime requirement of the product
on Windows: without it, `run_command` and the post-task test runner did not work
on that machine either.

That is no longer true. `execShellCmd` now resolves the shell per platform —
`sh -c` where a POSIX shell exists, `cmd.exe /d /s /c` on a Windows box without
one (`buildShellInvocation`, `packages/llm-client/src/exec.ts`) — so the product
runs shell commands from PowerShell and cmd.exe. The tests in this category
still skip without `sh`, because what they assert IS POSIX shell behaviour
(pipes, single quotes, `2>/dev/null`); the skip now means "POSIX semantics went
unverified on this host", not "the product does not work here". Un-skipping them
would mean writing cmd.exe-semantics twins, which is a separate piece of work.

## Inventory

Counts are per test case. Measured 2026-08-20 by running each file from
PowerShell (no `sh`) and from Git Bash (`sh` at `/usr/bin/sh`), same commit.

| Site | Kind | Cases needing `sh` | Before | Guard |
|------|------|-----|--------|-------|
| `tests/e2e/stop-orphan-children.test.js` | scaffolding | 1 of 2 | 1 false failure (`expected false to be true` after a 5s wait) | `itNeedsPosixShell` + spawn error, shell exit status and shell stderr surfaced |
| `tests/integration/exec-interrupt-forwarding.test.js` | scaffolding | 2 of 3 | 1 false failure, 10s burn | `describeNeedsPosixShell` (the listener-registration case spawns node directly and runs ungated on every host) |
| `packages/llm-client/tests/integration/exec-timeout-tree-kill.test.ts` | scaffolding | 6 of 6 | 4 false failures + **2 false passes** | `describeEachNeedsPosixShell` |
| `packages/llm-client/tests/integration/exec-exited-leader-tree-kill.test.ts` | scaffolding | 2 of 2 | — (new, 2026-12-16) | `describeEachNeedsPosixShell`, plus `it.skipIf` on Windows, which has no process group to probe. The worker's pid file and its stdout ticks are asserted, so a shell that never launched cannot pass |
| `packages/hench/tests/unit/tools/shell.test.ts` | under test | 14 of 34 | 13 false failures + **1 false pass** | `describeNeedsPosixShell` ×4, `itNeedsPosixShell` ×2 |
| `packages/hench/tests/unit/tools/test-runner.test.ts` | under test | 4 of 58 | 2 false failures + **2 false passes** | `itNeedsPosixShell` ×4 |
| `tests/unit/release-version-script.test.js` | under test | 2 of 4 | — (new, 2026-10-09) | `describeNeedsPosixShell`; the spawn's own error is asserted absent, so a shell that never launched cannot pass the failing-`changeset` case. The script is the root `version-packages` script, which the release workflow runs on Linux |
| `packages/hench/tests/integration/repo-command-env.test.ts` | under test | 6 of 6 | — (new, 2026-10-16) | `describeNeedsPosixShell`; the audit case puts a `#!/bin/sh` stand-in `pnpm` on PATH, and the control case sets a variable with the POSIX `NAME=value cmd` prefix, so the suite skips as a whole without `sh` |
| `packages/hench/tests/integration/test-worker-cap.test.ts` | under test | 5 of 7 | — (new, 2026-11-12) | `describeNeedsPosixShell` around the five command cases; each probe exits 0 only when it sees the expected `NDX_TEST_MAX_WORKERS`, so a shell that never launched cannot pass. The two guard cases spawn nothing |
| `packages/hench/tests/integration/trust-agent-shell-env.test.ts` | under test | 2 of 2 | — (new, 2026-10-27) | `describeNeedsPosixShell` + `itNeedsPosixShell`; both cases drive `run_command` through `toolRunCommand` and read back what a `node -e` probe prints, so a shell that never launched returns an error string rather than `"false"` or `"true"` and cannot pass either case |
| `packages/hench/tests/integration/commit-look-hooks.test.ts` | under test | 1 of 6 on POSIX | — (new, 2027-01-02) | `describe.skipIf(process.platform === "win32")` guards the case that runs the `pre-commit` wrapper through `sh`; it asserts the exit code and the wrapper's own message on stderr, so a shell that never launched cannot pass. The other cases start git, which runs the hooks |
| `packages/hench/tests/integration/recovery-renames.test.ts` | under test | 1 of 19 on POSIX | — (new, 2026-11-12) | `it.skipIf(process.platform === "win32")` guards the ordinary quoted recovery case, which executes rendered commit and stash commands through `sh -eu -c` in a disposable Git repository; `execFileSync` surfaces launch and command failures. The remaining rename cases invoke Git directly and retain their platform-specific filename coverage |
| `packages/hench/tests/unit/tools/git.test.ts` | under test | 7 of 25 | 7 false failures (`expected 'Exit code: 1' to contain 'branch'` etc.) | `itNeedsPosixShell` ×7 |

Totals: 33 guarded cases across 5 files — 26 were failing, 5 were passing
vacuously, and 2 are the POSIX-only interrupt cases that skip on Windows for a
separate, already-stated reason. (The `git.test.ts` row was measured 2026-08-25;
it was missed by the original hand audit, which is why the completeness scan
below now exists.)

The false passes matter more than the false failures. A case asserting "nothing
was written after the timeout" is trivially satisfied when nothing ever ran, and
`reports exit code on failure without output` is satisfied by a spawn that
failed to launch. Those were green on a machine where the behaviour was never
exercised.

## Sites that need no guard

| Site | Why it is safe |
|------|----------------|
| `tests/e2e/cli-init.test.js:116` | Selects `isWin ? "cmd.exe" : "sh"` — already platform-branched |
| `packages/web/tests/integration/server-teardown-children.test.ts` (shell in `packages/web/tests/fixtures/orphan-tree/preload.mjs`) | Scaffolding, already platform-branched: `cmd.exe` on win32, `sh` elsewhere, where POSIX guarantees it. The shell is the non-libuv intermediary that makes the Windows case non-vacuous |
| `tests/e2e/pair-programming-timeout-tree-kill.test.js`, `tests/integration/pair-programming.test.js` | Go through `runShellTestCommand`, which uses `shell: true` — Node picks `ComSpec`/cmd.exe on Windows, so PATH is not consulted for `sh` |
| `tests/e2e/published-imports-resolved.test.js:60` | `shell: true`, as above |
| `tests/integration/ci-docs-build-env.test.js` (`ndx ci`'s `pnpm docs:build`, `packages/core/ci.js`) | Production uses `shell: true` only on win32, so PATH is not consulted for `sh`. The repository owns the script, so the spawn gets `loadShellTestEnv` — the repository-command environment. The test sends that spawn to `node -e` with the options ci.js chose, so no shell is involved |
| `packages/hench/tests/unit/tools/go-test-runner.test.ts` | Passes from PowerShell — verified, no shell-dependent assertion |
| `packages/hench/tests/integration/test-gate.test.ts` | Asserts result structure only, never shell output, so it neither fails nor passes *because of* the shell. (The `runTestGate` cases in the unit `test-runner.test.ts` that once shared this rationale now fake `execShellCmd` and start no shell.) |
| `packages/hench/tests/unit/tools/test-gate-tree-kill-warning.test.ts` | Imports `test-runner` only for `withTreeKillWarning`, a pure string formatter; it runs no command |
| `packages/hench/tests/unit/process/validation-run-host-identity.test.ts` | One `runTestGate` case runs `node -e "require('fs').writeFileSync('ran', '')"`: node is on PATH by definition of running the suite, and the command quotes only with `"` and `'`, which `sh` and cmd.exe both pass through. It asserts the file the command wrote and the slot warning, never shell output |
| `packages/hench/tests/integration/test-gate-timeout-config.test.ts` | The one spawning case runs `node -e "setTimeout(...)"` — node is on PATH by definition of running the suite, and the command is shell-syntax-free, so it launches identically through `sh` and cmd.exe. The case asserts the timeout kill, not shell output |
| `packages/hench/tests/integration/test-gate-kill-tree.test.ts` | Runs `node suite.cjs` through `runTestGate` — shell-syntax-free, so it launches identically through `sh` and cmd.exe, as in `test-gate-timeout-config.test.ts`. The real-process cases are `describe.skipIf(win32)` anyway, because a libuv job object reaps node trees there regardless of the kill under test; the `describeTermination` cases spawn nothing |
| `packages/hench/tests/integration/rollback-directories.test.ts` | Calls real Git directly with `execFileSync`, without a shell; launch failures throw. Disposable repositories and scripted rollback confirmation assert nested directory removal, baseline file/directory preservation, and unchanged staged Git state. No platform skips |
| `packages/hench/tests/unit/tools/test-gate-failure-digest.test.ts` | Spawns no shell: every `runTestGate` and `finalizeRun` case stubs `execShellCmd`, and `extractFailureDigest` is pure. The git fixture uses `execFileSync("git", …)` directly |
| `packages/hench/tests/unit/tools/test-gate-first-failure.test.ts` | Spawns no shell: `firstFailureForSuite` is a pure string function; nothing in the file calls `runTestGate` |
| `packages/hench/tests/unit/agent/lifecycle/test-gate-prompt.test.ts` | Spawns no shell: `promptTestGateFailure` only drives an injected or mocked readline; it never runs the gate |
| `packages/hench/tests/unit/guard/guard-integration.test.ts` | Spawns no shell: its one `run_command` case asserts the guard refuses a `cwd` that links outside the project, which throws before any process starts |
| `packages/hench/tests/unit/guard/sandbox.test.ts` | The routing cases inject a fake sandbox whose invocation runs `node -e`, never `sh`. The live confinement suite runs `sh` through `sandbox-exec`/`bwrap` and is `describe.skipIf` no usable backend, which includes every Windows host |
| `packages/hench/tests/integration/gate-changed-files.test.ts` | Guards removed 2026-09-09: `execShellCmd` now resolves a shell the platform actually has (`sh` where present, else cmd.exe), and `exit 0` is a builtin in both — so the gate cases run everywhere. The empty-changed-set case never spawned at all |
| 4 cases in `packages/hench/tests/unit/tools/git.test.ts` (`runs git branch`, `properly handles quoted args…`, `handles args with special characters…`, `records git operations in policy audit log`) | Assert shape (`typeof result === "string"`) or guard bookkeeping that happens before the spawn — verified passing from PowerShell without `sh` |
| Files writing `#!/bin/sh` shims (`cli-auth`, `cli-config`, `cli-stale-check`, `codex-integration`, `assistant-parity-smoke`, `llm-client/tests/helpers/fake-cli.ts`) | Write a script; execution is either POSIX-only (where `/bin/sh` exists by definition) or routed through cmd.exe on Windows |
| Unit tests asserting the resolved shell (`llm-client/tests/unit/exec.test.ts`, `hench/tests/unit/process/exec.test.ts`, `hench/tests/unit/agent/completion.test.ts`) | Inspect a fake spawn's arguments; no process is created. All three now pass `_platform`/`_posixShellAvailable` explicitly, or accept either shell — the earlier unconditional `cmd === "sh"` assertions passed from Git Bash and failed from PowerShell once `execShellCmd` became platform-aware |
| `packages/llm-client/tests/integration/exec-shell-windows.test.ts` | Runs real commands, but only through `cmd.exe`, and the whole suite is `describe.skip` off win32. It is the inverse of every other row here: it needs the *absence* of a POSIX shell, which it arranges by forcing the cmd.exe branch and scrubbing Git/MSYS/Cygwin directories from the child's PATH. Nothing to guard — a host with `sh` still runs it |
| `tests/e2e/architecture-policy.test.js` | Spawns nothing. The flagged `"sh", ["-c"` text is the POSIX_SHELL_SPAWN_RE detector and its exemption prose — the guard that keeps production code from spawning a shell by name |
| `packages/hench/tests/unit/schema/validate.test.ts` | Spawns nothing. Imports exactly one binding from `tools/test-runner.js` — the numeric constant `DEFAULT_TEST_GATE_TIMEOUT_MS` — to hold the zod default to the gate's own budget rather than to a third copy of the literal. `runTestGate` is never called; the detector flags the module edge, not a spawn |

## Helpers

One per suite boundary, because a package's tests do not reach into the
repo-root test tree. All three delegate to the same production probe,
`isExecutableOnPath` (`packages/llm-client/src/exec.ts`), so tests answer "can
spawn find this?" the way the shipped code does. Only the wording differs, since
what a missing shell *means* differs by suite.

| Helper | Serves |
|--------|--------|
| `tests/helpers/posix-shell.js` | Root suite (`tests/**`) |
| `packages/llm-client/tests/helpers/posix-shell.ts` | llm-client package suite |
| `packages/hench/tests/helpers/posix-shell.ts` | hench package suite (imports the probe through `llm-gateway`) |

Each skips rather than fails: a red suite that means "wrong shell" teaches
developers to ignore red. The reason travels in the suite/case name so the
reporter states it, and a fuller explanation with the remedy is printed once per
process.

## Adding a test that spawns a shell

1. Use one of the helpers above — do not call `spawn("sh", …)` unguarded.
2. Do not discard the spawn's own error. `stdio: "ignore"` is about the child's
   output; a failed launch must stay observable, and when the spawn happens in a
   helper process, record it somewhere the assertion can read it back (see
   `stop-orphan-children.test.js`).
   Three failures hide behind a shell, not one: spawn's `error` event covers only
   the shell itself. What the shell *launches* fails on the shell's stderr, and
   its status is lost unless you ask for it — `wait` with no operand exits 0 no
   matter how its jobs died, so background a job as `cmd & pid=$!` and
   `wait "$pid"`. A grandchild that cannot start (Windows `sh` from Git for
   Windows, whose PATH need not contain Node) otherwise presents as a silent
   readiness timeout. Pass absolute, `/`-separated executable paths for the same
   reason.
3. Check whether your assertion can pass *without* the shell. If it can, it is a
   false pass waiting to happen — guard it even though it is green today.
4. Add a row here. This step is enforced:
   `tests/e2e/shell-spawn-inventory-policy.test.js` scans every test file for
   real shell spawns (direct `spawn("sh", …)` or an unmocked import of a
   shell-backed hench tool module) and fails when a flagged file has no entry
   in this document.
