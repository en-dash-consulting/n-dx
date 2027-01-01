# Testing Conventions

> **Canonical.** A condensed version of this page is published at
> [`docs/contributing/testing.md`](docs/contributing/testing.md) for the docs site.
> Make changes here first, then reflect anything user-facing in the site copy.

## Before Trusting a Red Result

A stale `node_modules` produces failures that look exactly like real defects —
observed 2026-08-24, a typescript installed at 5.9.3 against a declared ^6.0.3
failed `pnpm typecheck` on a correct test while CI was green on the same commit.
`pnpm typecheck` therefore runs `pnpm deps:check` first
(`scripts/check-dependency-drift.mjs`): it compares every workspace dependency's
installed version against its declared range and fails with a per-package report
when they disagree. If it fires, run `pnpm install` — do not debug the red
typecheck or test result until the tree is in line.

## Test Directory Structure

Every package must maintain three test tiers:

```
packages/<name>/tests/
  unit/           # Isolated function/class tests (no I/O, no network)
  integration/    # In-process contract tests (real stores, gateways, pipelines)
  e2e/            # Full CLI/process tests (spawn commands, validate output)
  fixtures/       # Shared test data
```

### Unit-tier guard

"No I/O, no network" is enforced while the tests run, by
`tests/unit-tier-guard.mjs`, which `tests/setup-hermetic-env.js` installs in
every suite. In a test file under any `tests/unit/` directory it refuses:

| Reason | What it catches |
|---|---|
| `spawns-git`, `spawns-process` | Any `child_process` spawn, checked in the alias every vitest config uses (`tests/hidden-child-process.js`) before the OS sees it; for untransformed modules (CommonJS `require`, `createRequire`), the real module's `spawnSync`, `execSync` and `execFileSync` and `ChildProcess.prototype.spawn`. A call is counted once |
| `listens` | `net.Server#listen` (so every HTTP server) and `dgram` bind |
| `network` | A socket connect or in-process `fetch` to a host that is not loopback. Loopback is the fetch recorder's rule (`tests/fixtures/no-network/loopback.mjs`), so the two never disagree |
| `sleeps` | A timer with a delay above 0 that settles a promise and is never cancelled (rule below) |

A refused spawn, listen or connect throws at the call. Every violation,
sleeps included, also fails the test in `afterEach`, so code that catches the
error cannot hide it. The message names the rule and says to move the test to
`tests/integration/`. Reading and writing files, temp directories included,
is allowed.

**Whose call it was.** Each file's suite runs inside an `AsyncLocalStorage`
holding its path (an `aroundAll` in the setup file), so in a shared worker a
call made by work an earlier file left running — a kill, a child's close
handler, a timer — still fails, but the message names that file as the one to
fix. The running file's register rows do not excuse it and it never keeps one
of them alive. Top-level code and imports run before the suite, so a call from
there has no known owner, and the message says so. A recording
(`NDX_UNIT_TIER_RECORD`) stores the owner, and `scripts/unit-tier-register.mjs`
reports a call whose owner is another file as a leak, charged to neither file:
it writes no row for one and exits 1, `--write` included.

**What a sleep is.** A timer settles a promise when its callback is a
promise's own resolve or reject (`new Promise((r) => setTimeout(r, ms))`), or
when it comes from `node:timers/promises` (so `util.promisify(setTimeout)`).
Delay 0 or none is a yield, never a sleep. The verdict is reached at the end
of each test, in the guard's `afterEach` (after the file's own `afterEach`):
a timer set during the test that nobody has cleared by then is a sleep,
whether or not it fired; a cleared one is not, even if it ran out first.
Timers set in `beforeAll` or `afterAll` are judged the same way at the end of
the file. Whether a timer fired is never asked, so machine load cannot change
a verdict. A `timers/promises` timer is cancelled only when its abort signal
was aborted. So a time limit that is never cancelled fails too: the message
says to cancel it, or to move the test to `tests/integration/` if the wait is
real. Fake timers are never sleeps.

**The code check.** The run-time rule cannot see a timer whose callback wraps
the resolve (`setTimeout(() => resolve(v), ms)`), nor a wait that only runs
on a slow machine. `tests/unit-tier-wait-scan.mjs` reads each unit test
file's own code, without a compiler, for a `setTimeout` above 0 ms inside
`new Promise(...)` that settles it, directly or through such a wrapper. Only
code counts: the contents of quoted strings, template text, line and block
comments and regular expression literals are blanked before it looks, so
sample code kept in a string is not a wait, while code inside a template's
`${...}` still is. A
timer whose handle is kept in a variable is skipped only when the file's code
also cancels that name (`clearTimeout(t)` or `clearInterval(t)`): keeping a
handle is not evidence of a cancel, and the run-time rule cannot see a kept,
wrapped resolve. The policy test fails a file
with such a wait and no `sleeps` row; only the guard's own test file is
exempt, by name, because it waits on purpose.

**Known limit: a test that waits for a limit to run out passes,** because the
code cancels the timer afterwards. Three files do this:
hench `tests/unit/process/validation-run-session-slot-dir.test.ts`,
llm-client `tests/unit/codex-scratch-env.test.ts` and
rex `tests/unit/cli/mcp-workspace.test.ts`. They are acceptable because the
wait is the behaviour under test, and it is short: 10 ms, once. A long limit,
such as 5 seconds, cannot cite them as a precedent; give it an injectable
clock or fake timers, or move the test to `tests/integration/`.

**Known limit: a wait in product code or a helper is not detected.** The code
check reads only the test file, and the run-time rule sees only a timer whose
callback is the promise's own settle. So a wrapped resolve
(`setTimeout(() => resolve(v), ms)`) in the module under test or in a shared
helper passes both, and a unit test that awaits it really sleeps.

**The register.** Files that broke the rule when it was enforced are listed in
[`tests/unit-tier-register.md`](tests/unit-tier-register.md), one row per file
and reason from the fixed set above, with the systems the row applies to.
`spawns-git` rows read `to move to integration`: that move is deferred, not
waived. The register only shrinks:

- An unregistered offender fails at the call (a sleep, at the end of the
  test, and only one the checks see: not a wrapped wait in product code or a
  helper, above).
- Every registered file runs in a worker of its own: `tests/vitest-isolation.mjs`
  reads the register when vitest starts and puts each listed file in the
  package's isolated project. There is no second list, and a missing or
  malformed register is an error. A memoised host probe (`which sh`,
  `vm_stat`, `ioreg`) therefore runs for every listed file that reaches it.
- A listed file that ran every test, passed, and never did what its row says
  fails in `afterAll` as stale, in any ordinary run. A `sleeps` row is stale
  only when the run never waited *and* the code check finds no wait in the
  file. A file that still lands in a shared (`isolate: false`) worker is never
  judged stale.
- `tests/e2e/unit-tier-register-policy.test.js` (in `root-policy`) fails a row
  whose file is gone, whose reason is outside the set, or whose note is wrong;
  a registered file left in a shared worker; and a file the code check flags
  without a `sleeps` row.

Isolating the listed files costs about 18 s on top of 117 s for all unit
tests on one Mac, and falls as the register shrinks.

**Recording it again.** One command runs every unit tier with the guard
recording instead of refusing, each file in a worker of its own, and prints
offending files per suite and reason, sleep calls per delay, and the
differences from the register:

```sh
node scripts/unit-tier-register.mjs record           # all suites; `record rex,web` for some
node scripts/unit-tier-register.mjs report --write   # apply the last recording to the register
```

`--write` adds each new offence, takes the recording's system off each row the
run proved stale (dropping a row once no system is left), drops each row whose
file is gone, and keeps rows for other systems. Its `Systems` for a `spawns-process` row comes
from the programs the file started (`sandbox-exec`, `vm_stat`, `sysctl` and
`getconf` run only on macOS; the sandbox probe is `which bwrap` on Linux;
`ioreg` is `reg` on Windows). A recording covers
only the system it ran on; record on Linux and Windows too before trusting a
row's systems.

**Footprint report.** `pnpm coverage:overlap <suite> --record` also lists unit
test files that execute more than `--max-sources` source files (default 30).
It never fails the run.

### Browser suites (web only)

The web package has two Playwright suites beside its vitest tiers. Both drive
the **built** dashboard (`packages/web/dist`) in headless Chromium, so rebuild
web (`pnpm --filter @n-dx/web build`) after a source change and install the
browser once (`npx playwright install chromium` in `packages/web`). Neither is
run by `pnpm test` or by CI; vitest only collects `*.test.ts`, and these are
`*.spec.ts`.

**`tests/e2e-ui/` — automated, LLM-free** (`pnpm --filter @n-dx/web test:e2e-ui`).
One fixture project and one `web serve` per spec file, local vendor on a dead
port. Besides the required `navigation.spec.ts` and the workflow specs, the
`happy-click/` directory holds one spec per page group (shell, SourceVision,
Rex, Hench, Live, Settings) that presses each control on a page and asserts
its intended effect, plus `sweep.spec.ts`, which deep-links every view and
clicks every control the click policy allows as a broad "nothing throws" net.

- The deny list is `happy-click/helpers/click-policy.ts`. A control that
  spawns a process, needs the vendor, destroys fixture state or leaves the page
  (clipboard, download, new tab, OS dialog) is named there and is exercised
  only by a scripted test that knows what to assert. **Add to it in the same
  change that adds such a control.**
- One `test()` per page. Never click a control whose enabled state depends on
  a pending effect: `expect(...).toBeEnabled()` first (Family 2 below).
- The Settings pages sit behind a leave guard: a test that edits a field must
  Discard or Save before it navigates (`happy-click/helpers/settings.ts`).
- `createFixtureProject({ sources: true })` seeds a few importing source files
  so Files, Zones and the map have data; the workflow specs use the bare
  fixture.

**`tests/e2e-ui-manual/` — manual, real vendor, video** (`pnpm --filter @n-dx/web test:e2e-manual`).
Three flows against the operator's real Claude CLI login (and Codex when
`codex` is on PATH): a typed prompt that becomes a task the agent completes;
a full analysis, a task added through the Add form, completed by the agent;
and a Settings vendor/model switch followed by a three-task iteration run on
Claude, then on Codex. Every test records a 1280×720 video and a trace into
`packages/web/test-results/manual/`, attaches the hench run records and run
logs, and the HTML report is at `playwright-report/manual`
(`pnpm --filter @n-dx/web test:e2e-manual:report`). Both directories are
gitignored.

- **It spends tokens and takes 20–60 minutes.** Runs are non-deterministic by
  design; a failed agent run is reported with its attached record and log,
  never retried.
- Run it from a plain terminal, not from inside a Claude Code session — the
  session's `CLAUDECODE` / `CLAUDE_CODE_SESSION_ID` leak into the spawned
  server (Family 4), and only the first is stripped on the way to the agent.
- Knobs: `NDX_E2E_CLAUDE_MODEL` (default `claude-haiku-4-5`),
  `NDX_E2E_CODEX_MODEL` (default `gpt-5.5`), `NDX_E2E_RUN_TIMEOUT_MS` per task
  (default 15 min), `NDX_E2E_ANALYZE_TIMEOUT_MS`, `NDX_E2E_MANUAL_TIMEOUT_MS`
  per test (default 45 min), `NDX_E2E_KEEP_FIXTURE=1` to keep the temp project.
- A flow skips, naming the reason, when its vendor CLI is missing or the
  dashboard's own credential probe (`GET /api/commands/auth`) fails.
- Run one flow at a time while iterating: `-- --grep prompt`, `--grep analysis`,
  `--grep Claude`.

### Tests that need built grammars

`pnpm build` does not build the tree-sitter grammars; they are a separate,
never-committed build artifact (`build/grammars/*.wasm` in each pack). Without
them most tests in `@n-dx/lang-runtime` and the `@n-dx/lang-*` packs, and
sourcevision's pack tests, **skip** and pass green — `skipUnlessGrammar`
(lang-runtime) and `skipUnlessPackRuns`
(`packages/sourcevision/tests/helpers/workspace-pack.ts`) name the missing
grammar as the skip reason. `node scripts/grammar-suites.mjs --list` prints
the affected suites, one per line.

```sh
pnpm -r --workspace-concurrency=1 run build:grammars   # every pack, one at a time, as CI does
pnpm --filter @n-dx/lang-php build:grammars            # one pack
```

The first build downloads the pinned tree-sitter CLI and wasm toolchain into
`packages/lang-runtime/build/cache`. CI builds the grammars and sets
`SV_REQUIRE_GRAMMARS=1`, which turns every such skip into a failure; set it
locally to be sure a grammar test ran.

## Integration Test Tier

The integration tier bridges the gap between unit tests (isolated) and e2e tests
(full CLI spawn). Each package must have a `tests/integration/` directory with
tests that exercise in-process contract scenarios.

### Required Coverage

| Package | Required integration scenarios |
|---------|-------------------------------|
| rex | Store mutation correctness, tree traversal pipeline, task selection with real PRDStore, legacy PRD migration into the folder tree (`prd.md`, branch-scoped files, and JSON-only sources via `ensureLegacyPrdMigrated`), folder-tree serializer/parser round-trips, cross-vendor authoring regression (smart-add / recommend / reshape / reorganize / prune across Claude and Codex) |
| sourcevision | Analyzer pipeline phases in-process, zone detection with real file inventory |
| hench | Gateway re-export validation, agent loop with mocked LLM responses, self-heal test gate (`runTestGate` succeeds on green, fails fast on red), Codex-batch self-heal fallback |
| web | Cross-zone boundary checks, gateway re-export validation, messaging pipeline integration, cross-vendor pair-programming review (primary→reviewer direction, test-command pass/fail, reviewer-unavailable fallback), PRD refinement apply through `resolveStore` + `withTransaction` (accept writes under the lock, concurrent writer refused rather than overwritten, reject writes nothing) |
| llm-client | Adapter resolution, config loading with real filesystem |

Test-file pointers for the scenarios added above:

| Scenario | File |
|----------|------|
| Legacy multi-file PRD migration | `packages/rex/tests/unit/store/prd-migration.test.ts` |
| JSON → `prd.md` migration (one-shot + on-load) | `packages/rex/tests/unit/store/prd-md-migration.test.ts`, `packages/rex/tests/unit/store/file-adapter-markdown-migration.test.ts` |
| Markdown round-trip and dual-write | `packages/rex/tests/unit/store/markdown-roundtrip.test.ts`, `packages/rex/tests/unit/store/prd-write-routing.test.ts` |
| Cross-vendor rex authoring regression | `packages/rex/tests/integration/vendor-regression.test.ts` |
| Self-heal test gate | `packages/hench/tests/integration/test-gate.test.ts` |
| Test-gate timeout (`hench.fullTestTimeoutMs`) config precedence | `packages/hench/tests/integration/test-gate-timeout-config.test.ts` |
| Self-heal Codex-batch fallback | `packages/hench/tests/integration/self-heal-codex-batch.test.ts` |
| Pair-programming cross-vendor review | `tests/integration/pair-programming.test.js` |
| PRD refinement apply under the store lock | `packages/web/tests/integration/prd-refinement-apply.test.ts` |

### Running a subset of suites

`node scripts/run-all-tests.mjs` runs every suite. Suites are labelled `root`, the two root shards `root-shard-1` and `root-shard-2`, the four root subsets `root-policy`, `root-drift`, `root-docs` and `root-extensions`, plus each package directory that has a `test` script (`rex`, `hench`, `web`, …). `core` has no suite of its own; its tests are in `root`.

The root shards are vitest's `--shard=1/2` and `--shard=2/2` of `root`: vitest sorts the files by a hash of each path and cuts the list into equal parts, so there is no list to keep, but leaving a file out moves the cut. `tests/e2e/root-shards.test.js` therefore lists the halves with the exclusion every root run has, as the runner does, and checks them against vitest's own listing. One root file runs in neither half: `tests/gauntlet/sourcevision-evals/evals.test.js`, which makes paid LLM calls and runs only through `pnpm gauntlet:evals` (the pattern is `EVALS_EXCLUDE` in `scripts/lib/evals-exclude.mjs`); the test fails if any other file is missing. CI runs one half per job (`root+llm-client` and `root+lang`) so no job carries the whole root suite. `root`, `all` and `affected` never select a shard. Without a local bind, every shard excludes every bind-needing root file, so both halves still split the same set, but each shard's `test-gate: excluded=` line names only the files vitest lists in that shard.

```sh
node scripts/run-all-tests.mjs                       # root + every package
node scripts/run-all-tests.mjs rex,web               # named suites (labels, @n-dx/ names, "packages", "all")
node scripts/run-all-tests.mjs root-policy           # static policy tests only (~2 s)
node scripts/run-all-tests.mjs root-drift            # source-vs-twin drift tests only (~14 s)
node scripts/run-all-tests.mjs root-docs             # docs-page tests only (~2 s)
node scripts/run-all-tests.mjs root-extensions       # the fixture extension through the CLI and hub (~10 s)
node scripts/run-all-tests.mjs root-shard-1          # half of root, as CI's root+llm-client job runs it
node scripts/run-all-tests.mjs affected <baseRef>    # only suites the change since <baseRef> touches
node scripts/run-all-tests.mjs affected <baseRef> --list   # print the selection and why; run nothing
node scripts/run-all-tests.mjs root-policy --no-slot # skip the host validation slot (deliberate parallel run)
```

`affected` compares the working tree to `<baseRef>` (committed, staged, unstaged and untracked files). Rules live in `scripts/lib/select-suites.mjs`:

- A change to a package's sources selects that package and every workspace package that depends on it. A change under `src/cli/` also selects `root`, whose e2e tests spawn the CLIs. Tests-only changes select that package; docs and Markdown select nothing, **except for the checked-in artifacts a root test validates** (next rule).
- Some Markdown and JSON under `tests/` and `docs/` is not prose — a root test parses it and fails when it disagrees with the code. The files whose test runs in a root subset are listed in `VALIDATED_ARTIFACTS` (`scripts/lib/select-suites.mjs`) against that subset, and select only it: the inventories `tests/shell-spawn-inventory.md` and `tests/wall-clock-assertion-inventory.md` and the register `tests/unit-tier-register.md` select `root-policy`; `docs/analysis/prompt-token-baseline.md` and `.json` select `root-drift` (`prompt-census`). It is an explicit list, not a `tests/*-inventory.md` glob, so a unit test can check each entry against the test that actually reads it; `tests/unit-test-constant-inventory.md` is absent because no test reads it, and `tests/layout-literal-inventory.md` left the list when its `.n-dx*` ratchet became a wall — the policy test no longer parses it for ceilings, so it is prose now too. A unit test also fails when a root-policy test reads a `tests/*.md` file that has no entry. Before this, such a file changed on its own selected no suite at all and the gate went green on a change CI fails (#546 review finding F2).
- Documentation pages that a root test reads select the `root-docs` subset (`ROOT_DOCS_TEST_FILES`, about 2 s: `command-docs-parity`, `docs-skill-refs`, `docs-command-refs`, `cli-ui-gap-drift`, `cli-smoke-parity`, `docs-skill-table-drift`), never full `root`. `VALIDATED_DOC_PAGES` maps them as groups, because a list of pages would go stale the day one is added: `README.md`, `packages/core/README.md` and `docs/guide/commands.md` (`command-docs-parity`); every `docs/guide/*.md` except `skills.md`, which it exempts (`docs-skill-refs`); `docs/index.md` and every page under `docs/guide/` and `docs/packages/`, `skills.md` and nested pages included (`docs-command-refs`); `docs/cli-ui-gap.md` (`cli-ui-gap-drift`); `docs/contributing/cli-smoke-parity.md` (`cli-smoke-parity`); `docs/guide/skills.md` (`docs-skill-table-drift`, whose Purpose cells must equal the manifest descriptions verbatim). Other `docs/` pages (architecture, analysis, archive, the rest of contributing) are prose. The groups are hand-written but checked: `tests/unit/select-suites.test.js` scans every root test for the docs pages and directories, and the root and package READMEs, it reads from the repository root (a `join`/`resolve` of a `const` whose name contains `ROOT` or `Root`, or of a path built from one, up to its first non-literal segment; a path constant imported by name from a relative module, as `DOC_PATH` from `scripts/build-cli-ui-gap.mjs`; or `new URL(…, import.meta.url)`; a path built inside a called helper is not seen) and fails on a read no group maps to a subset running that test, so a test that starts reading a new page must add a group. `docs/guide/troubleshooting.md` and `packages/web/README.md` also select `root-drift`, which runs `assistant-parity-smoke`, the test that reads them. `node scripts/run-all-tests.mjs root-docs` runs the subset alone.
- Any change under `packages/<dir>/src/` or `packages/<dir>/tests/` also selects `root-policy`. `root-policy` is the ~2 s set of static root tests that police package sources and tests: `architecture-policy`, `domain-isolation`, `shell-spawn-inventory-policy`, `wall-clock-inventory-policy`, `layout-literal-policy`, `obfuscated-code-policy`, `integration-coverage-policy`, `windows-hide-policy`, `credential-isolation-setup-policy`, `unit-tier-register-policy` and `temp-dir-removal-policy` (`ROOT_POLICY_TEST_FILES` in `scripts/lib/select-suites.mjs`). Run it alone with `node scripts/run-all-tests.mjs root-policy`.
- A change under `packages/<dir>/src/` *also* selects `root-drift` — the ~14 s set of root tests a package-source change can break on its own, because they assert that two definitions agree rather than that code behaves (`ROOT_DRIFT_TEST_FILES`). Its members and the audit that chose them are in [Root-drift membership](#root-drift-membership) below. It is a separate label from `root-policy` because it costs seven times as much; keeping them apart means the cheap policy gate stays cheap and can still be run on its own with `node scripts/run-all-tests.mjs root-drift`. A `tests/`-only change does not select it: no checked-in artifact is generated from a test file.
- A change to a web hub source that serves extensions — `proxy.ts`, `sidecars.ts`, `extensions.ts` under `packages/web/src/hub/` (`EXTENSION_HUB_FILES`) — also selects `root-extensions`, which runs `tests/e2e/extension-fixture.test.js`, a required test. Dispatch and discovery are core, which selects `root` and so runs it already.
- The subsets are dropped when `root` is selected (root runs their files already, so they never run twice), and `all` and `packages` include none of them.
- `scripts/`, `tests/`, `.github/`, other top-level files, `packages/core/` (non-Markdown) and instruction surfaces (`AGENTS.md`, `CLAUDE.md`, `.claude/`, `.agents/`, `.codex/`, `.mcp.json`, `.rex/workflow.md`, `packages/core/assistant-assets/`) select `root`.
- Run-everything triggers: `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.base.json`, `vitest.config.js`, `scripts/run-all-tests.mjs`, `scripts/run-vitest-bind-aware.mjs`, and any file in `tests/fixtures/no-network/` (the fetch recorder, preloaded into every harness-built CLI through a path the tooling scan cannot read, and the loopback rule the unit-tier guard shares).
- Machine-written state (`.rex/prd_tree/`, `.hench/`, `.sourcevision/`) selects nothing.
- **Stale builds fail the gate.** Several root tests read a package through `dist/` (`catalog-runtime-contract`, `layout-resolver-contract`, …), so against an old build they pass on a source change they should fail. Freshness is judged by content, not mtimes. A package's full build (`build` script) ends with `scripts/write-build-stamp.mjs`, which writes `dist/.build-stamp.json` holding a hash of the `src/` it compiled. When a changed file is under `packages/<dir>/src/` and that stamp is missing or differs from the current source hash, `affected` runs nothing: it exits 1 naming the package and `pnpm --filter <name> build`, and prints `test-gate: stale-dist=<dirs>`. Build the packages you changed and re-run. Consequences: a partial build (web `build:landing`) never writes the stamp, so it cannot mask stale compiled code; a source rewritten with identical content needs no rebuild (the hash is unchanged, even though incremental `tsc` emits nothing). Any new package build that produces `dist/` must end with the stamp step. `--list` runs nothing and skips the check. (The e2e `verify-build.js` still only warns locally outside CI; it shares the same check, `scripts/lib/stale-dist.mjs`.)

**Host validation slot.** The runner takes the same per-user slot hench's gates take (see [Running Several Worktrees at Once](#running-several-worktrees-at-once)), always, whatever `hench.testGate.hostSlot` says: it is repository tooling, not hench config. A selected run waits for the slot before the stale-package rebuild, prints `Waiting for the validation slot held by pid <n> …` while it queues, and gives the slot back after the summary (or on SIGINT/SIGTERM, once the running suite has exited; a signal during the wait just aborts it). The summary ends with a `Validation slot:` line: `queued <n>s`, `ran inside the slot of the process that started this runner`, `not taken (--no-slot)`, `not taken (nothing to run)`, or `skipped (could not take it in <dir>: <error>)`.

- **Nesting.** A runner started by a live slot holder (the holder exports its token as `NDX_VALIDATION_SLOT` and its slot directory as `NDX_VALIDATION_SLOT_DIR`; a hench gate does so when `hench.testGate.hostSlot` is on, and the runner does so to the suites it runs) runs inside that holder's slot and does not wait, so a hench gate that calls `run-all-tests.mjs` cannot deadlock on itself. With `hostSlot` off the gate holds nothing and the runner takes the slot itself. A token naming a dead holder is ignored, and the runner queues normally.
- **Inside the sandbox.** Hench's OS sandbox grants `<ndx home>/validation-slot/` read and write, and nothing else in the ndx home, to the gate's command and to an agent's shell, so the runner works confined. Under bubblewrap the child has its own PID namespace; each slot record names the namespace it was written in and the sandbox sets `NDX_OUTER_PID_NAMESPACES`, so a confined runner still nests on its gate's token and never judges a holder outside its namespace dead (rule 4a in `packages/hench/src/process/validation-slot.ts`). It cannot judge a holder in a sibling sandbox either, so a runner killed with its sandbox (a `run_command` timeout) would leave a record every later confined runner waits on; hench, which runs on the host, clears such a stale record before each confined spawn and each of its own validation commands. Hench also hands every confined command the slot directory it resolved on the host, as `NDX_VALIDATION_SLOT_DIR` without a token, so a confined runner takes the slot there and runs no machine-id lookup (which the sandbox may refuse). A nested runner only reads `holder.json`. When it still may not use the directory (a sandbox that does not grant it), it warns naming the directory and the sandbox, and runs without the slot.
- **Fails open.** A slot it cannot take (the ndx home unwritable or full, a sandbox that does not grant it, a failed host lookup) prints a `WARNING:` naming the slot directory and the error, and the suites run without it, as hench's gate does. A signal during the wait still stops the run.
- **`--list` never waits.** It prints the selection and exits without taking the slot or rebuilding.
- **Nothing to run, no wait.** An `affected` run that selects no suite and has no stale package to rebuild does not take the slot.
- **Opt-out.** `--no-slot` runs without the slot, for a deliberate parallel run (for example two worktrees on a machine with the cores to spare). Apart from the cases above, nothing skips it.
- **Two copies of the protocol.** The runner's `scripts/lib/validation-slot.mjs` is plain JS because the runner cannot import hench; `tests/e2e/validation-slot-parity.test.js` (in `root-drift`) fails if it and `packages/hench/src/process/validation-slot.ts` (with `validation-slot-dir.ts`) disagree on the per-host slot directory, exclusion, lanes (`NDX_VALIDATION_SLOTS`), release, token and directory nesting, stale-holder reclaim, own-pid leftovers or reclaim-lock ownership. Change both together.

The runner prints `test-gate: selected-suites=…` and, on failure, `test-gate: failed-suites=…`. Hench reads these for `hench.testGate.command` / `rerunCommand` (see [`docs/packages/hench.md`](docs/packages/hench.md)). This repo opts in through `.n-dx.json`. CI still runs everything.

### The macOS CI job

Every test runs on Linux and Windows. On macOS, CI runs one job, `Tests (macOS)`, on `macos-15-intel`: the CLI smoke collection, then `node scripts/run-all-tests.mjs macos`, which runs only the files listed in `scripts/lib/macos-tests.mjs`. Hosted Macs are scarce, and the files there are the ones a Mac can break: darwin conditions, the Seatbelt sandbox, process trees and signals, file locks and permissions, the hub, spawned CLIs.

- **Adding a test.** A test under a listed directory (an entry ending in `/`) is included already. Otherwise add its path under its suite's label. `tests/integration/macos-tests.test.js` fails when a test file that checks `process.platform` against darwin, calls `detectSandboxBackend(` or mentions Seatbelt or `sandbox-exec` is neither listed nor exempted there with a reason, and when a listed path no longer exists.
- **`macos` stands alone.** It is never part of `all`, `packages` or `affected`, and cannot be combined with other labels. `--list` prints the files.
- **Before a release**, start the full macOS run by hand: `gh workflow run macos-full.yml --ref <branch>`. It runs every suite group `ci.yml` runs, on `macos-latest`.

### Required CI check

`CI Gate` (job `ci-gate` in `ci.yml`) succeeds only if `build`, every leg of `test` and `face-browser` succeeded. A failed, cancelled or skipped job or leg fails it. A new test group is therefore covered with no ruleset edit. It leaves out `Tests (macOS)` (#1257: one lost Mac runner would block a merge) and `CLI Smoke Parity`, which needs the macOS job. On a run started by a label other than `ci:run`, every job is skipped and no check named `CI Gate` is reported. `tests/e2e/ci-gate.test.js` fails when a job is neither in the gate's `needs` nor excluded with a reason, when a step of a needed job sets `continue-on-error` without being listed there with a reason, and when any workflow uses the name `CI Gate` outside that job.

main's ruleset requires check names by string. Only a maintainer changes it, in this order:

1. Merge the change that adds `CI Gate`. Requiring it before it is on main would block every PR.
2. Watch `CI Gate` succeed on a push to main.
3. In one ruleset edit, add `CI Gate` and remove these ten names:
   - `Build & Validate`
   - `CLI Smoke (Windows)`
   - `Tests (Linux, root+llm-client)`, `Tests (Windows, root+llm-client)`
   - `Tests (Linux, rex+sourcevision)`, `Tests (Windows, rex+sourcevision)`
   - `Tests (Linux, hench)`, `Tests (Windows, hench)`
   - `Tests (Linux, web)`, `Tests (Windows, web)`

   Also remove `Tests (Linux, root+lang)` and `Tests (Windows, root+lang)`, which are present only if they were added before the switch.

   The switch also makes legs block merges that do not today: the five `Linux, Node 26` legs and both `root+lang` legs, because CI Gate needs every leg of `test`, and `Product face in a browser`.

Open PRs need no special care, because the ruleset already makes them take main before merging. After the switch, renaming a job's check name needs no ruleset edit, except for `CI Gate` itself.

### Root-drift membership

**Admission rule.** A root test belongs in `root-drift` when it reads a package source — or two packages' definitions of one thing — and fails on a *mismatch*. A root test that drives a package through its public API and asserts *behaviour* does not: those regressions are the package suite's job, and running them all here would be running `root`.

Measured together: **~14 s** for the twenty-one files in `ROOT_DRIFT_TEST_FILES` (`prompt-census` alone is ~12 s of it; the other twenty fill the remaining workers beside it). `root-policy` is ~2 s for seven.

A checked-in artifact generated from a package source:

| Test | Source it reads |
|---|---|
| `tests/e2e/prompt-census.test.js` | hench/rex prompt sources vs `docs/analysis/prompt-token-baseline.*` |
| `tests/e2e/iso-skill-drift.test.js` | `sourcevision/src/export/` vs the bundled `/iso-map` skill script |
| `tests/e2e/hench-config-gate-contract.test.js` | hench's config schema vs web's `hench-config-fields.ts` |
| `tests/e2e/instruction-alignment.test.js` | `assistant-assets/` vs the generated `AGENTS.md` / `CLAUDE.md` |
| `tests/e2e/prd-slug-conformance.test.js` | `rex/src/store/folder-tree-serializer.ts` vs the committed `.rex/prd_tree` |
| `tests/e2e/assistant-parity-smoke.test.js` | `web/src/server/start.ts`, core help and guidance vs the parity wording |
| `tests/e2e/skill-commit-isolation.test.js` | `hench/src/agent/lifecycle/shared.ts` vs the skills' commit steps |

One definition, duplicated across a tier boundary where neither side may import the other:

| Test | The two sides |
|---|---|
| `tests/e2e/run-options-contract.test.js` | `web/src/shared/run-options.ts` vs hench's run-option table (and rex's `RUN_SETTING_KEYS`) |
| `tests/e2e/catalog-runtime-contract.test.js` | `core/llm-model-catalog.js` vs llm-client's `DEFAULT_CLAUDE_MODEL` / `DEFAULT_CODEX_MODEL` |
| `tests/e2e/run-liveness-parity.test.js` | `hench/src/process/run-liveness.ts` vs `web/src/server/run-liveness.ts` |
| `tests/e2e/validation-slot-parity.test.js` | `hench/src/process/validation-slot.ts` vs `scripts/lib/validation-slot.mjs` |
| `tests/integration/layout-resolver-contract.test.js` | `core/layout.js`, `llm-client/src/layout.ts`, sourcevision's iso bundle, web's `state-paths.ts` |
| `tests/integration/task-class-sync.test.js` | `core/config.js`'s task-class list vs llm-client's `DEFAULT_ROUTES` |
| `tests/integration/task-class-registry.test.js` | every package's `src/` task-class literals vs `DEFAULT_ROUTES` |
| `tests/integration/primer-fingerprint-contract.test.js` | the primer fingerprint in sourcevision, core and hench |
| `tests/integration/effective-agent-config-contract.test.js` | `web/src/server/effective-agent-config.ts` vs hench's own resolution |
| `tests/integration/prd-delta-cli-agreement.test.js` | `web/src/server/prd-delta.ts` vs `rex`'s `tree-diff` |
| `tests/integration/command-effects-manifest-contract.test.js` | `core/command-effects.js` vs the dashboard's command manifest |
| `tests/integration/analyze-help-parity.test.js` | `core/help.js` vs `sourcevision/src/cli/help.ts` (`ANALYZE_MODEL_USE`) |

A gateway's re-export surface against the upstream public API:

| Test | Gateways |
|---|---|
| `tests/integration/cross-package-contracts.test.js` | hench's `rex-gateway` / `llm-gateway`, web's `rex-gateway` / `domain-gateway` |
| `tests/integration/web-server-viewer-boundary.test.js` | web's server gateways and the `register-scheduler` facade, from `dist/` |

**Audited and deliberately left out.** Every other root test that loads a non-`core` package drives it through its public API and asserts behaviour, so a failure is an ordinary regression the package's own suite and CI already cover: `gateway-pipeline`, `hench-rex-gateway-pipeline`, `scheduler-startup`, `llm-client-adapter`, `exec-interrupt-forwarding`, `light-tier-routes`, `llm-routing-config-roundtrip`, `claude-config-validation`, `codex-config-validation`, `google-config-validation`, `skill-commit-behavior`, `pair-programming`, `sv-pr-markdown-folder-tree`, `mcp-transport`, `mcp-transport-hub`, and the `cli-*` suites. Tests that load only `packages/core/*.js` are out for a different reason: a `core` change selects full `root`, which runs them anyway.

`integration-coverage-policy` was moved into **`root-policy`**, not here — it polices package sources (it reads the gateway paths out of `hench/src` and `web/src`, so a gateway rename breaks it) and costs 0.2 s, which is the shape of that label rather than this one.

`tests/unit/select-suites.test.js` pins each pair: it requires the named test to exist, to name the source path, and to be run by some suite the source's own change selects — so a renamed source or a relabelled subset fails rather than silently stops covering.

### Gateway Admission Criterion

Any new gateway module (rex-gateway, domain-gateway, llm-gateway, external.ts)
**must** have a corresponding integration test added to `tests/integration/`
within the same PR that introduces the gateway. This prevents gateways from
existing with zero integration-tier coverage.

Integration tests for gateways should verify:

1. **Re-export existence** -- every symbol re-exported by the gateway is
   callable/constructible (catches API drift from upstream)
2. **Contract correctness** -- at least one end-to-end scenario through the
   gateway (e.g., `resolveStore()` -> `findNextTask()` -> `updateStatus()`)
3. **Type alignment** -- type re-exports match the upstream package's public API

### Co-evolution Rule: Seam Registry and Gateway Table

Two manually-maintained governance tables document cross-zone seams — the
**injection seam registry** and the **gateway table**. These tables have no
automated exhaustiveness check (see the governance list completeness audit in
CLAUDE.md), so correspondence with integration tests can only be maintained
through discipline.

**Where a table lives.** Repo-wide tables stay in the root instruction files,
which are generated — edit `packages/core/assistant-assets/` and regenerate both
CLAUDE.md and AGENTS.md with `ndx init`, never one alone. A **package-level**
seam registry goes in that package's `AGENTS.md`, with its `CLAUDE.md` reduced to
`@AGENTS.md` (the Claude Code import) plus at most a one-line pointer. Codex and
other assistants read nested `AGENTS.md` files but not `CLAUDE.md`, so a registry
written only to `CLAUDE.md` is invisible to most of the agents it governs — and a
registry copied into both drifts. `packages/llm-client/` is the reference pair,
and `tests/e2e/instruction-alignment.test.js` fails any package that keeps the
two files side by side without the import, or that has either file without the
other next to it. That covers nested directories such as `packages/web/src/server/`
as well as the package root.

`.claude/rules/` is read by Claude Code and nothing else, so it is for
path-scoped *pointers* into a package's `AGENTS.md`, never for the table itself.
Each file there is frontmatter plus a short pointer naming the `AGENTS.md` and
the section that holds the real content. The same test enforces that, for every
file in the directory whatever its name: it fails one that carries a table row,
one that names no `packages/<pkg>/AGENTS.md`, one whose title has no matching
`## ` section in the file it names, and one that tells authors to add another
`.claude/rules` registry. It also fails a new `*-injection-seams.md` for any
package beyond core and web. **There is one copy of each registry, in
`AGENTS.md`** — edit it there.

**Rule:** Every new row added to either table requires a corresponding
integration test in the same PR. Never widen the gap between table entries and
tests.

For **injection seam entries** the test must verify:

1. **Runtime callback invocation** — the target module calls each injected
   function with the expected calling convention. TypeScript structural checks
   verify signature compatibility but cannot verify that the callback is actually
   invoked at runtime.
2. **Optional-callback safety** — the target module does not throw when optional
   callbacks are omitted from the options object.

See `packages/web/tests/integration/seam-register-scheduler.test.ts` as the
reference implementation for injection seam tests.

For **gateway entries** follow the Gateway Admission Criterion above.

Violating this rule silently decouples the documented architecture from
integration coverage. When you encounter a table entry without a corresponding
test, add the test before adding further entries — do not widen the gap.

### Test File Placement Convention

A test file whose primary production import target is classified in zone X must
reside under a directory corresponding to X, not a sibling zone's directory.

Examples:
- Tests for `src/shared/node-culler.ts` belong in `tests/unit/shared/`, not `tests/unit/viewer/`
- Tests for `src/server/routes/` belong in `tests/unit/server/`, not `tests/unit/viewer/`; one that opens a real listener (`startRouteTestServer`, `.listen`) belongs in `tests/integration/server/`, which `scripts/run-vitest-bind-aware.mjs` skips where loopback bind is refused
- Tests for `src/viewer/messaging/` belong in `tests/unit/viewer/` (messaging is a viewer sub-zone)
- A desktop test that opens a real listener belongs in `packages/desktop/tests/integration/`; `scripts/run-vitest-bind-aware.mjs desktop` skips each one that calls `.listen(` where loopback bind is refused

### Web-Shared Admission Criteria

A file belongs in `web-shared` (`packages/web/src/shared/`) only if it meets
**all three** of the following criteria:

1. **Zero framework imports** — no Preact, no Express, no jsdom. The file must
   be framework-agnostic and runnable in any JavaScript environment.
2. **Multi-layer consumption** — the file is consumed by at least two distinct
   layers above it (e.g., both `web-server` and `web-viewer`, or both
   `web-viewer` and `viewer-message-pipeline`).
3. **Cohesive abstraction** — the file exposes a single, well-defined
   abstraction (e.g., data-file constants, node-culler utility), not a grab-bag
   of unrelated helpers.

Without these criteria, `web-shared` functions as a residual zone — the place
files go when they don't fit anywhere else — which degrades cohesion and invites
cycle-breaking relocations that don't improve the architecture.

**Decision tree for new shared files:**

- Does it import `preact`, `express`, or other framework? → **Not shared.** Place
  in the appropriate framework-specific zone.
- Is it only used by one layer? → **Not shared.** Place it in the consuming zone.
- Is it a collection of unrelated helpers? → **Split it** into cohesive modules
  first, then evaluate each independently.

### Required Tests

Certain test files are **required** (not skippable) because they are the sole
coverage point for critical startup paths. Removing or skipping these tests
would create silent coverage gaps.

| Test file | Covers | Why required |
|-----------|--------|-------------|
| `tests/e2e/cli-dev.test.js` | `ndx dev` command startup | Single point of failure for dev-mode coverage |
| `tests/integration/scheduler-startup.test.js` | Usage cleanup scheduler boot | Single point of failure for server scheduler wiring |
| `packages/web/tests/e2e-ui/navigation.spec.ts` | Every dashboard view deep-links, and every 0.8.0 redirect alias resolves to its target | Single point of failure for the whole nav surface — a broken view or a dangling old path fails silently otherwise |
| `tests/e2e/extension-fixture.test.js` | The fixture extension (`tests/e2e/fixture-extension/`: one command, one sidecar, one project link) through the real CLI and hub — discovery, approval, dispatch, environment, config, help, the `/x/<name>/` proxy, the hub API and home | The only test that crosses every process boundary of the extensions contract; required on every change to dispatch, the hub proxy or discovery |

These tests must remain in the test suite. If refactoring changes their targets,
update the tests — do not delete them.

Required test files must contain the annotation `REQUIRED TEST` (case-insensitive) in
a comment near the top of the file. This annotation is machine-verified by
`tests/e2e/architecture-policy.test.js` to prevent silent removal of required test
coverage.

## Code Coverage

Every package with a vitest suite, and the root suites, can measure which
source lines their tests execute, and how many times each one ran:

```sh
pnpm test:coverage                          # root and every package suite, with coverage
pnpm --filter @n-dx/rex test:coverage       # one package
node scripts/run-all-tests.mjs root --coverage  # the root suites only
pnpm coverage:lines rex                     # per-file table, most missed lines first
pnpm coverage:lines root                    # the same for packages/core and scripts
pnpm coverage:lines rex store/ --uncovered  # lines under src/store/ that never ran
pnpm coverage:lines rex parser.ts           # each line of parser.ts with its hit count
pnpm coverage:lines web --hot 20            # the 20 most-executed lines in web
```

`pnpm test:coverage` needs the language grammars built first (`pnpm -r --workspace-concurrency=1 run build:grammars`); without them the lang packages skip tests and miss their floors.

`--coverage` runs each selected package as its `test:coverage` script, so every
package with a `test` script needs one: the runner refuses a selection that
includes a package without it before running anything, and
`tests/unit/select-suites.test.js` fails on the real manifests.

Coverage is off in a plain `vitest run`; `--coverage` turns it on. The
settings live in one helper, `tests/vitest-coverage.mjs`
(`coverageConfig()`), which every package `vitest.config.ts` reads at the top
of `test`. A run writes `packages/<pkg>/coverage/` (gitignored):

| File | What it holds |
|------|---------------|
| `index.html` | Browsable report; each line shows its hit count (`12x`), missed lines are red |
| `lcov.info` | `DA:<line>,<hits>` per executable line, for editor gutters and CI services |
| `coverage-final.json` | Raw V8 counts per statement, function and branch (`scripts/coverage-lines.mjs` reads it) |
| `coverage-summary.json` | Per-file and whole-package percentages |

**Floors.** Each package config sets `COVERAGE_FLOORS`: the statement,
branch, function and line percentages its suite reached when they were set,
rounded down, less one point of slack for the tests Windows and Linux skip
differently. A `test:coverage` run below any floor fails. Raise a floor when
coverage rises past it; lower one only with the reason in the commit that does
it. The floors apply only to a whole-package run, so `vitest run <file>` never
trips them.

**Root suites.** `tests/**` drives `packages/core` and `scripts/` mostly
through CLIs it spawns, so the root `vitest.config.js` sets
`coverage.autoAttachSubprocess`: under `--coverage`, every child process a
test starts inherits `NODE_V8_COVERAGE`, and the lines it executed are merged
into the report. The report covers `packages/core/**` and `scripts/**` and is
written to `coverage/` at the repository root. The root does not depend on
`@vitest/coverage-v8`, so the config names `tests/v8-coverage-provider.mjs`,
which re-exports the copy vitest itself links. `CORE_COVERAGE_FLOORS` in the
same config is the floor for `packages/core`, set by the policy above;
`scripts/` is measured but has no floor. Only the `root` label runs with
coverage: the `root-*` subsets run unchanged under `--coverage`, since a
partial run cannot meet the floor. Coverage stays its own command —
`pnpm test`, `run-all-tests.mjs` without `--coverage` and hench's test gate
never enable it, and no vitest config sets `coverage.enabled`.

### Nightly test health

Pull request CI runs no coverage. `.github/workflows/test-health.yml` ("Test
health") checks every floor on `main` each night at 04:23 UTC, and on the Run
workflow button:

- **`changed`** skips coverage on a scheduled run only when another run of the
  workflow on `main` succeeded for the same commit. A failed run, or one
  started by hand on another branch, does not count, so while a floor is
  missed or a leg fails, coverage runs again every night for the same commit;
  that is intended. A run by hand, or a failed lookup, always measures. When
  coverage is skipped and no numbers were saved, the report says coverage was
  not measured, never "Nothing wrong", and opens no issue and sends no comment
  for that alone.
- **`coverage`** runs one Linux, Node 22 leg each for root, rex, hench, web,
  sourcevision and llm-client, and one for every other suite. Each leg runs
  `run-all-tests.mjs <suites> --coverage`, which fails the leg below a floor.
  Then `scripts/coverage-floors.mjs` writes one JSON file per suite with its
  floors (read from its vitest config), its numbers, the metrics below, and
  whether its tests passed. It reads the runner's `.test-logs/results.json`,
  and it runs after a failure too. A suite without a coverage summary from
  this run is *not measured*, never fine.
- **`report`** collects flaky tests every night, also when coverage was
  skipped, and writes the report to the job summary. On `main` it also keeps
  one tracking issue current: the issue the workflow's bot opened, carrying a
  hidden marker (`scripts/lib/test-health-report.mjs`). It rewrites the body
  every night, also when the issue is closed, so a fixed problem that comes
  back is new again. It comments only on what is new since the last report.
  It opens no issue when there is nothing to say, and reopens a closed one
  only for something new.
  - **Comment first, then save.** It posts the comment before it saves the
    body or reopens, so a failed post saves nothing and the next night sends
    it again.
  - **No second comment after a failed save.** Each comment carries a hidden
    marker. The marker names the saved state the comment was planned from
    (its `savedAt`) and the keys of every line it covers, including the lines
    counted in "N more". Before posting, the job reads the bot's comments
    since that `savedAt` and drops the lines they already cover.
  - **A fixed problem that comes back is new.** A key that a comment covered
    under an older state never suppresses it.
  - **An alert that could not be checked stays on record.** A section names
    what it could not check that night: the cache total when its lookup
    failed, and for a suite that was not measured its floors and, when its
    tests did not run, its tests (all coverage when coverage was skipped with
    no earlier numbers). An earlier alert there stays reported, so it is not
    new again when the check next runs. Only a check that ran and found
    nothing clears it. The report names each such alert as reported before
    and not checked this time, and never counts it as a problem that night.
    Keys are compared by whole parts, so `web` never covers `web-x`.
  - **Only keys are hidden.** The markers and the hidden state hold our own
    keys, never a test name. For a flaky test the key is the failed job's id.
  - **A failed update still writes the summary.** When the issue cannot be
    updated, the job summary is still written, and then the job fails.

The flaky-test section (`scripts/lib/flaky-tests.mjs`) recomputes ci.yml's
last 30 days from GitHub's runs, jobs and annotations each night.

- **Counted, in two columns never added together:**
  - **Passed on rerun:** a job failed, then passed on a later attempt of the
    same run.
  - **Failed on main only:** a push to main failed where the tree matched its
    PR head's and the same job had passed on that head, and no rerun passed.
    It was not seen to pass again, so the headline counts it apart.
- **News once per failed job:** it keeps only the ids of the failed jobs
  already reported, by the day each failed, for the 30-day window. A failure
  is news when its job's id is not kept, whenever its rerun finished, so a
  run still finishing at report time is news the next night. A failure that
  later passes on rerun keeps its id and is not news again. A complete
  collection adds to the kept ids, so a run being rerun that night keeps
  its; an incomplete one sends no news and keeps them as they are.
- **How executions are counted:** each failed execution counts once per test
  it names. Failures are read from the attempt that failed, and a job GitHub
  copied into a later attempt counts as its original.
- **Kept apart:** jobs that lost their runner, ran out of time, or failed
  without naming a test are counted apart from the tests.
- **Not counted:**
  - jobs cancelled by a person or a newer run;
  - a pass on another run of the same PR head;
  - `CI Gate` and `CLI Smoke Parity`, which only repeat other jobs' results.
- **Limits:** GitHub keeps at most 10 failure annotations per step, so a
  count can be low. A failed request or the request budget marks the
  section incomplete, never "no flaky tests".

The Actions cache section reads the repository's cache total from GitHub
each night. Over GitHub's 10 GB limit it is a problem, so the first report
over it comments; a failed lookup marks the section incomplete and keeps an
earlier over-limit alert, which only a total read at or under the limit
clears. Caches are
saved only from `main` and restored everywhere, since a cache saved on a pull
request can be read only by that pull request: the pnpm store through
`.github/actions/pnpm-install`, the grammar downloads through
`actions/cache/restore` and a main-only `actions/cache/save`.
`tests/e2e/ci-cache-saves.test.js` fails any workflow or local action that
saves a cache another way. Release, desktop and CodeQL workflows keep their own
rules.

`tests/e2e/test-health-workflow.test.js` fails when a suite `all` selects is
left out of the legs, and when any other workflow runs coverage. To
reproduce a leg locally:

```sh
node scripts/run-all-tests.mjs rex --coverage
node scripts/coverage-floors.mjs rex --out coverage-results --since 0
```

### Overlap between test files

`pnpm coverage:overlap <package|root>` reports how much a suite's test files
duplicate each other, from the covered lines of each test file:

```sh
pnpm coverage:overlap rex --record   # run rex's suite with the recorder, then report
pnpm coverage:overlap rex            # report again from the last recording
pnpm coverage:overlap root --record  # the root suites, for packages/core and scripts
```

It prints covered lines by the number of test files that cover them (1, 2–4,
5–9, 10+), the test files that cover no line another file does not also cover,
and the pairs of test files whose covered lines are at least 90% identical
(each covering at least `--min-lines`, default 30). A file with no unique line
is not automatically redundant — it may assert what the others only execute —
but it is where to look first.

`--record` runs the suite with `--coverage` and the recorder,
`tests/per-test-coverage-provider.mjs`: vitest's v8 provider, extended to
convert each test file's coverage separately and write
`coverage/per-test.json` beside the normal report. It runs every test file
isolated (`NDX_TEST_ISOLATE_ALL=1`), the files of the shared `isolate: false`
projects included: V8's counters reset each time a file's coverage is taken,
so in a shared worker a module's top-level lines would go to whichever file
loaded it first and two recordings of unchanged code would disagree. Isolated,
each file is credited with every line it ran, and two recordings print the
same report, except where a test's own timing picks a branch (rex's
`prd-model-transaction.test.ts` reaches the lock's "gone" retry in about one
run in five). No shared workers, and each file converted on its own, make
recording slower than `test:coverage`, which is why it runs only from this
script; plain test runs and `test:coverage` keep their isolation split. Two
rules keep it working, and
`tests/e2e/per-test-coverage-provider.test.js` holds it to both: it exports
the stock runtime module object with only `getProvider` replaced (a copy loses
the inspector session in shared, non-isolated workers), and it lives inside
the repository root (jsdom workers cannot load a provider from outside it).

## Capping Test Workers

`NDX_TEST_MAX_WORKERS` caps the workers every vitest suite in the repository
starts (root and each package). The root and package `vitest.config` files read
it through one helper, `tests/test-max-workers.mjs` (`testMaxWorkers()`).

- **Unset or empty:** vitest keeps its default (one worker per core), so a solo
  run behaves as it always did.
- **A positive integer:** the cap for that run, e.g. `NDX_TEST_MAX_WORKERS=2`.
- **Anything else** (`0`, negative, `50%`, text): ignored with a one-line
  warning; the run uses vitest's default.

For several worktrees, the host slot ([below](#running-several-worktrees-at-once))
is the better bound. The cap is for runs outside it: an agent's own shell
commands, `run-all-tests.mjs --no-slot`, machines that leave the slot off, and
CI. Export it in the shell profile (`export NDX_TEST_MAX_WORKERS=2`) to cap
those. Hench sets it for the commands it runs from
`hench.testGate.maxWorkers` (see
[Configuration](docs/guide/configuration.md#hench-configuration)). The lower
value wins: an exported cap below the configured one is kept, so repository
config can never raise it. A new vitest
config must read it with `testMaxWorkers()` at the top level of `test`.

## Running Several Worktrees at Once

Turn on the host-wide validation slot so the gates of several worktrees queue
instead of competing:

```sh
ndx config hench.testGate.hostSlot true .
```

This repository sets the slot and no cap. In one [benchmark](#validation-benchmark)
run (2026-11-13, one repeat, one machine), the slot alone had no failed runs and
took 19–48% less batch time than the slot with a worker cap; that is one
measurement, not a rule, so re-run the benchmark on your machine before relying
on it. The trade-off of no cap: a suite an agent starts directly (for example
`pnpm --filter <pkg> exec vitest`) is neither capped nor queued here, while
`scripts/run-all-tests.mjs`, inside hench's sandbox too, does take the slot.
To cap an agent's shell runs, export `NDX_TEST_MAX_WORKERS`
([above](#capping-test-workers)).

With `hench.testGate.hostSlot` on (default off), the test gate (each attempt and
the re-run), the post-task tests and the completion test run each take one slot
per OS user, shared by every hench process on the host. An agent's own shell
commands are not serialized; only the worker cap bounds those.
`scripts/run-all-tests.mjs` takes the same slot unconditionally (see
[Running a subset of suites](#running-a-subset-of-suites)).

- **Is a run waiting?** It prints `Waiting for the validation slot held by pid
  <n> in <project> since <time> (<path to holder.json>)`, repeated about every
  30 s. A holder marked `(exited; its tests still run)` has died but its test
  child is still alive. Only an interrupt (Ctrl-C, SIGTERM) stops a wait; there
  is no maximum wait, and the gate's timeout starts after admission.
- **More than one at a time.** `NDX_VALIDATION_SLOTS` in the environment (a
  whole number from 1 to 64; unset or empty is 1, anything else warns once and
  is 1) lets the slot admit that many runs at once, hench's and
  `run-all-tests.mjs`'s alike. It is per machine: export it in the shell
  profile, beside `NDX_TEST_MAX_WORKERS` (for example 3 runs × 4 workers on
  10 cores). Run 2 and up each hold `lane-<k>/holder.json` under the slot
  directory, and a waiting run prints `Waiting for one of <N> validation
  slots, held by …` listing every holder.
- **How long did it wait?** `hench show <run-id> .` prints
  `Validation slot: queued <n>s, ran <n>s`; the run record stores `queueMs` and
  `executionMs`.
- **Where is it?** `<ndx home>/validation-slot/<host>/`
  (`~/.ndx/validation-slot/<host>/` by default). `<host>` is keyed on the
  machine id, not the hostname, which macOS changes with the network: `m-`
  and the first 16 hex characters of the SHA-256 of the id (Linux
  `/etc/machine-id`, else `/var/lib/dbus/machine-id`; macOS `IOPlatformUUID`;
  Windows `MachineGuid`), or `h-` and a hash of the hostname when the host has
  no id source (the files or command are absent, or the command answers
  without an id). A lookup that times out (10 s) or fails another way never
  falls back to the hostname, since every other process on the host uses the
  `m-` directory: that one validation runs without the slot and warns
  `skipped the validation slot and ran without it: … could not read this
  host's machine id (…)`, and the next validation retries the lookup. Hosts
  sharing one ndx home (a network home) each get their own slot.
  The command hench runs inside the slot gets the slot's token as
  `NDX_VALIDATION_SLOT` and its directory as `NDX_VALIDATION_SLOT_DIR`; a
  slot acquire under them nests in that directory instead of waiting.
  `holder.json` exists exactly while the slot is held and names the
  pid, project and start time. If the directory cannot be used (permissions,
  a read-only or full disk, no hard links), hench runs the command without the
  slot and warns `skipped the validation slot and ran without it`, naming the
  directory and the error.
- **Stale holders.** A record whose process and test child are dead, that does
  not parse, or that predates a reboot is reclaimed automatically by the next
  waiter. So is one naming the waiter's own pid with a token it does not hold,
  unless its test child is still alive.
  Do not delete the directory by hand while a run is active.
- **A wedged slot.** If a holder died without releasing and the OS gave its
  pid to an unrelated process (Windows reuses pids within moments), every run
  on the host waits behind that process. Confirm no ndx test run is active
  (`hench`, `ndx work`, `run-all-tests.mjs`), then delete the `holder.json`
  named in the wait message.

### Validation benchmark

`scripts/bench/validation-bench.mjs` measures what the worker cap and the slot
change on your machine. It replays the affected gate on one commit under up to
eight cases, every pairing of solo or parallel, cap unset or 2, and slot or
none, so only these settings differ:

| Case | Worktrees | `NDX_TEST_MAX_WORKERS` | Slot | Isolates |
|------|-----------|------------------------|------|----------|
| A | 1 | unset | none (`--no-slot`) | the behaviour before wave 1 |
| B | 1 | 2 | none | B vs A: what the cap costs one run |
| C | 3, started together | unset | none | parallel work before wave 1 |
| D | 3, started together | 2 | host slot, held by the bench around each run (the runner nests in it) | D vs C: the cap and the slot together |
| E | 3, started together | unset | host slot | E vs C: the slot alone; E vs D: what the cap adds once the slot serializes |
| F | 3, started together | 2 | none | F vs C: whether the cap alone stops the failures |
| G | 1 | unset | host slot | G vs A: the slot's own overhead, uncapped |
| H | 1 | 2 | host slot | H vs B: the slot's own overhead, capped |

The default is A–D, the baseline's cases, so a re-run stays comparable to it;
select others with `--cases` (any of A–H). The cases with a slot (D, E, G, H)
take it around each run; the others never touch it and pass `--no-slot`, so
C's and F's runs share the machine. `--dry-run` says per case whether the slot
is taken.

```sh
node scripts/bench/validation-bench.mjs --dry-run --out /tmp/bench   # the plan, the fixture files, an estimate; creates nothing
node scripts/bench/validation-bench.mjs --out ~/bench-$(date +%F)     # the default matrix
```

- **Fixtures** (`--fixtures`, default `hench,llm-client,web`; also `core-cli`
  and `docs`) append a comment to one file and commit it in each bench
  worktree. Selection depends only on changed paths, so this produces the
  workload a real edit would. They are listed in `scripts/bench/lib/plan.mjs`.
- **Other flags.** `--cases A,B,C,D` (any of A–H), `--repeat N`, `--concurrency N` (the
  worktrees in C, D, E and F), `--timeout-min N` per run (default 60), and `--keep`,
  which leaves the worktrees in place for inspection.
- **Before the clock.** The bench adds detached worktrees of `HEAD` under
  `~/.cache/ndx-bench/<run id>/`, then installs and builds each one. Each
  fixture rebuilds the packages it touches, so no measured run pays a
  stale-dist rebuild. The worktrees are removed on exit, on Ctrl-C and on error.
- **Ctrl-C** sends SIGTERM to the running suites and SIGKILL 10 s later; a
  second Ctrl-C kills them at once. The batch running at the time is not
  recorded, and `summary.md` opens with `Interrupted by <signal>: partial results`.
- **It refuses to start** while a `hench … run`, `run-all-tests`, `vitest` or
  `ndx work` process is running, or while the 1-minute load average exceeds
  the core count. Run it on a quiet machine from a plain terminal, not from an
  agent session: the default matrix runs for one to two hours.
- **Keep the machine idle for the whole run.** That check runs once, at
  start. The benchmark does not stop if a hench run, `ndx work` or a test
  suite starts later; that run's load lands in the numbers. It prints this
  warning when it starts.
- **Output** (`--out`, which must be outside the repository):
  - `runs.jsonl`: one line per run, with wall-clock, exit code, timeout,
    per-suite pass/fail and duration, the case's `slot` setting, and
    `slotTaken`, whether this run actually held the slot. Queue and execution
    time are recorded only when it did (cases D, E, G and H).
  - `samples.jsonl`: every 2 s, the load, free memory, swap in use, the
    page-out counter, and the summed RSS of every process under the runs. It
    reads `vm_stat` and `sysctl vm.swapusage` on macOS, `/proc` on Linux, and
    `ps` on both.
  - `batches.jsonl` and `meta.json`, which records the commit and machine.
  - `logs/`: each run's output, plus `.test-logs/` copies for failed runs.
  - `summary.md`.
- **Reading `summary.md`.** There is one row per fixture and case; pair the
  rows as the table's last column says. Against C, a parallel case should
  lower peak RSS, peak swap, page-outs and failures and raise minimum free
  memory, while total batch time shows what the queueing costs. Median wall
  time for a slot case includes its queue wait. The median queue and exec
  columns count only runs with `slotTaken`, so A, B, C and F show `–`; G and H
  show a queue near zero, and E and D show the queueing.

## Timeout Guardrails

Timeouts are allowed only as **guardrails against hangs**, not as a way to turn an
existing red suite green.

Use a test-level timeout when all of the following are true:

1. The test exercises a startup, integration, or subprocess path that is expected
   to finish but could hang indefinitely if cleanup or readiness logic regresses.
2. The timeout does **not** change the assertion surface. The same behavior should
   still pass when the system is healthy.
3. The timeout causes the runner to fail fast with a deterministic error instead
   of waiting for the global default timeout.

Do **not** respond to these failures by increasing or adding test timeouts:

- Deterministic assertion failures
- Environment failures that occur before the product path runs (for example,
  socket bind errors such as `listen EPERM`)
- Configuration or architecture-policy failures
- Regressions that require production or configuration changes

If a suite is already failing for one of the reasons above, the fix belongs in
production code, environment setup, or policy/configuration. Timeout edits must
never be used to mask that work.

When choosing the timeout scope for a hang-risk suite, prefer the narrowest
bound that matches the failure mode:

- Use a suite-level Vitest timeout for multi-scenario startup or CLI suites
  where the same subprocess/bootstrap path is repeated across many tests and the
  goal is only to cap the suite's total hang budget.
- Use a per-test timeout when a single test owns the risky wait path and the
  rest of the file is already cheap and deterministic.
- Do not add either wrapper when the suite already has deterministic bounds,
  such as `execFileSync(..., { timeout })`, fake-timer driven progression, or
  helper polling with a fixed deadline. Those suites are already fail-fast and
  should not accumulate redundant timeout layers without a new hang mode.

## Hermetic Harness

`tests/hermetic-harness.mjs` decides the environment a test worker runs in
and the environment of every CLI it spawns. Every suite loads it through the
setupFile `tests/setup-hermetic-env.js` (`tests/e2e/hermetic-harness.test.js`
fails a vitest config that does not). It is the only setupFile that prepares
the environment; sourcevision's own `tests/setup-ndx-home.ts` adds its pack
isolation on top.

**The worker** (`installWorkerEnv`) clears ambient session and git variables,
points `GIT_CONFIG_GLOBAL` at its own fixture gitconfig (inside the worker's
harness temp directory; a path shared on the machine let
another checkout rewrite it mid-run), clears the inherited validation-slot
variables (`NDX_VALIDATION_SLOT`, `NDX_VALIDATION_SLOT_DIR` and the slot count
`NDX_VALIDATION_SLOTS`), gives a temp ndx home and
an empty temp `CODEX_HOME`, gives each worker a throwaway
`CLAUDE_CONFIG_DIR` under its own harness temp directory (the one its spawned
CLIs get), and sets `NDX_SANDBOX=off`. PATH
and the home are left alone, so in-process tests find real tools as before.
Unset, `CLAUDE_CONFIG_DIR` made in-process code read the developer's real
`~/.claude.json` and `~/.claude/` through `homedir()`; a test that needs it
unset or elsewhere sets it in its own `beforeEach` and restores it in
`afterEach` (`packages/hench/tests/unit/store/session-usage.test.ts`). An
in-process call that passes its own env without `CODEX_HOME` still reads
`~/.codex` under the real home; such a test stubs `HOME` and `USERPROFILE` to a
temp directory in its setup (`packages/llm-client/tests/unit/child-env.test.ts`).

**Removing the worker's temp directories.** Each worker makes three under
`tmpdir()`: `ndx-h-*` (the harness root: gitconfig, temp home, Claude config
directory, fetch log), `ndx-test-codex-*` and `ndx-test-home-*`. A worker's
`exit` handler cannot remove them, because vitest stops a fork worker with
SIGTERM and `exit` never fires. Instead the globalSetup
`tests/setup-hermetic-run.js` puts a fresh run id in `NDX_TEST_RUN_ID` before
any worker starts, the workers put it in each directory's name
(`ndx-h-<run id>-…`), and its teardown removes that run's directories and no
others, so two runs on one TMPDIR never delete each other's. Every suite's
config lists it in `test.globalSetup` (`tests/e2e/hermetic-harness.test.js`
fails one that does not); `tests/integration/hermetic-worker-dirs.test.js`
runs real vitest runs, a root-harness file and a package file, to show nothing
is left. A run that is killed before its teardown leaves its directories;
they are safe to delete.

**A spawned CLI** (`hermeticEnv(env, options)`, or `withHarnessEnv(opts)` on
spawn options) also gets:

- **An allow-listed PATH**, computed once per worker by file lookups. POSIX: a
  directory of `node` and `git` symlinks, then `/usr/bin`, `/bin`, `/usr/sbin`,
  `/sbin`; node's own directory is left out because a global
  `npm i -g @n-dx/core` puts `ndx` and `rex` there. Windows: node's directory,
  git's, Git for Windows' `usr\bin` (for `sh`) and the system directories;
  `PATHEXT`, `SystemRoot` and `ComSpec` are kept. Node's directory stays on
  the Windows PATH, so a global `ndx`/`rex` that nvm-windows or fnm installs
  beside node is not hidden; no harnessed spawn resolves them by name today,
  and the hostile profile does not run on Windows. A bin directory the test adds
  to the ambient PATH stays in front; a PATH that leaves ambient entries out is
  the test's own and is kept as is.
- **A temp home and TMPDIR**, realpath'd (macOS `/var` is a symlink): `HOME`,
  `XDG_*_HOME`, and on Windows `USERPROFILE`, `APPDATA`, `LOCALAPPDATA`, `TEMP`
  and `TMP`. The temp dir holds a fresh update-check cache, so `ndx` does not
  ask the registry. A value the test sets that differs from the worker's own
  wins.
- **No inherited credentials or CLI-path overrides.** Each variable in
  `AMBIENT_CREDENTIAL_VARS` (vendor keys and tokens such as
  `ANTHROPIC_API_KEY`, `CLAUDE_CODE_OAUTH_TOKEN`, `OPENAI_API_KEY`,
  `GEMINI_API_KEY`, `GITHUB_TOKEN` and `NPM_TOKEN`, endpoints such as
  `ANTHROPIC_BASE_URL` and `NDX_HUB_URL`, and `CLAUDE_CLI_PATH`,
  `NDX_CLI_PATH` and `N_DX_CLI_PATH`) is dropped when its value is the
  worker's own, by the rule the home variables use. A value the test sets,
  an empty string included, is kept. A test does not delete these
  from its spawn env itself; `tests/unit/hermetic-env-credentials.test.js`
  covers the rule. The list is the names the packages' sources read: add a
  new one there.
- **The worker's throwaway `CLAUDE_CONFIG_DIR`**, always ([Family 5](#family-5--the-suite-leaking-into-the-developers-environment)).
- **No inherited `CODEX_HOME`.** The worker's empty one is dropped, so the
  child reads `.codex` under its own home (the temp one, or one the test set);
  a `CODEX_HOME` the test sets is kept.
- **The worker's `GIT_CONFIG_GLOBAL`**, added when the test's env leaves it
  out, so the child and every git it starts use the fixture gitconfig; a value
  the test sets is kept.
- **The fetch recorder** (`tests/fixtures/no-network/fetch-recorder.mjs`,
  through `NODE_OPTIONS`). A non-loopback `fetch` in the child is refused and
  logged, and so is a socket connect to a non-loopback host (node:http, https,
  net, undici), before DNS, as `connect <host>:<port>`. A loopback fetch
  follows its redirects one hop at a time and refuses a hop off loopback. The
  setupFile fails the test afterwards, naming each one. Loopback passes
  through.
- **npm's update check off** (`NPM_CONFIG_UPDATE_NOTIFIER=false`): npm asks
  the registry about itself on its first run in a fresh home.

The root `run*` helpers in `tests/e2e/e2e-helpers.js` and the package e2e
helpers spawn through it. A test opts in **on its own spawn** only:

| Needs | Option (`hermeticEnv` second argument, or `harness:` on the `run*` helpers) |
|---|---|
| The network | `{ network: true }` |
| A real tool (npm, go, php) | `{ tools: ["npm"] }`, which adds only that tool's directory |
| PATH lookup itself | `{ ambientPath: true }` |

Never widen the allow-list itself to get a test green.

A test under `tests/e2e`, `tests/integration` or `packages/<pkg>/tests/e2e`
that spawns one of our CLIs itself builds the env with `hermeticEnv` or the
options with `withHarnessEnv`. `tests/e2e/hermetic-spawn-policy.test.js` fails
a spawn that does not; its header says what a text scan cannot see. A file
that cannot use the harness goes in its `EXCEPTIONS` with the reason; an
exception that no longer offends fails until removed.

### Hostile profile

`pnpm test:hostile` (`node scripts/hostile-profile.mjs [vitest args]`, macOS
and Linux) runs the root suite as an awkward developer machine would:

- decoy `ndx` and `rex` first on PATH, which log and exit 97;
- a global git ignore file that lists `.env`;
- a GOPATH that does not exist;
- an unusual memory size injected into every node process.

It must pass, and a decoy that ran fails the run even when every test passed.
Pass test files to narrow it: `node scripts/hostile-profile.mjs tests/e2e/cli-init.test.js`.
This is not hench's sandbox. Run it outside the sandbox: a failure that comes
only from refused ports or a refused read under the home is not a profile
finding.

## Flake Resistance

A test that passes alone but fails inside the full suite — or on one developer's
machine but not in CI — is a defect in the test, not noise to be retried. Five
failure families have produced every such flake observed so far; each has a
standing rule. (The headings below run 1, 3, 2, 4, 5: they were written in the
order the families were found, and renumbering them would break inbound links.)

### Reproducing a load-sensitive flake

A flake you cannot reproduce is a flake you cannot fix, and "it only fails on a
busy machine" is not a reproduction.

```sh
node scripts/soak-under-build-load.mjs           # 3 suite runs under concurrent build load
node scripts/soak-under-build-load.mjs --runs=1
node scripts/soak-under-build-load.mjs --runs=3 --workers=6 -- tests/e2e/cli-foo.test.js
```

The script keeps the machine compiling the repo's TypeScript packages for as
long as the suite runs, then reports each run's verdict alongside how many
compilations finished beside it — a cycle count of zero means the load never
ran and the result proves nothing. It emits to a temp directory rather than
`dist/`, so the e2e suite's CLI spawns are never handed a half-written entry
point; see the header comment for why that distinction matters.

Anything after `--` is a vitest filter and runs those files instead of the whole
suite, for the narrower question "does this one file still read load as a
defect". Two things to know before trusting the result. The load is restarted
per run, so a run shorter than one `tsc` compile reports a cycle count of 1 and
has not been loaded at all — add vitest's `--repeats=N` so the run outlasts the
ramp, and check the count. And a filtered soak says nothing about any file it
did not run: when recording a soak result, say which form produced it.

### Family 1 — Foreign responses in HTTP route tests

**Symptom:** a route test receives a status the route group cannot emit (a
`401` from the hench routes, a `200` where the handler only returns `404`).

**Cause:** the response came from a *different* server. Three habits combine to
allow it — `server.close()` was not awaited (it resolves only once sockets
drain, so the ephemeral port can be handed to the next listener while a request
is in flight), the client fetched `localhost` while the server bound the
wildcard address (on dual-stack machines those can be different interfaces),
and a full `pnpm -r test` run has many packages binding ephemeral ports
concurrently.

**Rules:**

- Start servers through `startRouteTestServer` (web) and close them with the
  returned `close()` or `closeRouteTestServer(server)` — **always awaited**.
- Bind and fetch the same literal: `127.0.0.1`, never `localhost`.
- Reset process-wide module state between tests. Vitest shares one worker
  process across test *files*, so module-level singletons leak across files and
  which files share a worker depends on machine load. Route modules that hold
  such state export a reset hook for this (for example
  `resetHenchRouteStateForTests()`).
- Never `vi.spyOn` a timer function under fake timers; count with
  `vi.getTimerCount()`. Vitest restores the spy again when the file ends, which
  leaves the dead fake for the next file in the worker. In web,
  `tests/setup/real-interval-guard.ts` fails a file that starts with a
  `setInterval` left that way.

### Family 3 — Subprocess guardrails too tight for a loaded machine

**Symptom:** an e2e CLI test asserts an exit code and receives `143`
(`128 + SIGTERM`), or a suite reports "test timed out" while the command it
spawned was still doing real work.

**Cause:** the spawn guardrail was sized for an idle machine. A root e2e
command such as `n-dx ci` starts Node and then spawns sourcevision and rex in
turn; while the rest of the monorepo suite saturates every core, that can
exceed a 10s budget. The command is then killed and the assertion compares the
signal exit code against the expected one, which reads as a product failure.

**Rules:**

- Size spawn guardrails for the loaded case, and keep `testTimeout` **above**
  the spawn guardrail so a genuine hang surfaces as a precise spawn timeout
  instead of an opaque test timeout.
- Raising a guardrail is legitimate only when the product path actually runs
  and merely needs wall clock (see Timeout Guardrails). It is never the answer
  to a deterministic assertion failure.
- Assert on exit codes you expect, and treat `143`/`137` as evidence of a
  killed process rather than a product result.
- When the guardrail is a per-test `testTimeout` rather than an elapsed-time
  assertion, scale it with the same `BUDGET_MULTIPLIER` pattern used elsewhere
  in this document (declare
  `const BUDGET_MULTIPLIER = Number(process.env["NDX_TEST_TIME_MULTIPLIER"] ?? 20)`
  and multiply) rather than hand-picking a larger constant, so the ceiling
  grows with the same signal that inflates the spawn. Worked example:
  `packages/sourcevision/tests/e2e/cli-hints.test.ts`'s two-spawn
  "validate after init" case measured 25.8s against a hand-picked 15s cap
  under a concurrent `pnpm build`, while finishing in 2.4s isolated — the fix
  scaled that cap by `BUDGET_MULTIPLIER` instead of raising it to a new fixed
  number.

#### A worker exits with every test passing

**Symptom:** a suite fails with `Worker exited unexpectedly with exit code 1`,
or its log stops mid-output with no vitest summary, while every test in the
run passed. The file it names passes standalone and on a re-run.

**What is known** (vitest 5.0.4, investigated for `7db88b02` after five such
failures in one session on 2026-10-14):

- **It is not a test calling `process.exit`.** Vitest 5 replaces
  `process.exit` inside a worker with an error naming the test file, so a
  direct call fails that file with "process.exit unexpectedly called" rather
  than killing the worker. `tests/unit/setup-exit-trace.test.js` pins this.
  A bare exit code 1 therefore comes from outside the test's own call stack.
- **The five sightings were not one mechanism.** Two were a temp-directory
  removal racing a child that had not exited: `codex-mcp-contract` resolved
  its MCP exchange on the answer and killed the server without waiting for
  it, and `afterAll` removed the server's cwd. That is fixed by awaiting the
  child's exit, not by a longer retry window. One was a Family 3 spawn
  guardrail: `cli-init-git-preflight` killed a full `ndx init` at a fixed 25s;
  that is scaled by `BUDGET_MULTIPLIER` now. The two rex worker exits (one
  reported, one a truncated log) are unexplained, and the affected-gate
  failure on `ed9a4a88` left no run record on the machine that saw it, so it
  can be neither reproduced nor attributed.
- **Reproduction under load:** five consecutive `pnpm validate` passes on
  Windows 11 (2026-10-21, vitest 5.0.4; three stopping at the first failing
  package, two with `--no-bail` so `web` ran too), with the exit tracer on,
  produced no worker exit, no EPERM or EBUSY at teardown, and no traced
  `process.exit` or uncaught error in any worker log. The worker exits did not
  reproduce. Each pass did fail one sourcevision test, and deterministically:
  `imports-go-incremental-carryover` fails on any checkout without the Go
  grammar built, because the regex fallback keeps edges to a pruned package
  directory. CI builds the grammar and never sees it. That is a product
  defect, not a load effect; it is tracked on its own.

**Rules:**

- Do not raise retries or timeouts for a worker exit. There is no assertion to
  retry; a retry turns a crash into a slower green run and throws away the
  only evidence.
- Run the failing selection again with `NDX_TEST_EXIT_TRACE=<dir>` set
  (`tests/setup-exit-trace.js`, loaded by every package's vitest config). Each
  worker appends to `<dir>/worker-<pid>.log`: the test files it started, the
  stack of any `process.exit` call, any uncaught error, and its heap use and
  active-handle count when it exits. The last `file` line in the log of the
  worker that died is the file to investigate, whatever vitest named.
- A test that kills a child must await the child's `exit` before removing
  anything the child holds (its cwd, its open files). Waiting on the event
  takes exactly as long as the machine needs; a retry window is a guess.

### Family 2 — Wall-clock and render-order assumptions

**Symptom:** a timing ratio or `waitFor` that passes on an idle machine and
fails under load (a linear-scaling check measuring 43× against a 30× ceiling; a
history-navigation test timing out at 3000 ms).

**Cause:** the assertion measured elapsed time, or assumed effects had already
flushed when a DOM query first succeeded.

**Rules:**

Every clock-decided assertion in the repo is registered in
[`tests/wall-clock-assertion-inventory.md`](tests/wall-clock-assertion-inventory.md),
with what was decided about it — converted, justified, or open. A file that
bounds a clock reading and is not named there fails
`tests/e2e/wall-clock-inventory-policy.test.js`. Add a row when you add such an
assertion; read the register before adding one, because the site you are about
to write may already be recorded as open.

**A real sleep in front of an assertion is the same defect without the clock.**
`await sleep(50); expect(scheduler).toHaveBeenCalled()` names no duration, so it
reads as an ordering or a count — but the sleep is still the barrier deciding
the verdict, and a machine busy enough to swallow the window fails it with the
code unchanged. The same scan flags this shape (awaited non-zero sleep, then an
`expect` with no `await` in between) and holds it to the same register. Prefer
waiting for the event itself: a promise the production code resolves, or fake
timers advanced by a named interval. A sleep that only widens the window for a
*bug* to appear is sound and is not flagged, because the gate that follows it
decides the verdict — see
`packages/rex/tests/integration/concurrent-write-lost-update.test.ts`.

**A polling wait with a wall-clock deadline is the third shape, and the one that
reaches spawned processes.** `const deadline = Date.now() + 3_000` with a
`while (Date.now() < deadline)` around a read of a pidfile, a port or a log
names no duration and sleeps before no assertion, so neither scan above sees it
— yet the test's progress is what the clock decides, and under load the deadline
expires on a run where nothing is wrong. `tests/e2e/cli-ci-child-cleanup.test.js`
failed exactly this way and had to be found by hand; the scan now flags the
shape and holds it to the same register.

Most such polls are legitimate hang guardrails (Family 3 below), so being
flagged is not an accusation — it is a requirement to write down which kind it
is. Prefer a gate whose outcomes are both events: in that file,
`waitForPidRecords` ends when the child's record arrives, however slow the
machine, or when the parent process exits without it, which is the actual
defect and is now reported with the parent's exit code and stderr. Where a
deadline genuinely bounds a hang, scale it with `NDX_TEST_TIME_MULTIPLIER` and
say in the register what it bounds.

Almost every wall-clock assertion in this repo is standing in for a *complexity*
claim — "this must not go quadratic" — not a latency SLA. Three techniques can
carry that claim. Prefer them in this order; each is strictly more load-immune
than the one below it.

- **1. Count work, not time.** Traversal steps, call counts, rendered node
  counts are exact on every machine and cannot flake. `countDOMNodes`' complexity
  test counts `firstChild`/`nextSibling`/`parentNode` accesses.
  `add-auto-reshape.test.ts` counts calls to `similarity`, the pairwise primitive
  whose call count *is* the complexity — grouping calls it once per colliding
  pair, comparing every sibling against every other calls it O(n²) times. Reach
  for a clock only when the cost being guarded is not countable from inside the
  call — I/O bound work such as the `prd_tree` parse and serialize passes, where
  what regresses is syscall volume.

  Count the primitive, not the data access. A counter on the primitive survives a
  refactor that copies the cohort into a local structure; one that counts field
  reads on the input does not, because the copy makes the reads linear again while
  the algorithm stays quadratic.

  Where the data structure *is* the algorithm, the input is the primitive and the
  distinction collapses. The viewer's tree functions are the worked example:
  `tree-work-count.ts` swaps each fixture `children` array for a counting getter,
  so a traversal's step count is exact — reads per node held to three significant
  figures across an 8× size range, unchanged with every core saturated, while an
  injected O(n²) read 197.8 per node against a clean 1.18. Instrument only the
  nodes that hold the array: defining an enumerable getter on a leaf makes
  `"children" in item` newly true and changes what the code under test sees, which
  is the one thing an instrument must not do. The copy-then-quadratic blind spot
  above still applies and is recorded in that helper's header rather than papered
  over.

  For a rendered component the framework already exposes the counter. Preact's
  `options.diffed` addon hook — the seam `preact/devtools` attaches to — counts
  vnodes diffed, and a `MutationObserver` counts what reached the DOM. Both are
  needed and neither is redundant: a broken `shouldComponentUpdate` re-renders
  every row while emitting almost no DOM change (7 805 diffs, 442 mutations,
  against a clean 1 033 / 1), whereas churning row keys tears down real nodes
  while *lowering* the diff count, because fresh ids reset the expanded set
  (263 diffs, 512 mutations).

- **2. When you must use a clock, assert GROWTH between two sizes** rather than
  elapsed milliseconds against a constant. Measure two fixture sizes back-to-back
  in the same process and bound the ratio: ambient load inflates both readings
  together, so the ratio survives a busy machine while a genuine complexity
  regression still trips it. Worked examples, each with its derivation recorded in
  place: `folder-tree-parser.test.ts` (parse, ~11× size step),
  `write-path-profile.test.ts` (four phases, 39.6× step).

  An earlier version of this section banned ratios outright, after a
  linear-scaling check measured 43× against a 30× ceiling. That flake was a bound
  picked without measurement, not a fault in the technique — which is what the
  next rule exists to prevent.

  **A ratio only cancels load when both readings face the same preemption risk,
  which cheap work cannot guarantee.** Load cancels because it inflates both
  sides — but min-of-N filters the two sides differently when their timed blocks
  differ in length. Measured on the viewer's tree functions: `diffItems` across an
  8× size step read 7.7× (linear) on an idle machine and 46.5× on a loaded one,
  with the code unchanged. A min-of-7-batches block at n=502 takes ~4ms and
  reliably lands inside a clean scheduler slice; the same block at n=4002 takes
  ~30ms and usually does not, so only the numerator carries the load. This does
  not affect the I/O-bound examples above, whose phases are hundreds of
  milliseconds at every size. Before trusting a ratio on sub-millisecond work,
  either equalise the block durations or go to rule 1 — those functions are now
  counted, not timed.

  **A ratio still fails when the thing you time is mostly not the thing you
  guard.** `add-auto-reshape.test.ts` was the worked example here until it was
  converted to rule 1. Its readings were dominated by loading the tree (26 vs 101
  items) rather than by the cohort scan it claimed to guard, so the noise floor
  sat at the bound: it failed at 8.6× against 8× on an *idle* machine, having
  already been hardened three times — absolute budget → ratio, shared store → one
  store per size, single shot → min of 7. Before reaching for a ratio, check that
  the measured work is dominated by the operation whose complexity is in
  question; if it is not, no bound will separate signal from noise, and rule 1 is
  the only way out.

- **3. Derive a ratio bound from measurement in BOTH directions, and record the
  numbers.** Clean runs set the floor: take the worst ratio across at least three
  runs and leave roughly 2× above it. Then **inject the regression you claim to
  catch and confirm the gate fails.** Skipping that second half is how a bound
  ends up decorative — `write-path-profile`'s first bound of 6× linear was picked
  from clean baselines alone and let an artificial O(n²) term through at 200.9×;
  only injecting the fault exposed it, and 4× linear fails that same fault at
  188.2×. Take the **minimum** of several timed passes per reading, per phase
  rather than per pass, so one load spike cannot inflate a single side.

- **Absolute budgets are the weakest tool — hang guardrails only — and are scaled
  through `BUDGET_MULTIPLIER`.** Every package that asserts on elapsed time
  declares
  `const BUDGET_MULTIPLIER = Number(process.env["NDX_TEST_TIME_MULTIPLIER"] ?? 20)`
  and multiplies its budget by it: a 50 ms budget for 2.5 M operations cannot hold
  while the rest of the suite saturates every core, whereas a quadratic rewrite is
  orders of magnitude slower and still fails at 20×. Name such a test for the
  property it guards ("within the scaled linear budget"), never for a millisecond
  figure the assertion no longer uses. If the claim is really about complexity,
  prefer rule 2 and delete the budget rather than scaling it.

- **Never scale a bound whose job is to sit below another number.** Multiplying
  is only safe for a budget that stands alone. Where a bound exists to
  *discriminate* between two outcomes, scaling it lifts it past the thing it was
  distinguishing and the assertion silently starts passing in the failure case.
  `shell.test.ts` asserted `elapsed < 2000 * BUDGET_MULTIPLIER` (40 s) on a
  command whose own lifetime was 3 s: "returned on timeout" and "waited for the
  command" both satisfied it, so the assertion tested nothing. Express such
  bounds as a fraction of the number they must stay under
  (`TIMEOUT_COMMAND_LIFETIME_MS / 4`), so they cannot drift apart.
- **Never click a control whose enabled state depends on a pending effect.**
  Wait for the control to be present *and* enabled, re-querying it each attempt
  — clicking a disabled or replaced element is a silent no-op that then waits
  out the full timeout.
- **Flush effects if you can; retry the action only if you cannot.** Both handle
  the same hazard — a `wheel` dispatched before its listener attaches is lost, and
  a pan applied just before a view-reset effect fires is wiped — but they are not
  equal.
  - *Preferred:* wrap the render and the gesture in `act()` from
    `preact/test-utils`, which flushes Preact's deferred effects synchronously.
    The race is then **closed rather than tolerated**, which buys back an exact
    assertion: `graph-view.test.ts` asserts the transform is exactly
    `translate(0 -40)`.
  - *Fallback:* when no flush point exists, dispatch *inside* the `waitFor` body
    so each poll re-sends the gesture. Only for intents that tolerate repetition:
    a toggle already in its target state, or a cumulative action whose assertion
    accepts any converged value ("a positive multiple of 40").

  Note the cost of the fallback, and why it is the fallback: "a positive multiple
  of 40" no longer distinguishes one correct pan from three, so it cannot catch a
  gesture applied twice. Retrying widens what counts as success; flushing does
  not.
- **Prefer fixing the product when the race is reachable by a user.** The
  focus-history seeding in `graph.ts` was rewritten because a click landing
  before its seeding effect left Back permanently disabled — a real
  slow-first-paint bug that the loaded test machine merely exposed first.

### Family 4 — Ambient environment leaking into the suite

**Symptom:** a suite that is green in CI and red on a developer's machine, with
failures that look like real contract regressions:

```
expected 'See also: [36mndx plan[39m…' to be 'See also: ndx plan, ndx work'
expected false to be true                       # after a 5s wait, no mention of a shell
expected 'claude-opus-5' to be 'claude-sonnet-4-6'
```

**Cause:** production code is *right* to consult the environment, and the test
inherited whatever the developer's shell happened to export. Three instances so
far, each found the hard way:

| Variable | Read by | What it did to the suite |
|---|---|---|
| `FORCE_COLOR` | `supportsColor()` in `cli.js` / `help.js` | 24 failures across 8 files when set to `3`; ANSI codes in output compared against plain strings |
| `PATH` (whether `sh` resolves) | tests spawning `sh -c`, and hench's `execShell` on every platform | 21 failures across 5 files from PowerShell, **and 5 vacuous passes** — assertions like "nothing was written after the timeout" hold trivially when nothing ever ran |
| `CLAUDE_CODE_SESSION_ID` | `hench record`, to read the session's own token usage | Claude Code exports it to `pnpm test` too, so the suite read a live, growing transcript and asserted against numbers that change between runs |

CI set none of them, so CI stayed green in all three cases and only humans — or
an agent running the suite inside Claude Code — ever saw the failure.

**Rules:**

- **Pin the variable in a setupFile, not in each test.** `setupFiles` run inside
  every worker before it loads any test module, which is early enough to beat
  memoised reads. `tests/setup-color-env.js` and `tests/setup-hermetic-env.js` do
  this, and every package's `vitest.config.ts` registers both. `globalSetup` is
  the wrong hook — it runs in another process and does not affect the workers.
- **Test files share a worker unless they mock.** Each package's `vitest.config.ts`
  splits its files into two `test.projects` through `tests/vitest-isolation.mjs`:
  `<pkg>:shared` runs with `isolate: false`, so files reuse the worker, its
  module graph and (for jsdom files) the environment; `<pkg>:isolated` holds
  every file whose source calls `vi.mock`, `vi.doMock`, `vi.resetModules`,
  `vi.stubGlobal`, `vi.stubEnv`, `vi.hoisted` or `process.chdir`, found by
  scanning the files when vitest starts, so the split cannot go stale. A
  shared-project file that leaks state (a module singleton it never resets)
  fails a later file; fix the leak rather than adding a mock to move the file.
  To check whether a failure is a leak, run with `NDX_TEST_ISOLATE_ALL=1`, which
  puts every file back in its own worker: a failure that disappears is a leak
  in the shared project, one that stays is the test's own.
- **`rex init` gives fixtures a v1 tree.** A new project gets an empty v2 PRD,
  but most fixtures init and then `rex add epic`, so the harness
  (`tests/hermetic-harness.mjs`) sets `NDX_INIT_LAYOUT=v1`. A test of what users get deletes it from its spawn
  env (`packages/rex/tests/e2e/cli-init.test.ts`). Playwright loads no vitest
  setup, so its fixture passes it explicitly.
- **Fixture repos get their git config from one file, not from `git config`.**
  The harness writes a gitconfig (identity `Test
  <test@test.com>`, `core.autocrlf=false`, `core.eol=lf`, `commit.gpgsign=false`,
  `core.hooksPath` at an empty directory, `core.excludesFile` and
  `core.attributesFile` at empty files) and points `GIT_CONFIG_GLOBAL` at it,
  so every `git` the worker or its spawned CLIs run sees the same settings. A
  fixture is `git init` and nothing more; do not add per-repo `git config`
  calls for those keys. A test that needs a different identity sets it at local
  level, which wins over the global file as it always has. The per-repo form
  cost two to five extra spawns per fixture, which on the Windows CI runner was
  minutes across the monorepo.
- **Guard, do not remove, a genuine environment dependency.** `sh -c` in the
  process-tree tests is load-bearing: libuv puts every non-detached child it
  spawns on Windows into a global job object, so spawning `node` directly reaps
  the tree for free and the test proves nothing. Those tests skip with the missing
  shell **named** rather than failing opaquely — see
  `tests/shell-spawn-inventory.md` for every such site and its guard.
- **Assume the vacuous pass is there too.** An ambient dependency that breaks
  assertions usually also satisfies some of them for the wrong reason. When
  auditing one, check which assertions would still pass with the dependency
  *absent*: of the 26 shell-dependent cases found, 5 were passing green on
  machines where the behaviour was never exercised.
- **State the precondition the test needs.** A case that depends on landing
  inside a 16 ms window, or on a hash being carried, asserts that precondition
  explicitly — otherwise it reports success from a state it never reached.

### Which architecture gates run where

`tests/e2e/architecture-policy.test.js` holds two kinds of gate, and they do
not have the same reach:

| Gate | Input | Runs in CI? |
|---|---|---|
| Spawn-only enforcement, intra-package layering, gateway rules, export-count boundaries, dynamic-import declarations, analyzer/test pairing | committed source under `packages/` | ✅ always |
| Zone import cycles, non-web family coupling, web zone load order, zone cohesion threshold, `CYCLE_EXCEPTIONS` and `COHESION_EXCEPTIONS` staleness, zone pins naming current zones, zone folders matching zones.json | `.sourcevision/zones.json`, `.sourcevision/zones/` (committed baseline) | ✅ always, against the committed baseline |

The cycle, coupling and cohesion logic is in `tests/helpers/zone-gates.js`, so
`tests/unit/zone-gates.test.js` can plant a violation and see each gate fail.
The cohesion gate judges the top-level zones in zones.json and fails on one
with no `summary.json`; a pin to a zone zones.json lacks fails, since the gates
would remap that file to a zone they never judge.

The zone gates read analysis output, and that output is committed:
`.sourcevision/.gitignore` tracks `zones.json`, `zones/`, `manifest.json` and
the other files sourcevision reads back, and leaves the rest (`callgraph.json`,
`history/`, `.cache/`) local. No CI step runs `ndx analyze`; CI judges the
zones as last committed. `manifest.json` records the commit (`gitSha`) and time
(`analyzedAt`) of that scan. A checkout without the files — a deleted baseline,
a partial copy — makes the gates call `ctx.skip()`, never `return`: a bare
`return` is a vitest **pass**, which is how a `hench-agent` zone at cohesion
0.25 once went unnoticed.

**Why CI does not generate the analysis itself.** Zone IDs and metrics are
Louvain outputs: they shift between runs as the import graph moves, and zones
merge and split. Generating them in CI would let any PR turn a gate red over a
partition it did not cause. Against a committed baseline the zones CI judges
change only when someone commits a refresh, so a zone-gate failure appears on
the refresh PR, where the person who moved the zones can fix it.

**Refreshing the baseline.** Run a full scan, `ndx analyze --deep .`, not
`--fast`: `--fast` replaces the model-written zone descriptions. Refresh when
the baseline no longer reflects the code — after a structural change (new or
moved packages or directories), when changing zone pins or types under
`sourcevision.zones` in `.n-dx.json`, or when `manifest.json`'s `gitSha` is far
behind `main`. CI's Build & Validate job warns (never fails) once the baseline
is more than 30 days or 1,000 commits old: `node scripts/check-analysis-age.mjs`
runs the same check locally, judging by date alone when the checkout is too
shallow to count commits. Commit the tracked `.sourcevision/` files in their own PR, then
run `node_modules/.bin/vitest run tests/e2e/architecture-policy.test.js`. The
refresh PR must fix any gate it turns red — the code, the zone pins, or a
justified `COHESION_EXCEPTIONS` entry — before it merges; a refresh never
lands with a red gate for a later PR to inherit.

The committed-source gates take the opposite treatment. A missing input there
is not a legitimate absence — it means a declaration has gone stale (a boundary
named over a moved file, a renamed directory) — so those gates assert the path
exists and fail loudly. `tests/unit/architecture-gate-reporting.test.js` keeps
both halves honest: it fails if any gate goes back to returning silently.

### Windows console windows — every production spawn passes `windowsHide`

`tests/e2e/windows-hide-policy.test.js` (in `root-policy`) scans every
`spawn` / `spawnSync` / `execFile` / `execFileSync` under `packages/*` except
tests and developer scripts, and fails on one whose options do not mention
`windowsHide`. On Windows a parent without a console — the hub, the background
dashboard, a detached `sv narrate`, or anything they spawned hidden — hands
every unhidden console child its own visible window, for as long as that
child lives. The flag has to travel with every hop, so the gate is a scan, not
a list. Pass `windowsHide: true` for piped or ignored stdio,
`windowsHide: !process.stdout.isTTY` for a child that must inherit the
operator's terminal, or mark a deliberate exemption with
`// windows-console: inherit <reason>`. The scanner is also runnable on its
own: `node scripts/lib/windows-hide-scan.mjs`.

### Temp-directory removal — tests that start processes retry

On Windows a directory cannot be removed while any handle to it is open, and
a child's handles outlive its reported exit by a moment, so a bare
`rmSync(dir, { recursive: true })` after a spawn fails with EBUSY although
every assertion passed. `tests/temp-dir.mjs` is the one implementation:
`removeTempDir` / `removeTempDirSync` retry 10 times, 100 ms apart
(`RM_RETRY`). Then they warn naming the path on Windows when the error is a lock
(EBUSY, EPERM, ENOTEMPTY), and throw for any other error or on POSIX. Use them
for teardown; spread `RM_RETRY` into the call instead when the removal sets up
what the test checks and must fail if the directory stays. The package helpers
`removeTempDir` (web), `removeTmpDir` (root e2e) and `cleanupProjectDir`
(hench) delegate to it.

A test that times out keeps running while vitest moves on to `afterEach`, so a
teardown can also race the test's own commands. Route them through a tracker
that teardown awaits first (`packages/web/tests/helpers/command-tracker.ts`).

`tests/e2e/temp-dir-removal-policy.test.js` (in `root-policy`) fails on a
recursive removal with neither, in a test file that starts a process, and names
the file and line. A file starts one when it imports `child_process`, imports a
known process wrapper (`exec`, `spawnCli` and the rest, listed with their
modules as `PROCESS_WRAPPERS` in `tests/temp-dir-removal-scan.mjs`), or imports
a test helper that does. A test checks that each listed module still exports
each name. An exception names the call and its reason in the test.

### Family 5 — the suite leaking into the developer's environment

The inverse of Family 4, and harder to notice: the tests pass, so nothing
points at them. Only the developer's tooling breaks.

**Symptom:** after running the suite, `claude mcp list` in your own repo shows
`rex` and `sourcevision` as `✘ Failed to connect — CONNECTION_CLOSED`, pointed
at a `/var/folders/.../T/ndx-init-e2e-*` directory that no longer exists. Every
MCP tool call fails for the rest of the session.

**Cause:** `ndx init` registers MCP servers by shelling out to the real
`claude` binary — `claude mcp remove` across all scopes, then `claude mcp add`.
The init E2E tests stub `claude` by putting a fake first on `PATH`, which is
*almost* enough. `discoverClaudeCli` treats a PATH binary that fails
`--version` as absent and falls through to well-known install locations, so a
test whose fake deliberately exits non-zero — the auth-failure cases do — walks
straight past the stub to the real CLI. It then wrote into the developer's
`~/.claude.json`, and because local scope is keyed per-directory it landed
under whichever directory the suite was launched from.

**Rules:**

- **Sandbox the config directory, do not rely on stubbing the binary.**
  `CLAUDE_CONFIG_DIR` points claude at a throwaway config; the harness
  ([Hermetic harness](#hermetic-harness)) sets it in every test worker, and
  `hermeticEnv()` applies the same directory to every CLI spawn and
  overrides a test-supplied `env`, because no E2E test has a reason to write
  the real config. A file that defines its own runners must route them through
  `withHarnessEnv()` too.
- **A stub that fails is not a stub.** Discovery escalates on failure. When a
  test needs a vendor CLI to fail, make it fail at the operation under test and
  still answer `--version`, or pin discovery with `CLAUDE_CLI_PATH`.
- **Assert the absence of the side effect.** `tests/e2e/mcp-registration-scope.test.js`
  checks that init registers against the project being initialised rather than
  the caller's working directory — the product bug that made the leak land
  where it did.

**Recovery, if an earlier run already clobbered your config:** the bad entries
are per-project in `~/.claude.json`. Re-register from the affected project —

```sh
cd /path/to/your/project
claude mcp remove rex; claude mcp remove sourcevision
ndx init .            # re-registers both against this project
claude mcp list       # both should report ✔ Connected
```

No manual JSON editing is needed, and nothing else in the config is touched.

### Family 6 — a FileHandle left for the garbage collector

**Symptom:** on Node 26 a suite exits 1 with every test passing, on
"A FileHandle object was closed during garbage collection"
(`ERR_INVALID_STATE`), blamed on an unrelated test. Node 22 only warns
("Closing file descriptor N on garbage collection").

**Cause:** a test opened a file and never closed it; the collector closed it
later, during whichever test was running. In hench this is a run that was
started (`initRunRecord` opens the events file and run log) and never ended.

**Rule:** hench's setup file `packages/hench/tests/setup-run-file-guard.ts`
fails the test file that leaves a `.events.jsonl` or `.run-logs/*.log` handle
open, naming the path. End every run a test starts — `finalizeRun`, or
`startRun`/`endStartedRun` from `packages/hench/tests/helpers/run-lifecycle.ts`.

### The one place production code knows it is under test

`isRollingMode()` in `packages/hench/src/types/output.ts` returns `false` when
`process.env.VITEST` is set. It is the only production read of a test-runner
variable in the monorepo, and it should stay the only one.

**Why it is not the usual mistake.** The rolling window renders with
`process.stdout.write`. Vitest's `silent: "passed-only"` buffers `console.*`
and nothing else, so raw stdout writes land in the terminal on a green run,
attributed to the suite rather than to the fixture that produced them.

**Why the test seam cannot do it.** `_overrideTTY()` exists for exactly this
and is the right tool *inside* the process running vitest. It cannot reach the
case that matters: root e2e tests spawn the hench CLI as a child process, which
inherits `VITEST` from the environment but never runs vitest's setup files. An
override set in the parent is invisible to the child; the variable is not.

**The rule.** `_overrideTTY()` still wins over the check, so a test of the
window itself opts in and asserts on what it captures. Do not add a second
`VITEST` branch: if some other output needs to be quiet under test, make it go
through `console.*` so the runner can attribute it, or give it an explicit
override seam and set it from the package's setup file.

### Integration Test Growth Policy

The integration test count should grow proportionally with cross-package
boundaries. Target: at least one integration test file per architectural
boundary (hench<>rex, web<>rex, web<>sourcevision, viewer<>shared, server<>viewer).

Minimum ratio: integration test files >= 15% of e2e test file count.
This is enforced by `tests/e2e/integration-coverage-policy.test.js`.
