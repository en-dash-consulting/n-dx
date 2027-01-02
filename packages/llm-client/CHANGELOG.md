# @n-dx/llm-client

## 1.0.5

### Patch Changes

- [#1315](https://github.com/en-dash-consulting/n-dx/pull/1315) [`986d303`](https://github.com/en-dash-consulting/n-dx/commit/986d303cf029a56715ec02c368ca201d0c287630) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Dependency updates with no intended behavior change.
  
  `@anthropic-ai/sdk` ^1.24.0 → ^1.25.0 (llm-client, hench) and `vite` ^8.4.5 → ^8.4.6 (graview-face).

- [#1306](https://github.com/en-dash-consulting/n-dx/pull/1306) [`457c887`](https://github.com/en-dash-consulting/n-dx/commit/457c887ef49bd9c1950a3862e972e77fe5f7ec31) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Output tokens and cost shown for new Claude turns in the dashboard Sidecar are higher than before, because each turn's full output is now counted.
  
  The Claude CLI puts only a placeholder output count on each message and the real one on its closing `result` line. The Sidecar ignored that line whenever a message had reported usage. The line now adds what the messages left out, which is mostly output tokens. A turn stopped before its `result` line still reports the usage of its messages.
  
  Input and cache token counts are unchanged, and so are Codex sessions. The context ceiling is still measured from the last call of a turn. Turns already recorded keep their old, lower numbers, so totals that span the upgrade mix both.

- [#1314](https://github.com/en-dash-consulting/n-dx/pull/1314) [`ab27c3a`](https://github.com/en-dash-consulting/n-dx/commit/ab27c3aa6d2c23ab16949b104e051bdec0bf9cf3) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx` commands and the dashboard server no longer stop at startup when they inherit an `NDX_PARENT_PID` naming a finished process while the program that started them is still running.
  
  This happened only to a process started with a Node IPC channel, such as through `fork()`. An open channel now proves the real starter may be alive, so the stale pid is ignored and only the channel closing stops the process. A process with such a channel whose starter died while it was still loading still stops itself and its children if the starter's pid no longer answers. If the pid still answers, it stops only when the starter also marked the channel as its own in `NDX_PARENT_CHANNEL`.

- [#1314](https://github.com/en-dash-consulting/n-dx/pull/1314) [`cd1b12e`](https://github.com/en-dash-consulting/n-dx/commit/cd1b12ed2b1437a31493aa3e2e6df188931c8db0) Thanks [@ryrykeith](https://github.com/ryrykeith)! - On Windows, `ndx` now warns that the process tree may still be running when `taskkill` fails to stop a command.
  
  A `taskkill /T /F` that exits non-zero while the command is still running means the tree walk failed, and the fallback targets only the direct child. `@n-dx/llm-client`'s `terminateProcessTree` now reports that kill as incomplete, naming taskkill and its exit code, and `ndx`'s own shutdown prints the same warning. A non-zero exit after the command had already exited is taskkill's usual "process not found" race and still counts as a complete kill.

- [#1314](https://github.com/en-dash-consulting/n-dx/pull/1314) [`c6fb2ec`](https://github.com/en-dash-consulting/n-dx/commit/c6fb2ec3585a239426f5d3132d97f85240f95a5d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - On macOS and Linux, a dashboard server or its `sv analyze` run now shuts down cleanly when its starter is killed, instead of crashing the next time it prints.
  
  The starter held the reading ends of the process's stdout and stderr, so after it died a write failed with `EPIPE` and the process exited with code 1. A process that watches its starter now ignores `EPIPE` on its own two streams. The server finishes its graceful shutdown. A running analysis stops its child processes, records that it was stopped and exits with code 143. On Windows the server and the analysis are force-stopped along with their child processes, so neither shutdown runs there.
  
  The agent process (`hench`) under `ndx work` is not covered. `ndx` itself watches the dashboard and ignores `EPIPE`, but `hench` writes to the same broken pipes through inherited output and can still crash before it records the run as cancelled.
  
  Any other output error still surfaces as before, and a process that watches nothing is unchanged.

- [#1314](https://github.com/en-dash-consulting/n-dx/pull/1314) [`d714813`](https://github.com/en-dash-consulting/n-dx/commit/d714813b6218d8991d608d23237cff96ec0597ad) Thanks [@ryrykeith](https://github.com/ryrykeith)! - An `ndx work` or `sv analyze` run started by the dashboard now stops if the dashboard dies while the run is still loading, instead of sometimes running forever.
  
  A dead starter's process id can still answer: on macOS and Linux until its own parent collects it, and on Windows once another process reuses the id. The child took that as a sign the id was inherited from elsewhere and stopped watching. n-dx's own Node launchers, which give the child an IPC channel, now also mark it as theirs by setting `NDX_PARENT_CHANNEL` to the same pid as `NDX_PARENT_PID`. A marked child, a dashboard server included, treats that channel's close as the starter's death whatever the id says. Without the mark, a child whose starter died during loading keeps running if the id still answers. Servers started by hand, by `ndx start` or by the hub are unaffected.

## 1.0.4

### Patch Changes

- [#1301](https://github.com/en-dash-consulting/n-dx/pull/1301) [`4488c78`](https://github.com/en-dash-consulting/n-dx/commit/4488c78b551e09ee9212eba7913b635c22bc2f80) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Costs of new Claude usage in `ndx usage`, `ndx analyze` and the dashboard are higher, because 1-hour cache writes are now charged at 2x the input price.
  
  They were priced at the 5-minute rate, 1.25x the input price. Usage recorded before this change does not say how long a cache write was kept, so it keeps the 5-minute price. Token counts and token budgets are unchanged. A dollar budget (`budget.cost` in the rex config) may be reached sooner.
  
  The cost of a PRD item, as `get_token_usage` reports it, now includes the cache tokens of runs saved by `ndx work`. Those were counted as tokens but cost nothing, so item costs rise for older runs too. The dashboard's cost for an analysis in progress now includes cache tokens as well.

- [#1301](https://github.com/en-dash-consulting/n-dx/pull/1301) [`b998cf8`](https://github.com/en-dash-consulting/n-dx/commit/b998cf8641484714f024d655632d32aba1f21c04) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `hench.maxCostUsdPerRun` and `hench.maxCostUsdPerDay` now charge Claude's 1-hour cache writes at 2x the input price, so new Claude runs reach a spend cap sooner.
  
  Action needed: if a run now stops at its cap too early, raise it, for example with `ndx config hench.maxCostUsdPerRun <usd> .`.
  
  Anthropic bills a cache write kept for 5 minutes at 1.25x the input price and one kept for 1 hour at 2x. The Claude CLI uses the 1-hour cache for its main conversation, and n-dx priced every write at the 5-minute rate. Run records and `hench record` now store the 1-hour share as `cacheCreation1hInput`, a part of `cacheCreationInput` that changes the price only. Token totals, `hench.tokenBudget` and printed token counts stay the same.
  
  Older records do not have the share and keep the 5-minute price. Codex, OpenAI and Google costs are unchanged.

- [#1301](https://github.com/en-dash-consulting/n-dx/pull/1301) [`1c908ff`](https://github.com/en-dash-consulting/n-dx/commit/1c908ffd920fa6842142f3bdb6cbcc5188ebcb70) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Token counts and costs shown for new Claude CLI runs of `ndx work` are lower than before, often about half, because each session's tokens are now counted once.
  
  Action needed: if you tuned `hench.tokenBudget` or a spend cap such as `hench.maxCostUsdPerDay` on the old numbers, lower it. The same value now allows more work.
  
  The Claude CLI reports usage on each message and again as a total on its closing `result` line. Runs added the two together, so input and cache tokens counted twice. The `result` line now adds only what the messages left out, which is mostly output tokens: a message's own output count is a placeholder. Subagent tokens still count, and a session that ends without a `result` line still reports the usage of its messages.
  
  Run records saved before this change keep their old, higher numbers, so totals that span the upgrade mix both. Codex runs are unchanged.

- [#1276](https://github.com/en-dash-consulting/n-dx/pull/1276) [`a75295b`](https://github.com/en-dash-consulting/n-dx/commit/a75295ba493cb0da6c0e1469a43889931390f02a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Claude now defaults to `claude-sonnet-5-6` for standard work and `claude-opus-5-6` for the heavy tier, the reviewer and the `opus` alias, at unchanged prices.
  
  Action needed: `claude-opus-5-6` requires 30-day data retention. A zero-data-retention organization pins the previous model with `ndx config llm.tiers.claude.heavy claude-opus-5-5 .` and `ndx config llm.reviewModel claude-opus-5-5 .`.
  
  Models you configured yourself are unchanged, and `claude-opus-5-5` and `claude-sonnet-5-5` stay selectable and priced. `ndx init` lists both 5.6 models, with Sonnet 5.6 recommended. Unrecorded models are now priced as Sonnet 5.6, at the same rates as before.
  
  With no `llm.effort` rule, Claude API requests send `high` effort to `claude-opus-5-6` and `claude-opus-5-5` and none to other models, so the standard tier now runs Sonnet 5.6 at its API default of `medium`. Set an `llm.effort` rule to choose another level.

- [#1305](https://github.com/en-dash-consulting/n-dx/pull/1305) [`d39d897`](https://github.com/en-dash-consulting/n-dx/commit/d39d89775fcdc549d96507fbacd1cd62fcd5de3e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work` now uses GPT-6.3 Astra by default for heavy Codex tasks and heavy reviews.
  
  Action needed: If your account lacks GPT-6.3 Astra, run `ndx config llm.tiers.codex.heavy gpt-6.2-astra .` to keep the previous heavy default.
  
  Standard work and routine reviews still use GPT-6.2 Sol. Light work still uses GPT-6 Luna. Existing model pins stay in effect.

- [#1261](https://github.com/en-dash-consulting/n-dx/pull/1261) [`2cf2d13`](https://github.com/en-dash-consulting/n-dx/commit/2cf2d13fcf35003e5c6dd5e419f222ff02fdeda4) Thanks [@dependabot](https://github.com/apps/dependabot)! - Internal: development-only dependency updates with no behavior change.
  
  `typescript` ^7.0.2 → ^7.1.2 (every package listed here), `playwright` / `@playwright/test` ^1.65.2 → ^1.66.1 (graview-face, web), and `@types/react` ^19.3.3 → ^19.3.4 (graview-face).

- [#1268](https://github.com/en-dash-consulting/n-dx/pull/1268) [`fd2d9dd`](https://github.com/en-dash-consulting/n-dx/commit/fd2d9ddd3790a09a20cc0619126685151c0a7c64) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Internal: a session turn whose fork reports its parent's id, and a command stopped for passing `maxBuffer`, now return only after their process-tree kill has finished.
  
  Before, both started the kill and returned when the CLI closed, so the kill could keep reading the process table after the caller moved on. The results are unchanged, except that a `maxBuffer` stop now carries `treeKill` like a timeout or abort stop. A timeout or abort that lands during that kill waits on it instead of starting a second one, and the call still reports the first reason it was stopped for, so a `maxBuffer` stop followed by an abort says its output was cut short.
  
  If stopping a command fails (`kill` errors with `EPERM`, for example), the call still waits for the kill to end and reports the command as launched. Before, it returned at once and said the command had never started, and a second kill error was thrown as an uncaught exception.

- [#1280](https://github.com/en-dash-consulting/n-dx/pull/1280) [`16121a9`](https://github.com/en-dash-consulting/n-dx/commit/16121a9a868e2e54e6f6060aae07891135c0612c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Internal: the exited-command timeout test now waits for its worker to start, so a slow build machine no longer fails it.
  
  An attempt whose worker had not recorded its pid and first tick inside the 1 s timeout gets one more, with a 3 s timeout, in a fresh directory. A worker that never starts still fails the test.

- [#1301](https://github.com/en-dash-consulting/n-dx/pull/1301) [`a1af654`](https://github.com/en-dash-consulting/n-dx/commit/a1af654ee903615fe0cafe9227c880b7802fcee1) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A run reviewed by another model now shows that model's price for the review in PRD item costs and dashboard costs.
  
  Those costs priced the whole run at the run's own model, so they could differ from the spend caps for the same run. Each turn is now priced at the model that used it, and any usage no turn covers is priced at the run's model. `ndx usage` and the dashboard's utilization page now use that rule for uncovered usage too; before, `ndx usage` priced it at a default rate and the utilization page left it out of the cost.
  
  Costs of runs already recorded change with this. Token counts do not.

- [#1265](https://github.com/en-dash-consulting/n-dx/pull/1265) [`0204551`](https://github.com/en-dash-consulting/n-dx/commit/0204551e947343fbf8ef048449acbc8d259ea5cc) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: tests that start processes retry their temp-directory removal, so a Windows `EBUSY` at teardown no longer fails a passing test.
  
  One helper, `tests/temp-dir.mjs`, retries 10 times 100 ms apart, then warns on Windows for a lock error (`EBUSY`, `EPERM`, `ENOTEMPTY`) and throws for anything else; the package helpers delegate to it. The branch-health integration tests wait for the git commands they started before removing anything. `tests/e2e/temp-dir-removal-policy.test.js` fails a test file that starts a process, directly or through one of the repository's process wrappers, and removes a directory recursively without retrying.

## 1.0.3

### Patch Changes

- [#1267](https://github.com/en-dash-consulting/n-dx/pull/1267) [`55dd59d`](https://github.com/en-dash-consulting/n-dx/commit/55dd59d81f50148dbad65b09101cafdeffd9a83e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: the Codex fork test for a reused parent id keeps its fake CLI running until the session kills it, so the kill cannot spill into the next test file.

- [#1256](https://github.com/en-dash-consulting/n-dx/pull/1256) [`ec02f6d`](https://github.com/en-dash-consulting/n-dx/commit/ec02f6dd9656a21e66ded3d48f2522e25c8b725c) Thanks [@dependabot](https://github.com/apps/dependabot)! - Dependency updates with no intended behavior change.
  
  `@anthropic-ai/sdk` ^1.20.0 → ^1.24.0 (llm-client, hench), `@modelcontextprotocol/sdk` ^1.32.2 → ^1.32.3 (rex, sourcevision, web), `web-tree-sitter` 0.27.2 → 0.27.3 (lang-runtime), and `react-router-dom` ^7.18.7 → ^7.18.8 and `vite` ^8.4.1 → ^8.4.5 (graview-face).

## 1.0.2

### Patch Changes

- [#1205](https://github.com/en-dash-consulting/n-dx/pull/1205) [`f8a66d9`](https://github.com/en-dash-consulting/n-dx/commit/f8a66d9af743e39b2c65c30ad5c09704a4a07593) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Claude API calls to Anthropic now send the API key as `Authorization: Bearer`; a custom `claude.api_endpoint` or `ANTHROPIC_BASE_URL` gateway still receives `x-api-key` and no `Authorization`.
  
  The Anthropic SDK moves to 1.x, which authenticates with a Bearer header by default. Anthropic accepts both forms, but a gateway may read only `x-api-key`, so the Claude API clients n-dx builds through the SDK (the API provider and API key validation in `@n-dx/llm-client`, and hench's API loop and failover) keep the old header whenever `claude.api_endpoint` is configured or `ANTHROPIC_BASE_URL` is set. A configured `claude.api_endpoint` takes precedence over the variable. Nothing needs changing in an existing setup.

- [#1258](https://github.com/en-dash-consulting/n-dx/pull/1258) [`f5391f2`](https://github.com/en-dash-consulting/n-dx/commit/f5391f22f29be1aa80e6793be5bb9b8e6060eca6) Thanks [@ryrykeith](https://github.com/ryrykeith)! - After you fix the permissions on a refused credential store (`chmod 600 ~/.ndx/credentials.json`), n-dx reads your keys again straight away, on Linux too.
  
  Before, a running process could keep refusing the store until restart. It cached the refusal by the file's timestamps and size, and Linux often leaves those unchanged when two permission changes happen close together. The cache now keys on the file's permissions as well.

- [#1217](https://github.com/en-dash-consulting/n-dx/pull/1217) [`3686383`](https://github.com/en-dash-consulting/n-dx/commit/368638327b006f10cf861e989ef72faa195eac58) Thanks [@ryrykeith](https://github.com/ryrykeith)! - With `NDX_POSIX_FREEZE_KILL=1`, a timed-out command's child processes that started a process group of their own are now stopped too, including any such child starts while the kill waits for the others to stop. Before, freezing and killing the command's group reported full success while such a child kept running. The process table is read again until one read finds nothing new and shows every process stopped. A kill that could not read the table, read it without process state, or ran out of time before that read is reported as unconfirmed, so callers warn.

- [#1206](https://github.com/en-dash-consulting/n-dx/pull/1206) [`99c684b`](https://github.com/en-dash-consulting/n-dx/commit/99c684bfbf42843446e95f593b5afbfac1772692) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Internal: adds the update hold file helpers shared by the hub, the project server and hench (`UPDATE_HOLD_ENV`, `UPDATE_HOLD_FILENAME`, `writeUpdateHold`, `removeUpdateHold`, `readUpdateHold`, `heldForUpdateOutcome`, `parseHeldForUpdateOutcome`, `HELD_FOR_UPDATE_MARKER`).

- [#1258](https://github.com/en-dash-consulting/n-dx/pull/1258) [`cd0a6a8`](https://github.com/en-dash-consulting/n-dx/commit/cd0a6a8b0a909436308cd7ca664ebf0e03af84df) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: every package e2e test that starts an n-dx CLI now builds the child's environment with the hermetic test harness.
  
  The last files on the spawn policy's exemption list are converted and the list is gone, and llm-client's credential store test now starts the credentials CLI and its writer processes through the harness too. The policy test fails any package e2e file that starts one of our CLIs, by a path it recognizes, without `hermeticEnv` or `withHarnessEnv`; it now also recognizes a `"cli/<name>.js"` path joined onto a dist directory held in a variable.

- [#1257](https://github.com/en-dash-consulting/n-dx/pull/1257) [`1f60f98`](https://github.com/en-dash-consulting/n-dx/commit/1f60f9883ff5dad0d44d4664faad0fcd4046ba9a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Internal: the process-timeout tests no longer fail on a slow host when their helper program had not started before the timeout fired.
  
  An attempt whose helper never started is inconclusive and runs once more with a wider window; a helper that started and survived the kill still fails at once. The vendor-session identity test is split in three so each stays well inside its time limit.

- [#1229](https://github.com/en-dash-consulting/n-dx/pull/1229) [`e1a3bcb`](https://github.com/en-dash-consulting/n-dx/commit/e1a3bcbd2b44fb713b2f92390587e54a580d4813) Thanks [@ryrykeith](https://github.com/ryrykeith)! - On Linux, a sandboxed agent command can no longer read files outside the sandbox through a symlink it planted at a protected path such as `.ndx/rex`, `.git/hooks` or `.hench/config.json`.
  
  bubblewrap follows a bind's source on the host, so a protected path a command had replaced with a link to the home directory was mounted, on its next run, with the home directory's contents, credentials included. A protected path the command linked elsewhere is now bound only when its real location is one the sandbox already grants (the project, the scratch directory or a read-only toolchain root) and neither lies inside nor holds a credential or a masked project path such as `.n-dx.local.json`, `.ndx` or `.hench`; otherwise it is left unbound and the link resolves only through what the sandbox shows. A link to the project root, or to a toolchain folder such as `~/.cargo` that holds a credential, is therefore no longer bound. Protected paths that are not links are bound as before. macOS Seatbelt checks the resolved path and was not affected.

- [#1227](https://github.com/en-dash-consulting/n-dx/pull/1227) [`c1c977a`](https://github.com/en-dash-consulting/n-dx/commit/c1c977abd8469c93f910d7a46bf19401128e65c5) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Sandboxed agent commands (`ndx work`'s test gate, validation commands, typecheck and commit hooks) can now start and reach their own localhost servers, under the new default `sandbox.network: "loopback"`.
  
  Action needed: to keep denying loopback on macOS, set `sandbox.network` to `none` with `ndx config sandbox.network none .` (or `NDX_SANDBOX_NETWORK=none`; local or user config only).
  
  `loopback` allows binding, accepting and connecting on localhost and Unix sockets. Other hosts, DNS and the Docker and ssh-agent sockets stay denied. Before this, the default `none` also blocked localhost, so every test suite that starts a local server failed inside the sandbox.
  
  On macOS Seatbelt limits Unix sockets to the project and scratch directories. On Linux `loopback` is a private per-run network namespace (IP and abstract Unix sockets), so nothing on the host's loopback is reachable, and `none` is the same namespace there; pathname Unix sockets are limited only by what the sandbox's mounts make writable: the project, scratch and the host validation slot. On macOS Seatbelt can name an exact port but not a range or the run's own ephemeral listeners, so `loopback` reaches every listener on the machine's loopback, including other worktrees' dev servers and the hub. That is the accepted trade-off; set `none` to deny loopback on macOS.
  
  A repository still cannot set the value: a tracked `.n-dx.json` or a committed `.n-dx.local.json` is ignored. `ndx config sandbox.network` accepts `loopback`, and the run's posture line reads `tool network loopback` by default. The vendor CLI's network is unchanged.

- [#1229](https://github.com/en-dash-consulting/n-dx/pull/1229) [`09a2cd9`](https://github.com/en-dash-consulting/n-dx/commit/09a2cd9a3a152698add4eb1ce65353340def55c8) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test commands inside the tool sandbox now run a pyenv Python: `python3` no longer exits 126 when it is a pyenv shim.
  
  The sandbox now grants the `PYENV_ROOT` directory read-only, beside the other toolchain roots it already reads from the environment (`NVM_DIR`, `GOPATH`, `CARGO_HOME`, `RUSTUP_HOME` and the rest). The shims pyenv puts on `PATH` are bash scripts under that directory, and the sandbox refused to read them. Nothing new is granted when `PYENV_ROOT` is unset, and the home-directory credential denies still apply.

- [#1229](https://github.com/en-dash-consulting/n-dx/pull/1229) [`442dd78`](https://github.com/en-dash-consulting/n-dx/commit/442dd788d6f385d01abafd185a5ccb5d6212c024) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Commands an agent runs inside the OS sandbox can no longer read or change `.n-dx.local.json` on the legacy layout, matching `.ndx/config.local.json`, which was already hidden.
  
  Action needed: if a test suite reads `.n-dx.local.json` from the project root, point it at a fixture instead; turning confinement off (`NDX_SANDBOX=off`, local or user config only) also lifts the restriction.
  
  The file holds your machine-local settings, the sandbox setting among them, so a confined command must not be able to change it for later runs. On macOS the command cannot create the file either. On Linux the mask covers the file only when it exists, so a command can create a missing one; hench's config check removes it after the run and fails the run before the test gate.

- [#1229](https://github.com/en-dash-consulting/n-dx/pull/1229) [`442dd78`](https://github.com/en-dash-consulting/n-dx/commit/442dd788d6f385d01abafd185a5ccb5d6212c024) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Sandboxed agent commands can now read the project's PRD and `.hench/config.json`, so tests that check the checkout's own PRD or guard pass in the test gate.
  
  Both stay read-only: a confined command still cannot write the PRD (`.rex/`, or `.ndx/rex/` on the `.ndx` layout) or hench's config. Hench's run records, MCP state, locks and the rest of `.hench/` and `.ndx/` stay hidden. The vendor CLI and git hooks keep their existing rules.

- [#1197](https://github.com/en-dash-consulting/n-dx/pull/1197) [`7b933fe`](https://github.com/en-dash-consulting/n-dx/commit/7b933fe3c469f9eae1fe0cbf6dd4a753f040baba) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx init` in a terminal now works with the standalone executable on a machine without Node.js, and agent runs can use the `npm` of a Node.js found on `PATH`.
  
  The animated `ndx init` ran its file work with `node` from `PATH` and `node -e` scripts. It now runs them with n-dx's own Node.js and a script file (`packages/core/init-subprocess.js`), so the standalone executable, which has no `node` beside it and does not run `-e`, gets through `init` instead of stopping with `spawn node ENOENT`.
  
  The agent sandbox allowed reads of the Node.js install that runs n-dx. Under the standalone executable that is the executable itself, so a Node.js from nvm, Homebrew or volta was outside the sandbox and `npm test` failed to read its own files. The sandbox now also allows the install of the first `node` on `PATH`, resolved through symlinks.
  
  The standalone build also works on Node.js 26, where a single executable's `import()` loads only built-in modules: the launcher now loads n-dx through the default module loader. `scripts/build-exe.mjs` runs the executable it built for this machine before saying done, and refuses an empty `--target=`.

- [#1217](https://github.com/en-dash-consulting/n-dx/pull/1217) [`bd9f90c`](https://github.com/en-dash-consulting/n-dx/commit/bd9f90c6099e58c758721daf2872870a6c3d9b7b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A timed-out or aborted command whose shell had already exited, leaving a background process holding its output, is now stopped, or reported when it cannot be. Before, the kill reported success and the background process kept running. When that process is still in the shell's process group it is now signalled, and the kill is reported as unconfirmed, because anything it started in a process group of its own can no longer be found. When it left the group (started `detached`), it cannot be found at all: nothing is signalled, and the kill is reported as unconfirmed with a warning that says so. `terminateProcessTree` takes a new `spawnedAsGroupLeader` option, and its result carries `leaderExited` or `outputHeldOutsideGroup`.

- [#1217](https://github.com/en-dash-consulting/n-dx/pull/1217) [`46011a2`](https://github.com/en-dash-consulting/n-dx/commit/46011a260ad91c033e22792aeb226a8cd0349607) Thanks [@ryrykeith](https://github.com/ryrykeith)! - When `ps` is refused, as inside a macOS sandbox, stopping a command now still finds and stops child processes that started a process group of their own.
  
  On Linux the process table is read from `/proc` first, with no subprocess, then `ps`. On macOS `ps` is tried first, then `/usr/sbin/lsof`, then `pgrep -P`. Under hench's own Seatbelt profile setuid `ps` cannot run and `pgrep` is refused too, because it needs the `com.apple.sysmond` service the profile does not grant. `lsof` works there. Windows is unchanged. A lookup that fails, prints nothing, or lists neither n-dx's own process nor the one being stopped counts as unread, never as "no children". `lsof` and `pgrep` report no process state, so a kill that used them is never reported as fully confirmed.

- [#1217](https://github.com/en-dash-consulting/n-dx/pull/1217) [`f29e08e`](https://github.com/en-dash-consulting/n-dx/commit/f29e08e855da027f36372bc00f6b70e4984e0918) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Internal: `terminateProcessTree` and `terminateOwnTree` now resolve a `TreeKillResult` saying whether the process table was read.
  
  A refused, failed, timed-out or empty `ps` used to read as "no children". The result now reports the table as unread and names the failed lookup. The kill still signals the process group and the direct child. `TreeKillResult` and `FailedProcessLookup` are exported from `@n-dx/llm-client`.

- [#1217](https://github.com/en-dash-consulting/n-dx/pull/1217) [`cc6f63f`](https://github.com/en-dash-consulting/n-dx/commit/cc6f63f42e4b716fb6adf86ff4dec3e2d3d2aaf4) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work` now warns when stopping a test gate or the agent could not read the process table, naming the refused command (for example `ps`), since child processes may still be running.
  
  The test gate's timeout message keeps its wording and adds the warning on a new line. An interrupt, timeout, turn-cap, plan-mode or livelock stop of the vendor CLI prints it through hench's output. A table read with process state prints nothing. `exec` results carry the tree kill's result as an optional `treeKill` field after a timeout or abort kill, and `describeIncompleteTreeKill` is exported from `@n-dx/llm-client`.

- [#1217](https://github.com/en-dash-consulting/n-dx/pull/1217) [`570aa35`](https://github.com/en-dash-consulting/n-dx/commit/570aa35355b0e501f92129f67e08573e8d446c1f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - On Windows, a timed-out or aborted command that had already exited while processes it started kept its output open is now reported as possibly leaving them running, instead of as a full stop.
  
  The tree kill's result carries `exitedWithOutputOpen` and is not `complete`, so callers warn. Nothing is found or stopped yet: Windows has no process group to probe, and `taskkill /T` cannot reach the descendants of a pid that has exited.

- [#1217](https://github.com/en-dash-consulting/n-dx/pull/1217) [`49c5845`](https://github.com/en-dash-consulting/n-dx/commit/49c58452575d704ea86631cd03be218025383b95) Thanks [@ryrykeith](https://github.com/ryrykeith)! - On Windows, stopping a command no longer reports success when `taskkill` could not run (missing, refused, or never reporting back). Only the command itself was stopped in that case, so processes it started may still be running; the kill is now reported as incomplete and the warning names the `taskkill` command and why it failed. A `taskkill` that ran but exited non-zero still counts as success. `TreeKillResult` carries a new `treeWalkFailed` flag.

- [#1217](https://github.com/en-dash-consulting/n-dx/pull/1217) [`760f47e`](https://github.com/en-dash-consulting/n-dx/commit/760f47e53926ed85d5c196f49a87dd9fd35fc47f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - On Windows, stopping a command now reports an incomplete kill when `taskkill` could not start, instead of counting it as success.
  
  Node reports a missing or refused `taskkill` (ENOENT, EACCES, …) as an `error` event followed by `close`. That `close` used to overwrite the failure, so only the command itself was stopped while the kill claimed the whole tree. The first of the two events now decides, and the warning names the `taskkill` command and the error code.

- [#1216](https://github.com/en-dash-consulting/n-dx/pull/1216) [`ec0a723`](https://github.com/en-dash-consulting/n-dx/commit/ec0a7230cb50aa28db643e7226e892c38585f2c7) Thanks [@endash-shal](https://github.com/endash-shal)! - A fresh `ndx init` no longer reports its own generated `.codex/config.toml` as NOT TRUSTED.
  
  The trust review flagged that file whenever it existed. It is now judged by content, like `.mcp.json`: a file that declares only n-dx's own `rex` and `sourcevision` MCP servers, as `ndx init` writes it, is no finding, and any other setting, server or argument in it is reviewed as before. The file still counts toward the trust digest, so an edit to it after `ndx trust accept` asks for review again.

- [#1206](https://github.com/en-dash-consulting/n-dx/pull/1206) [`06960f9`](https://github.com/en-dash-consulting/n-dx/commit/06960f902349775b76f2279f94b0b5b703abd201) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A dashboard run is shown paused for an update only when it actually stopped for one, never because the agent's output contained the outcome text.
  
  A run that stops between tasks for the hub's update hold now records that in a file of its own, which only dashboard and epic-by-epic runs are given, instead of a line on stdout. Agent text and tool output go to stdout, so a line there could make a finished single run come back as a `--loop` after the update. A single run is never paused, and a run of a fixed count resumes with no more tasks than it asked for.

- [#1110](https://github.com/en-dash-consulting/n-dx/pull/1110) [`0111262`](https://github.com/en-dash-consulting/n-dx/commit/01112620f74f0b06bc05eee06beaa0655aec9ea9) Thanks [@ryrykeith](https://github.com/ryrykeith)! - On macOS, `ndx work` runs the Claude CLI inside its sandbox without failing with "Not logged in": the CLI can read its keychain login again.
  
  Every keychain lookup opens the Security framework's per-user MDS cache, `$(getconf DARWIN_USER_CACHE_DIR)mds`, read-write. The vendor-cli sandbox left it read-only, so the lookup failed with "A Module Directory Service error has occurred". That one folder is now writable to the Claude CLI only; the tool sandbox, the rest of `/private/var/folders` and `~/Library/Keychains` (still read-only) are unchanged. When `getconf` fails or the folder is missing, the sandbox is built as before.
  
  `@n-dx/llm-client`'s Seatbelt profile builder opens the folder itself for the vendor CLI.

## 1.0.1

No changes in this release.

## 1.0.0

### Major Changes

- [#1160](https://github.com/en-dash-consulting/n-dx/pull/1160) [`a7cb90d`](https://github.com/en-dash-consulting/n-dx/commit/a7cb90d31c11220f57687dfa24f9a344064f7617) Thanks [@endash-shal](https://github.com/endash-shal)! - n-dx 1.0.0 is the first stable release: the public surface declared in 0.9.0 is now frozen, and a breaking change to it needs a new major version.
  
  The frozen surfaces are the PRD schema, the MCP tools of both servers, the PRD bundle format, the `.ndx/` directory layout and the commit attribution trailers. Extensions, the Graview projection and the rex TypeScript helpers stay outside the freeze.
  
  This release removes no command and changes no stored format. The entries below it in this changelog are the changes since 0.10.5; the [1.0.0 release notes](https://github.com/en-dash-consulting/n-dx/blob/main/docs/releases/1.0.0.md) give them in short, plain language, starting with the few that may need action.

### Patch Changes

- [#1101](https://github.com/en-dash-consulting/n-dx/pull/1101) [`6ab6798`](https://github.com/en-dash-consulting/n-dx/commit/6ab6798bb4d4e494ae64b4a55eb625b38353c04e) Thanks [@endash-shal](https://github.com/endash-shal)! - A project prompt file, `.ndx/agent-prompt.md`, adds your own instructions to the system prompt of every `ndx work` run, its reviewer and the dashboard Sidecar.
  
  Edit it in Settings › Workflow or Work › Tune, or point `agent.promptFile` in `.n-dx.json` at another file inside the project; `.n-dx.local.json` wins. The legacy layout reads `.n-dx-agent-prompt.md`, and `ndx migrate-layout` moves it. A missing or empty file changes nothing. A path that leaves the project is ignored with a warning, and text past 32 KB is cut with a warning. A Sidecar session reads the file when it opens. The dashboard reads and writes it through `GET` and `PUT /api/agent-prompt`.
  
  API-provider runs now also apply `cli.name` and `hench.projectSkills`, which they used to skip.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`ceacb1c`](https://github.com/en-dash-consulting/n-dx/commit/ceacb1cddf5a97a7545cf9b272334267a413b5be) Thanks [@endash-shal](https://github.com/endash-shal)! - On Windows, `ndx work`, the dashboard's CLI check and `ndx ci` no longer run a `claude`, `codex` or `pnpm` committed in the project in place of the one on PATH.
  
  Windows looks in the working directory before PATH when it runs a bare command name. Vendor CLI spawns and the dashboard's `--version` probe now resolve the name from absolute PATH entries outside the project first; when none matches, the CLI is reported as not found rather than run from the project. This is now the default for every CLI n-dx launches through its Windows spawn helper, so Sidecar sessions, the `ndx pair` reviewer, `ndx init`'s and `ndx config`'s vendor checks, the Codex version, resume and fork checks, the Codex model list, the Codex scratch-environment check and the dashboard's run commands are covered too. Only reads of n-dx's own `rex`, which may be the project's dev dependency, still accept a PATH entry inside the project. The `cmd.exe` that launches a vendor CLI is run from the Windows system directory, not looked up in the project, and runs with `NoDefaultCurrentDirectoryInExePath` set, so the `node` an npm-installed `claude` or `codex` starts also comes from PATH. `ndx ci` runs `pnpm docs:build` with `NoDefaultCurrentDirectoryInExePath` set so cmd.exe skips the checkout.
  
  On Windows the dashboard's CLI check now also finds a `claude` or `codex` installed through npm, which exists only as `claude.cmd` or `codex.cmd`, and reports its version where it used to say the CLI was not found. It tries the `.com`, `.exe`, `.bat` and `.cmd` extensions in `PATHEXT` order and runs the result through the same `cmd.exe` as `ndx work`; a shim committed in the project is still never used.

- [#1101](https://github.com/en-dash-consulting/n-dx/pull/1101) [`7fe98c9`](https://github.com/en-dash-consulting/n-dx/commit/7fe98c98da8d3ccd39f1401f964b2d9b43f6cb8c) Thanks [@endash-shal](https://github.com/endash-shal)! - Internal: the codebase has no import cycles left, so the Analyze page's Circular deps card reads 0 after the next `ndx analyze`.
  
  Each cycle is broken by moving a shared type or helper to its own module, or by inverting a dependency, so no behaviour changes:
  
  - **web viewer.** `usePRDActions` takes a `renderDetail` function instead of rendering `TaskDetail` itself, since hooks import no component. The Inbox's read (`useInbox` and its helpers) moved to `views/inbox-read.ts`, and `Pending` / `StaleNotice` to `views/product-notices.ts`. The placement types moved to `components/prd-tree/placement-types.ts` and the sidecar shapes to `hooks/sidecar-types.ts`. `GuessStrength` and `PixelIconName` moved to `product-model.ts` and `types.ts`. The shell components reach their status indicators directly, and `api.ts` no longer re-exports them.
  - **web hub and server.** `routes.ts` and `proxy.ts` name a `HubHost` interface, which `Hub` implements, instead of the class. The project view types moved to `hub/project-view.ts`, and the sidecar's `CarryOutResult` to `carry-out-result.ts`.
  - **rex.** `PRD_FILENAME` moved to `store/paths.ts`. `ensure-legacy-prd-migrated.ts` imports the serializer directly rather than through the store barrel.
  - **llm-client.** The Jev question and answer types moved to `jev-types.ts`, and `TokenCacheProvenance` to `runtime-contract.ts`.
  
  Every moved name is still re-exported from its old module.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`16e897a`](https://github.com/en-dash-consulting/n-dx/commit/16e897aab167e3d303a73344aeeb77c95e365516) Thanks [@endash-shal](https://github.com/endash-shal)! - While `ndx work` runs, `ndx config` and `ndx init` now wait and write when the run ends, and a dashboard settings save, or `hench config apiKeyEnv|claudePath`, is refused with a message to save again after the run.
  
  Both used to write straight away, where the run reverted the save and failed. `ndx work` now keeps a hold on n-dx's own config (`.n-dx.json`, `.n-dx.local.json`, `.mcp.json`) for as long as a task runs. `ndx config` waits for the hold to go, says so on stderr and saves after it (Ctrl-C cancels). A dashboard save answers HTTP 409 naming the run (its pid, start time and hold file); the settings page shows that error and keeps the edit unsaved, and nothing is written or kept to apply later. A hold whose process has exited, or that its run has not touched for two minutes, is ignored and removed, so a hard-killed run whose pid was reused blocks saves for two minutes at most; the messages name the hold file to remove by hand. A run that exits without unwinding (a second Ctrl-C) removes its hold on the way out.
  
  The hold only decides whether to wait or refuse. Removing or faking it cannot get a write accepted: a save that lands during the run is still reverted.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`436d997`](https://github.com/en-dash-consulting/n-dx/commit/436d9977dbc9f7ab436132750593166fad02f20e) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx work` refuses to start when n-dx's own config changed after the last run ended and no n-dx command wrote it, naming each path and never its content.
  
  Action needed: after reviewing a hand edit to `.n-dx.json`, `.n-dx.local.json`, `.mcp.json`, `.claude/settings*.json` or `.codex/config.toml` made between runs, accept it once with `ndx config accept .` (no run is started) or `ndx work --accept-config-changes .`, or press Accept changes in the dashboard.
  
  `ndx config accept [dir]` (also `hench config accept [dir]`) takes the files as reviewed without starting a run, and is refused while a run holds the config. In the dashboard, a start refused this way is answered before anything spawns: the error lists the changed files and offers Accept changes, which performs the same accept for exactly those files (refused while a run is active, and refused with the new list when the files changed again since they were shown); press Start again afterwards. Ready to run's Start now offers it too. When a run the dashboard started is stopped the same way after it began (a later task of a loop), the job tray and the Runs page show the failure with the changed files and Accept changes. The refusal's hint names both the flag and the command, and it carries the error code `NDX_CLI_CONFIG_CHANGED_SINCE_RUN`.
  
  A process a run starts can outlive it and write those files after the run's config backstop last put them back; the next run used to take that write as its baseline and apply it unreviewed. A run now records the files as it leaves them, in the per-user ndx home (`~/.ndx/config-runs/`) where the agent's sandbox cannot write, and the next run compares; once a project has a record, a missing one refuses the run like a change. Saves through `ndx config`, `ndx init`, `hench config` and the dashboard's settings pages, and the pre-run prompt's stash or discard, move the record forward for what they write, so they are not flagged; a save on top of an unreviewed change leaves that change flagged. A file the backstop could not put back keeps the next run refused until it is accepted. Projects that have not run since this release are not checked until their first run ends.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`3c8cc24`](https://github.com/en-dash-consulting/n-dx/commit/3c8cc247f49175ae3e341da59bfd1c9e318f90ca) Thanks [@endash-shal](https://github.com/endash-shal)! - The credential store's takeover tests mark a lock dead with a PID no process can hold, so they no longer fail on Windows CI. This changes only tests: a real lock whose holder died and whose PID was reused by another process still makes writers wait out the lock timeout, and that is tracked as a follow-up.
  
  The tests used the PID of a child that had just exited. Windows recycles a freed PID quickly, so the "dead" holder could read as live and every writer waited out the lock timeout. The writers in both cross-process tests (two writers, and ten taking over a dead lock) also get a 45 s lock budget, since the lock is not fair and each Windows write spawns icacls. A new unit test shows that when a writer's release fails and its lock outlives it, the other writers take the lock over within their budget.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`90a371a`](https://github.com/en-dash-consulting/n-dx/commit/90a371a9aab53857d5b595fd0ce789916f13f937) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx config credentials` no longer tells an api-mode vendor to store a key when the credential store was not read; its Auth line says the key is unknown instead.
  
  With a store refused for its mode (or unreadable, or invalid), the credential lines already said `unknown, the store was not read`, but the Auth line for a vendor under `llm.<vendor>.auth api` still said `no key: store one with ndx config credentials.<vendor>`, pointing at a key the store may already hold. It now reads `key unknown: the credential store was not read`, beside the `Store not read:` line that names the fix.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`e1f0785`](https://github.com/en-dash-consulting/n-dx/commit/e1f07852c0f1e1dd8f43a267d4eab6489d4f505c) Thanks [@endash-shal](https://github.com/endash-shal)! - `sv analyze`, `sv init` and `ndx work` no longer flash a console window on Windows when they read the current Git branch.

- [#1158](https://github.com/en-dash-consulting/n-dx/pull/1158) [`4a1547b`](https://github.com/en-dash-consulting/n-dx/commit/4a1547b24ef025184089d2b16a3369ca72661115) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx init` and the dashboard's model lists now offer each vendor's current models, and `ndx usage` has prices for them.
  
  Models added to the lists:
  
  - **Claude:** `claude-fable-5-2` and `claude-haiku-5-5`. Both accept `llm.effort`.
  - **Codex:** `gpt-6.2-sol`, `gpt-6.2-astra` and `gpt-6.1-terra`.
  - **Google:** `gemini-4-carbon`, `gemini-4-neon`, `gemini-4-hydrogen`, `gemini-3.8-flash` and `gemini-3.6-flash`.
  
  This entry adds choices only. It does not change which model a project runs on.
  
  Two prices to know about:
  
  - `claude-sonnet-5-5` cache reads are priced at $0.10 per million tokens, not $0.20, so cost estimates for cache-heavy runs drop.
  - `gemini-3.8-flash` and `gemini-3.6-flash` use the rates that start on January 1, 2027. Google bills half of that through December 31, 2026, so estimates for those two models read high until then.

- [#1158](https://github.com/en-dash-consulting/n-dx/pull/1158) [`4e0ec4c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ec4cf2b1d84558ee4bac1602a324d262d3453) Thanks [@endash-shal](https://github.com/endash-shal)! - Default models move to each vendor's current lineup, and `ndx init` and the dashboard no longer offer models the vendor has shut down or re-routed.
  
  Action needed: none if you set your own models, because a model you set is not changed. If you rely on the defaults, runs now use the models below, and the Google default costs more per token than before. To pin a model, run `ndx config llm.<vendor>.model <model> .`, where `<vendor>` is `claude`, `codex` or `google`.
  
  **New defaults**
  
  | Vendor | Light | Standard | Heavy |
  |--------|-------|----------|-------|
  | Claude | `claude-haiku-5-5` (was `claude-haiku-4-5`) | `claude-sonnet-5-5` | `claude-opus-5-5` |
  | Codex | `gpt-6-luna` | `gpt-6.2-sol` (was `gpt-6.1-sol`) | `gpt-6.2-astra` (was `gpt-6-astra`) |
  | Google | `gemini-3.5-flash-lite` | `gemini-4-hydrogen` (was `gemini-3.7-flash`) | `gemini-4-carbon` (was `gemini-2.5-pro`) |
  
  - The Google default model is now `gemini-4-carbon`, which costs more per token than `gemini-2.5-pro` did.
  - The `haiku` alias now means `claude-haiku-5-5`, and `fable` means `claude-fable-5-2`.
  
  **No longer offered**
  
  - `gemini-2.5-pro`, `gemini-2.5-flash` and `gemini-3.7-flash`, which Google now routes to a different model.
  - `gpt-5.6-sol` and `gpt-5.6-terra`, which Codex switches to GPT-6 models.
  
  A project that still pins one of these keeps running on whatever the vendor routes it to, and past runs keep their recorded cost.
  
  **Codex with `--provider=api`**
  
  `ndx work --provider=api` with Codex now accepts `gpt-6.2-sol` and `gpt-6.2-astra` as well as `gpt-6.1-sol` and `gpt-6-astra`. The 6.2 pair comes from OpenAI's published model list and has not yet been run through this path. If a 6.2 run fails there, pin the earlier model with `ndx config llm.codex.model gpt-6.1-sol .`.

- [#1158](https://github.com/en-dash-consulting/n-dx/pull/1158) [`c97f235`](https://github.com/en-dash-consulting/n-dx/commit/c97f235e47ff719ecc7d0f7a59f9ff92502df2cc) Thanks [@endash-shal](https://github.com/endash-shal)! - A failed dashboard run now shows the error that stopped it first, and `ndx work` prints a changed model or vendor as a note, not a warning.
  
  **The failure message.** Before, it quoted the run's output from the top, so `Warning: model changed since last run` read as the cause of a run that something else had stopped. Now it starts at the run's `Error` line, shows that line whole, and leaves out warnings printed before it.
  
  **The model line.** It now reads `Note: model changed since the last run (was: X, now: Y). This run uses Y.` It is printed with the vendor and model header, and it also reports a changed vendor, alone or together with the model.
  
  A changed model or vendor never stopped a run, and still does not.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`4f16224`](https://github.com/en-dash-consulting/n-dx/commit/4f16224e9cd9e5353b20e7f0caa043e9fe0c3f92) Thanks [@endash-shal](https://github.com/endash-shal)! - The worktree list, HEAD and branch reads behind `ndx work` and the dashboard now ignore a `GIT_DIR` or `GIT_WORK_TREE` inherited from a git hook.
  
  The git helpers that take a working directory (worktree list, worktree root, common git dir, HEAD, branch and tracked-file checks) drop git's repository-location variables (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_INDEX_FILE`, `GIT_COMMON_DIR`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`, `GIT_IMPLICIT_WORK_TREE`, `GIT_PREFIX`) from the child's environment. Config variables such as `GIT_CONFIG_PARAMETERS` still reach git, so a host's `safe.bareRepository=explicit` policy keeps applying.
  
  Other git commands n-dx runs still follow those variables, among them the agent's staging and commit, its changed-file and diff reads, and the dashboard's git routes. Unset them before starting `ndx` from another repository's hook.

- [#1094](https://github.com/en-dash-consulting/n-dx/pull/1094) [`3f1721d`](https://github.com/en-dash-consulting/n-dx/commit/3f1721dc7524d679a3a1056b93e15b17af90af0b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `hench.language: "php"` is now accepted by `hench config`, the dashboard's settings and the repository trust review.
  
  The trust review used to discard a tracked `php` value instead of reviewing it. hench's language list is now the one source for its schema, `hench config` and `hench init`; tests hold the trust review and the dashboard field to it.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`8fe4db4`](https://github.com/en-dash-consulting/n-dx/commit/8fe4db43877be96ddcd3cad7f23647050520242b) Thanks [@endash-shal](https://github.com/endash-shal)! - `killWithFallback` clears its grace and escalation timers as soon as the child exits, so a caller's process is no longer held open for the rest of the grace period.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`294707b`](https://github.com/en-dash-consulting/n-dx/commit/294707b0c566926f47916c4edef63d05473caa45) Thanks [@endash-shal](https://github.com/endash-shal)! - Internal: `storedCredentialNames` lists the per-user credential store's entry names, optionally by prefix, without reading a value or running a helper. The dashboard uses it to list the connection credentials no connection uses.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`ae552f7`](https://github.com/en-dash-consulting/n-dx/commit/ae552f7576e5ddf896adb17fca524f985cc82a42) Thanks [@endash-shal](https://github.com/endash-shal)! - On Windows, `ndx`, the dashboard and the agent no longer run a `git`, `gh` or other program committed in the project in place of the one on PATH.
  
  Action needed: on Windows, a project command run through `cmd.exe` that starts a script in the project root by bare name, such as `gradlew test` or `build.bat`, needs a `.\` prefix (`.\gradlew test`), as it already does in PowerShell.
  
  Windows looks in the working directory before PATH when it runs a bare command name. Every n-dx entry point (`ndx`, `hench`, `rex`, `sourcevision`, the dashboard server and `ndx graview`) now sets `NoDefaultCurrentDirectoryInExePath` when it starts, so that lookup is off in the process and in every program it starts. The git helpers that answer for a working directory (HEAD, branch, worktree list and root, common git directory, tracked-file checks) also run git by the absolute path PATH gives, so they are covered when another program calls them.

- [#1101](https://github.com/en-dash-consulting/n-dx/pull/1101) [`b443577`](https://github.com/en-dash-consulting/n-dx/commit/b443577d69907a180f4625b2c2e3719cf95132cc) Thanks [@endash-shal](https://github.com/endash-shal)! - Saving the agent prompt no longer follows a broken symbolic link out of the project, and the run queue keeps blocked work and no longer loses concurrent changes.
  
  A prompt path that is a dangling link is judged by where it points, so a link to a missing file outside the project is refused instead of creating it. A queued task whose status is blocked or deferred keeps its place; only finished, cancelled or deleted work leaves the queue. `ndx work` and the dashboard take one lock, `run-queue.json.lock`, around every queue change, so neither overwrites the other; add `.hench/run-queue.json.lock` to your `.gitignore`, as the `ndx init` template now does. In Work › Now, a task running in another worktree opens in that worktree, where its log and Stop are.

- [#1158](https://github.com/en-dash-consulting/n-dx/pull/1158) [`0547855`](https://github.com/en-dash-consulting/n-dx/commit/0547855004726514aedc2d387b621a9189036779) Thanks [@endash-shal](https://github.com/endash-shal)! - When no OS sandbox is usable, `ndx work` and the dashboard now name the file that turns the sandbox off and offer to write it.
  
  An unattended run (`--auto`, `--loop`, or any run the dashboard starts) does not start where no sandbox is usable. On Windows that is always. That rule is not new; what changes is how the refusal reads and how you get past it. It used to print as `Error [unexpected error]` and named `.n-dx.local.json` without saying where that file is or that it may not exist.
  
  **In a terminal**
  
  - The error is now `Error [sandbox gate]`. It gives the file's full path, says whether the file exists, and lists the ways forward.
  - Before the run starts, `ndx work` asks whether to turn the sandbox off, and writes the file if you say yes. It does not ask under `--yes`, in CI, or when output is not a terminal.
  
  **New setting commands**
  
  - `ndx config sandbox.mode off .` writes the setting to `.n-dx.local.json`, creating the file when it is missing.
  - `ndx config sandbox.mode on .` turns the sandbox back on.
  - `ndx config sandbox.network none .` or `allow` sets the network reach of sandboxed commands.
  
  **In the dashboard**
  
  A start that would stop at the gate is refused before anything runs. The refusal shows a **Turn the sandbox off…** button. Its dialog names the file, the setting and what it means, and writes only when you confirm. You then start the task again.
  
  **Limits**
  
  - With the sandbox off, agent commands run with your full user permissions.
  - Nothing is written when git tracks `.n-dx.local.json`, because a sandbox setting in a tracked file is ignored.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`d2a4928`](https://github.com/en-dash-consulting/n-dx/commit/d2a4928035d155e3c9b5b0fae5df8fe04b7d0c53) Thanks [@endash-shal](https://github.com/endash-shal)! - Stopping or killing the dashboard now stops the runs and jobs it started, including a vendor CLI or test runner they ran through a shell.
  
  Graceful shutdown (Ctrl-C, SIGTERM on POSIX) now ends every child's whole process tree, and now covers the job-tray jobs (sv analyze, self-heal, refresh, CI) as well as task runs. A server killed outright, which on Windows is every external kill, runs no shutdown: the `ndx`, `sourcevision` and `hench` CLIs it spawned (`ndx work`, `sv analyze`, self-heal, the `ndx ci`, `ndx refresh` and `ndx init` jobs, a Sidecar `ndx` command, and the epic-by-epic engine's `hench run --loop`) now hold an IPC channel to it, backed by a watch on its pid (`NDX_PARENT_PID`), and stop their own tree as soon as it goes, even when Windows has already given its pid to another process. Before, on Windows, a vendor CLI behind an npm `.cmd` shim kept running and calling the vendor after the dashboard was gone.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`fe16f13`](https://github.com/en-dash-consulting/n-dx/commit/fe16f13c8a52c565c04323c7e308e759ef1df389) Thanks [@endash-shal](https://github.com/endash-shal)! - The dashboard's Ask page and the Explain buttons on Problems and Suggestions now show by default (`sourcevision.ask`).
  
  Each question spends tokens on one LLM call, and only when you ask one. To keep Ask off, store `false` for `features.sourcevision.ask` in `.n-dx.json` or switch it off in Settings › Project; its routes then refuse as before.
  
  A project config that exists but cannot be parsed now reads every feature toggle as off, including ones that are on by default, since it may hold a stored `false`. Settings › Project and the dashboard read it the same way, so they never show a feature whose routes refuse it.

## 0.10.5

### Patch Changes

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`3c39a05`](https://github.com/en-dash-consulting/n-dx/commit/3c39a05a8bffb6bd6bbaa8c87a03a5bd83270fdd) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx plan` and analysis report Codex CLI token usage, including cached input and measured spend from retries.
  
  Structured accounting preserves the exact final response text. Missing or malformed usage is distinguished from measured zero. Sourcevision cache tokens reach CLI and dashboard rollups, and failed completions retain measured spend.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`0915a65`](https://github.com/en-dash-consulting/n-dx/commit/0915a6527b22ed5bada412d6ef89d0dfbef30a07) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The dashboard discovers Codex models through the configured CLI without requiring an API key for ChatGPT login.
  
  Codex model lists identify their client-catalog provenance, CLI version and check time; they do not prove inference access. Failed or unsupported probes retain the built-in list with an actionable reason. Account and binary changes are rechecked on each lookup. OpenAI API catalog membership no longer determines the dashboard's live Codex choices.
  
  Unaccepted checkouts retain a fallback until `n-dx trust accept .`. Existing explicit model pins remain unchanged.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`72ff8ef`](https://github.com/en-dash-consulting/n-dx/commit/72ff8efe0997769ddca7ac02a0e3f98f0e70667d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: Verify literal Codex model pins through Windows command wrapping while preserving rejection and migration-guidance checks.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`388ea30`](https://github.com/en-dash-consulting/n-dx/commit/388ea30de298e7db30f01f9aaf9aba2813d5dabc) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` rejects Codex sandbox policies with network or writable-root settings that the selected mode cannot honor.
  
  Action needed: use `workspace-write` for bounded writes and network controls. Read-only policies require network access disabled; full-access policies cannot carry network denial or bounded writable roots.
  
  Strict configuration validation now applies to every sandbox mode and continuation. An installed CLI that rejects the required flag fails without retrying with weaker controls. Command allowlists and read-path guards remain unsupported by general native Codex execution.
  
  The hub `Sidecar` uses a separate confined profile for audited macOS Codex CLI 0.167.0-alpha.3.2 (experimental, off by default; enable with `web.sidecar`). This admission does not extend its read confinement to general native Hench runs. Other hub platforms, versions and unavailable executables are refused.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`35c3d57`](https://github.com/en-dash-consulting/n-dx/commit/35c3d574f49f8e6bcbf8b6d3ad409e04a134d6e0) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` gives Codex execution and review processes private writable temporary directories, including resumed and forked sessions.
  
  Normal temporary-file APIs use the private directory through `TMPDIR`, `TMP` and `TEMP`. Each spawn removes its directory after exit, including failure and cancellation. Host temporary directories stay excluded and network permissions stay unchanged.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`5a62b27`](https://github.com/en-dash-consulting/n-dx/commit/5a62b2765a585347ad9e91187623817f2617c090) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` and Codex completions refuse native environment allowlists that would remove their private temporary directories before model work starts.
  
  Action needed: If `shell_environment_policy.include_only` is nonempty, retain `TMPDIR`, `TMP` and `TEMP` explicitly alongside its existing entries. Preserve other exclusions. The selected Codex CLI must support strict `app-server config/read`; update the CLI or `llm.codex.cli_path` if that check is unavailable.
  
  The check reads effective native configuration without changing filters, credentials, network permissions or writable roots. Fresh, resumed and forked execution and review calls use the same check.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`5a62b27`](https://github.com/en-dash-consulting/n-dx/commit/5a62b2765a585347ad9e91187623817f2617c090) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` cleans populated read-only Codex temporary directories without replacing successful results, failures or cancellations with cleanup errors.
  
  Cleanup repairs permissions only on owned directories, leaves symlink targets untouched and reports an actionable warning if removal cannot finish.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`1d98c43`](https://github.com/en-dash-consulting/n-dx/commit/1d98c439e2ca62fa47a5dfe27894f32a1b91b39f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `llm.effort` now controls supported Codex CLI and OpenAI API reasoning effort, including agent execution and review.
  
  Codex checks the selected client's advertised model capabilities before sending an override. Unsupported settings and unavailable capability information warn clearly. OpenAI blocking and streaming requests validate effort against model support. Without an explicit rule, existing client settings and defaults remain unchanged.
  
  `n-dx config` accepts `none`, `minimal`, and `ultra` alongside the existing effort levels, and recognizes `agent.review`. Each provider still checks support for the selected model before sending the setting.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`66d672d`](https://github.com/en-dash-consulting/n-dx/commit/66d672d8eda9875885ff6cd48c5503f350d89edb) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` reuses eligible Codex work sessions for transient retries and self-review while preserving prior attempt context.
  
  Reuse requires a supported selected CLI and matching checkout, model, execution policy and credential identity. Failed retry continuations stop without replaying the work; unsupported or changed identities use a fresh context with the existing retry notice. Review with a different model starts fresh. Batch continuation and pair repair retain their existing behavior.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`231b98e`](https://github.com/en-dash-consulting/n-dx/commit/231b98e2aab4c0c40dad63618137d9b5a0a1b177) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The experimental dashboard `Sidecar` (`web.sidecar`, off by default) carries selected Codex provider credentials securely and honors configured model pins on fresh and resumed turns.
  
  Action needed: custom providers require codex-cli `0.167.0-alpha.3.2` and a Responses provider in the operator's Codex config. Export required credential variables before starting the dashboard. Command-backed authentication, OAuth and unsupported provider settings refuse explicitly; no provider fallback occurs.
  
  Only the selected provider and profile model are carried. Unrelated MCP servers and integrations remain excluded, and hub sessions retain their existing audited executable and sandbox restrictions. Provider credentials travel through hidden environment references, including static headers and bearer tokens in the confined hub, and are masked in agent commands. Worktree sessions require environment-backed credentials. Explicit session models override the project's Codex model pin, which overrides the selected Codex profile model.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`5424d95`](https://github.com/en-dash-consulting/n-dx/commit/5424d95cff4272c252493733ced790cd198e822c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx` uses Luna, Sol 6.1 and Astra for unpinned Codex light, standard and heavy work, with matching init choices and dashboard defaults.
  
  Action needed: To retain a previous standard execution default, set `n-dx config llm.codex.model <model-id> .`. This pins standard work only. Preserve heavy work with `n-dx config llm.tiers.codex.heavy <model-id> .` and light work with `n-dx config llm.tiers.codex.light <model-id> .` (or `n-dx config llm.codex.lightModel <model-id> .`). To retain a reviewer, set `n-dx config llm.codex.reviewModel <model-id> .`. Use the previous model ID for each slot you want to keep.
  
  Routine review uses Sol 6.1; a saved heavy review tier uses Astra. Existing execution, tier, Hench, task and reviewer pins are preserved without rewriting saved settings. GPT-5.5 remains selectable with an API-key-only label reflecting its ChatGPT sign-in retirement.
  
  The heavy tier pin also retains the model for saved `run.reviewTier: heavy` reviews. Such a saved tier takes precedence over `llm.codex.reviewModel`; explicit task reviewer models and CLI reviewer overrides still win.
  
  These are workload recommendations, not n-dx benchmarks or proof of account access. Codex effort remains at client defaults pending separate effort support.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`c225ddf`](https://github.com/en-dash-consulting/n-dx/commit/c225ddfcbca6a9ae128dbf93d86dc2dc58c33af3) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` supports warm-parent forks with capability-gated Codex binaries and falls back to cold sessions when the selected binary lacks support.
  
  Action needed: To retain per-task cold starts on supported Codex versions, set `hench.sessionStrategy` to `cold`.
  
  Each task forks the orientation parent, reapplies sandbox, approvals, model and credential hiding, and must report a distinct child session ID. Parent reuse checks checkout, execution policy, binary version and credential/config identity. Opaque keychain identity uses cold starts. Custom-provider fork requests fall back to cold. Batch and explicit cold strategies retain their behavior.
  
  The initial conservative version floor is Codex CLI 0.167, with an additional command-surface probe.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`f2a6963`](https://github.com/en-dash-consulting/n-dx/commit/f2a6963b6fb79981bf884dedc55e971b520489b5) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx` explicitly sets Codex workspace network access and writable roots instead of inheriting broader grants from native configuration.
  
  Action needed: use a Codex CLI supporting `--strict-config`. Workspace-write policies must include `.`; use read-only mode when project-root writes are unwanted. Temporary directories are no longer implicitly writable.
  
  Fresh, resumed and forked workspace-write turns carry the same overrides and retain shell credential masking. This does not establish command allowlists or read-path confinement.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`59b22c4`](https://github.com/en-dash-consulting/n-dx/commit/59b22c401d4bcc421af760f0f22f7f884a53a995) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Claude CLI calls now record their token counts, so `ndx analyze` ledgers and run costs include Claude escalations and zone enrichment instead of showing 0 tokens.
  
  The run ledger also keeps prompt-cache tokens per task class (`cacheCreationTokens`, `cacheReadTokens`, omitted when zero), prices them at the model's cache rates, and shows them as `+ N cached` in the per-class and run token lines.
  
  The current Claude CLI prints one JSON result object with its counts nested under `usage`; only top-level counts used to be read. A TypeSafe cascade run that also reached a text model now writes the startup primer instead of skipping it as "cascade mode". When stdout isn't a terminal, analyze notes on stderr, even under `--quiet`, that background zone narration continues after it exits, with the log path and `--wait`.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`12f8590`](https://github.com/en-dash-consulting/n-dx/commit/12f85901302afb7e5aa9455cc7e2ed233681d5d4) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work` in a PHP project now runs `php -l` on each changed PHP file and, when Composer files changed, `composer validate`; the test gate runs the project's own `vendor/bin/phpunit`.
  
  Action needed: a PHP checkout (as detected below) is now judged against the PHP guard baseline (`php`, `composer`, `phpunit`, `git`). If its `.hench/config.json` was written with the JavaScript defaults, `ndx trust .` reports the extra commands; run `ndx trust accept .` to keep them, or replace the guard with the PHP defaults.
  
  A project with a root `composer.json` is detected as PHP by `hench init` and by repository trust. When a root `package.json` sits beside it, the project is PHP only if it has more PHP files than JavaScript/TypeScript files, so a JavaScript app with a little PHP keeps its npm tools while a Laravel app stays PHP. A PHP project gets the PHP guard defaults and the new `php-project` template. Each check runs only when its prerequisite exists: `php -l` and `composer validate` need the tool on PATH, `composer validate` runs only when the change touched `composer.json` or `composer.lock`, and PHPUnit needs `phpunit.xml` or `phpunit.xml.dist` plus an installed `vendor/bin/phpunit`. n-dx installs nothing; a missing tool skips its check. A failing `php -l` or `composer validate` fails the run, so the task is not marked done. These checks run even with `--skip-test-gate`.

- [#1030](https://github.com/en-dash-consulting/n-dx/pull/1030) [`0b2cff4`](https://github.com/en-dash-consulting/n-dx/commit/0b2cff4f72112b52261b2bb41eeaba48ff86d4e2) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `exec` takes an optional `onSpawn` callback that receives the child's pid as soon as it starts, and whether that pid is also its process group.
  
  Callers that omit it behave exactly as before. hench uses it to record a test command in the host validation slot.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`966bfdc`](https://github.com/en-dash-consulting/n-dx/commit/966bfdc0227f593b9040408ed048af28a3e7c14f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx` preserves OpenAI API cache reads and writes and requests final streaming token usage, improving usage totals and cost estimates.
  
  Blocking and streaming responses use the same disjoint token categories. Missing, partial, malformed and interrupted accounting is explicitly identified; interrupted stream errors retain previously received usage.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`796e7f7`](https://github.com/en-dash-consulting/n-dx/commit/796e7f7277a95c20bf9baabc6a83ec47b172da9f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` preserves earlier context in summaries when OpenAI API runs use the default model tiers.
  
  Compaction uses Chat Completions for the default Luna summary and keeps the Responses endpoint for existing Sol and Astra agent-model pins. Summary requests honor explicit tier, route, and effort settings. Billed tokens from a truncated or filtered Chat Completions summary count toward the run even when its text is discarded.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`ebcfab1`](https://github.com/en-dash-consulting/n-dx/commit/ebcfab1180b813b0482ba72b0c01ecda3485dfea) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work --provider=api` runs Codex tasks and sequential loops through OpenAI Responses, with guarded tools, budgets, cancellation and completion checks.
  
  Select a supported model (`gpt-6.1-sol` or `gpt-6-astra`) and configure OpenAI API authentication. CLI execution with API-key authentication remains a separate supported option. Direct runs support diff approval; CLI self/pair review remains unavailable on API execution. OpenAI API failover is opt-in through `llm.autoFailover`: Codex light, Claude standard, then Claude light, at most once per selection per run. Claude uses its own API credentials; unsupported OpenAI fallback models are skipped.
  
  The dashboard offers both Codex providers and checks API readiness from the selected authentication mode. API model discovery no longer requires a Codex CLI install.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`be3ca15`](https://github.com/en-dash-consulting/n-dx/commit/be3ca157bec442233a17495296baa6b8dd20eae1) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx` preflight and dashboard estimates use refreshed OpenAI rates and context metadata, including retained model pins and supported 150K-token prompts.
  
  API maximum context is separate from Codex/Work defaults. Request estimates support published processing modes, cache durations and long-context rates; subscription usage has no inferred API bill. Aggregate estimates retain explicit assumptions and labelled unknown-model fallbacks. Model defaults and execution pins are unchanged.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`144a340`](https://github.com/en-dash-consulting/n-dx/commit/144a3402adafdef7674df3f7611ea5c026eefc2b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Internal: Add a Responses API agent-turn contract for GPT-6.1 Sol and GPT-6 Astra, preserving tool identities, reasoning history, cancellation and usage.
  
  The optional provider methods support text and function tools, including streamed turns and tool failure results. Unsupported models no longer advertise function calling. Existing text completion methods remain compatible; this does not enable direct API task execution in `n-dx work`.

- [#1096](https://github.com/en-dash-consulting/n-dx/pull/1096) [`f5b87db`](https://github.com/en-dash-consulting/n-dx/commit/f5b87db435673ff2b7cd145a5b97bd436d081a95) Thanks [@endash-shal](https://github.com/endash-shal)! - Test-only: every package suite can measure line, branch and function coverage with per-line hit counts, and fails below its recorded coverage floor.
  
  `pnpm test:coverage` runs each package's new `test:coverage` script, which writes HTML, lcov and JSON reports to `packages/<pkg>/coverage/`. `pnpm coverage:lines <pkg>` prints how many times the suite executed each line. Shared settings live in `tests/vitest-coverage.mjs`; see TESTING.md, "Code Coverage".

- [#1085](https://github.com/en-dash-consulting/n-dx/pull/1085) [`6d42dbc`](https://github.com/en-dash-consulting/n-dx/commit/6d42dbce2a9121f03a6c4e7a4d23b2b490e5aaa1) Thanks [@endash-shal](https://github.com/endash-shal)! - The dashboard's add-change box shows a `+` for attaching images when the model `ndx work` runs takes images, with thumbnails below the box until you add.
  
  Pick images with `+` or paste one into the box. PNG, JPEG, GIF and WebP up to 5 MB each are accepted, at most eight per change. Add creates the change first, then stores each image beside its `index.md` in the change's folder under `changes/`. The image moves with the change when it is placed or reparented. If an image cannot be stored, the change is still added and the box says which image failed.
  
  `ndx work` lists a change's images in the agent's brief, under Attached Images, with their paths, so the agent opens them before starting. The `+` is offered for Claude, Codex and Gemini models. For a local model it is offered only when the model's name marks it as a vision model (for example `llava` or `qwen2.5vl`). It is offered only on v2 PRDs.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`d5e1f90`](https://github.com/en-dash-consulting/n-dx/commit/d5e1f90f795c8e042c56e003dfad9fd6e1a51198) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx` preserves explicit Codex model pins across configuration, task execution and review, including older IDs supported by API-key authentication.
  
  Action needed: If Codex rejects a pinned model with ChatGPT authentication, explicitly select an available model in the originating setting, or configure an API key with `n-dx config credentials.codex` and select `n-dx config llm.codex.auth api` if your API project supports that model.
  
  Model defaults no longer replace older pins. Authentication-specific model rejections explain the choice without changing settings or retrying with another model. Older IDs missing from the pricing table are reported as unknown instead of using a replacement model's rates as known prices.
  
  Long, repetitive provider errors no longer stall Codex model-rejection guidance.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`a1cf1a2`](https://github.com/en-dash-consulting/n-dx/commit/a1cf1a29169fb953a90353e0fefc23025e5592a1) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx` sends compatible output limits when using supported OpenAI reasoning models, allowing configured reasoning effort to reach the API.
  
  Blocking and streaming Chat Completions requests use `max_completion_tokens` for verified reasoning models, with or without explicit effort. Custom and nonreasoning models retain the legacy `max_tokens` parameter.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`a1cf1a2`](https://github.com/en-dash-consulting/n-dx/commit/a1cf1a29169fb953a90353e0fefc23025e5592a1) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx config` explains that `agent.review` controls effort only, and Settings shows the actual reviewer separately from model tiers.
  
  Choose the reviewer with `llm.<vendor>.reviewModel` or a task's saved `reviewTier` or `reviewModels`. Existing model precedence and effort rules remain unchanged; an `llm.routes.agent.review` entry has no effect and no longer appears as an active route override.

- [#1030](https://github.com/en-dash-consulting/n-dx/pull/1030) [`196c89c`](https://github.com/en-dash-consulting/n-dx/commit/196c89c94357fe21bb71f97081e60799c33eb9c1) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The OS sandbox lets confined test gates and agent shells use the host validation slot in `<ndx home>/validation-slot/`, so the slot works with `NDX_SANDBOX` on.
  
  Before this, a confined command that took the slot (the repository's own test runner, or a gate with `hench.testGate.hostSlot` on) failed with `EPERM` before any test ran, because the sandbox denies the ndx home. Tool children and the vendor CLI now get read and write access to that one directory, which holds only pids, tokens, timestamps and project paths. The dashboard token, the credential store and the rest of the ndx home stay denied, and git hooks get no access. The directory is created before the spawn. A nested acquire now reads the holder record before it creates or writes anything, so it needs read access only.

- [#1030](https://github.com/en-dash-consulting/n-dx/pull/1030) [`c38983e`](https://github.com/en-dash-consulting/n-dx/commit/c38983e92756424a1126f8b553268b07cdcff9fc) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Under bubblewrap on Linux, a confined test runner now nests inside its gate's validation slot and waits for a live holder instead of taking the slot from it.
  
  bubblewrap gives the confined command its own PID namespace, where the holder's pid outside it looked dead. A gate's runner then queued behind its own gate, and an agent shell with no token removed a live holder's record and ran beside it. Each slot record now names the PID namespace it was written in, and the sandbox tells the confined command which namespaces enclose it. A holder outside the reader's namespace, or in a sibling sandbox, is never judged dead. One inside it is judged by its pid there. Seatbelt on macOS, and records written by earlier versions, keep the plain pid check.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`0248eed`](https://github.com/en-dash-consulting/n-dx/commit/0248eed741f3e48ef39b986dc88e6a7a7fb65ab4) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work --provider=api` continues OpenAI reasoning and token-limited turns safely, identifies Claude refusals correctly, and returns cancelled tasks to pending.
  
  Stateless Responses requests ask for encrypted reasoning. JSON and streaming output-token exhaustion retain measured usage and prompt continuation, including reasoning-only responses. Calls and opaque reasoning from truncated turns are discarded; other incomplete or malformed responses fail safely, and truncated context summaries remain rejected.
  
  Opt-in `llm.autoFailover` consumes Codex light, Claude standard and Claude light at most once each per run, with separate credentials and usage attribution. Refusals, malformed output, budget limits and caller aborts do not switch providers. Cancelled OpenAI and Claude API tasks emit `task_cancelled`.
  
  Healthy reasoning/output turns can exceed one minute. Each attempt in this OpenAI-origin chain, including Claude fallbacks, gets two minutes plus `ceil(hench.maxTokens / 10)` seconds, clamped to 10–30 minutes. The deadline covers body reads and primary retries/backoff; secondary calls do not retry. Caller abort wins over timeout. Failover stays off by default.

- [#1065](https://github.com/en-dash-consulting/n-dx/pull/1065) [`1dc0110`](https://github.com/en-dash-consulting/n-dx/commit/1dc01107170e5152c4874798bacd765fa490b8f8) Thanks [@endash-shal](https://github.com/endash-shal)! - Internal: refactor llm-client and the language packs without changing behaviour: shared HTTP retry and child-process settling, one merged project-config loader, vendor failover as a table, and shared span helpers in the packs.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`2f58d1c`](https://github.com/en-dash-consulting/n-dx/commit/2f58d1c309c8ee327a9209f8bff28c67bead098f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `sv analyze --fast` now makes no model or network calls: no TypeSafe (Jev) judgment requests and no `claude_commands.log` in the project, even with a TypeSafe key set.
  
  Action needed: a run that relied on Jev judgments (move, finding, fragility, typed-finding grading) while passing `--fast` gets none now; drop `--fast` to keep them.
  
  Every judgment route resolves to none under `--fast`, and a text-model call is refused, so no phase can reach a model whatever keys or config exist. The `rex tree` and `rex tree-diff` reads behind `pr-markdown.md`, and the `ps` liveness check, are no longer written to `claude_commands.log`: they are not vendor-CLI calls. `pr-markdown.md` is unchanged. `execFileSyncCli` takes `logInvocation: false` for such calls.

## 0.10.4

### Patch Changes

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`ab81666`](https://github.com/en-dash-consulting/n-dx/commit/ab81666a7198577f0d7ad48ac08986d7ef49a850) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Codex Sidecar (experimental, off by default; enable with `web.sidecar`) uses complete disabled entries for project MCP servers so turns can load their configuration.
  
  Each project MCP server except `ndx-sidecar` is turned off with `enabled=false` plus a placeholder matching its declared transport: `command="ndx-sidecar-disabled"` for stdio or `url="http://127.0.0.1:9/ndx-sidecar-disabled"` for HTTP. The entry is valid whether or not Codex loads the project `.codex/config.toml`; a server declaring neither or both transports refuses the turn. A turn that still reaches an MCP server other than `ndx-sidecar` is stopped, and the reason is shown.
  
  Action needed: If a turn refuses an ambiguous transport, edit the named `.codex/config.toml` so each server declares exactly one `command` or `url`.
  
  The original codex-cli `0.166.0` report showed that `--ignore-user-config` skips the project config and an `enabled=false` override alone fails transport validation. Final broker behavior on `0.166.0` and `0.164.0-alpha.11.1` remains unverified here; parser and scripted argv tests do not establish live CLI compatibility.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`ae73cd2`](https://github.com/en-dash-consulting/n-dx/commit/ae73cd212bcb64ab4667f2702fbf3446348a9ba9) Thanks [@ryrykeith](https://github.com/ryrykeith)! - (experimental, off by default; enable with `web.sidecar`) Codex broker calls appear in the Sidecar transcript.
  
  Codex `mcp_tool_call` items parse into a tool use named `mcp__<server>__<tool>` and a tool result whose error flag comes from the item's status.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`6bd923f`](https://github.com/en-dash-consulting/n-dx/commit/6bd923f35c889904e6a5caac4258857490d2f3db) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Codex turns refuse project MCP server names that cannot be disabled safely.
  
  `codexProjectMcpDisableFlags` names the file and server when a name is not a bare TOML key (`a.b`, `my server`), instead of emitting a quoted `-c` path the Codex CLI may not honour.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`d6b1896`](https://github.com/en-dash-consulting/n-dx/commit/d6b1896792ae0aa5af95c1d940debbf084b5fbc3) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add `codexProjectMcpDisableFlags`, `codexConfigMcpServerNames` and `CodexProjectConfigError`: a strict reader of the MCP servers a repository's `.codex/config.toml` files declare, which throws rather than skipping anything it cannot parse. `CodexTurnFlags.turnConfigFlags` adds flags computed afresh for each turn; a throw refuses the turn before anything is spawned and leaves the session usable.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`627f8f4`](https://github.com/en-dash-consulting/n-dx/commit/627f8f4b3158facdd176cae7d562eab8bcd9f776) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A resumed `codex exec` re-applies the sandbox and approval policy. `compileCodexPolicyFlags(policy, { resume: true })` now emits `-c sandbox_mode="<mode>"` and `-c approval_policy="<value>"` before the shell-environment overrides (never `--sandbox`, which `exec resume` rejects), and the Codex session driver sends them on resume through the new optional `CodexTurnFlags.resumePolicyFlags`. Also additive: `CodexTurnFlags.configFlags` (flags placed right after `exec` / `exec resume` on every turn), `CodexTurnFlags.hiddenEnv` and `codexShellEnvFlags(extraHidden)` (more names blanked in the agent's commands), and `VendorSessionOptions.extraEnv` (named variables added to the resolved child environment).

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`5e1246b`](https://github.com/en-dash-consulting/n-dx/commit/5e1246b96ba207d5b1626b001524f393d7a64411) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Codex Sidecar (experimental, off by default; enable with `web.sidecar`) explains incompatible user-configured model providers before starting.
  
  A Codex Sidecar session is refused when the user's Codex config (`$CODEX_HOME/config.toml`) selects a model provider other than `openai`, at the top level or through the selected profile: Sidecar turns skip that config, so the provider would not apply and every turn would fail auth. Create answers 400 and records nothing; a turn answers 409 and spawns nothing. A config that cannot be read refuses too. The reason names the provider and the file. Claude sessions are unaffected. llm-client exports `codexUserModelProvider` and `codexUserConfigPath`.
  
  Action needed: Select Claude for the Sidecar if your Codex setup requires a non-default provider, or use the default `openai` provider. If the user config cannot be read, repair the named `$CODEX_HOME/config.toml`.
  
  Provider forwarding is not implemented. Provider selections inside inline tables are not detected by this check and can still fail authentication; no live Azure-specific verification is claimed.

- [#1005](https://github.com/en-dash-consulting/n-dx/pull/1005) [`499490c`](https://github.com/en-dash-consulting/n-dx/commit/499490c85cb9ac06f319eb688049f7c4a97ee487) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A credential write no longer fails, and no longer leaves the store locked under its own PID, when Windows refuses to delete the lock's temporary file (an antivirus scanner or the indexer holding it open). The temp file is removed later instead.

- [#1005](https://github.com/en-dash-consulting/n-dx/pull/1005) [`a6de03b`](https://github.com/en-dash-consulting/n-dx/commit/a6de03b2be31b0f40f1f15e78ce9d6f72107258d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Windows credential store writers no longer fail when another process is removing the lock: a lock file being deleted now counts as a held lock, and the writer retries within its wait budget.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`85945fa`](https://github.com/en-dash-consulting/n-dx/commit/85945fa14d4b2d0ff0a835cb8c48998a7d5e328d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The `Sidecar` transcript (experimental, off by default; enable with `web.sidecar`) preserves tool-result vendor semantics when output begins with `[error]`.
  
  Canonical Claude successes without an error flag remain successful. Unflagged Codex output retains unknown status and is not marked failed from its text alone. Archived Claude results keep their prefix fallback, and explicit error flags retain precedence.

- [#1011](https://github.com/en-dash-consulting/n-dx/pull/1011) [`d007823`](https://github.com/en-dash-consulting/n-dx/commit/d0078230c7ada1b710f97e4cf8b7620ce5888a11) Thanks [@endash-shal](https://github.com/endash-shal)! - n-dx recovers from a stale build itself instead of telling you to rebuild. On a source-linked checkout, `ndx start` (hub, `--here` and `--preview`) rebuilds `@n-dx/web` and the workspace packages it depends on when its `dist/` is older than its source, says so, and then spawns; a command whose package `dist/` is missing builds it and runs; `ndx export` builds a missing viewer. A failed automatic build exits non-zero with the build's own output. A published install missing a built file says it is incomplete and to reinstall.
  
  `ndx start` replaces a running hub that is older than the one it would start (see below for what counts as older): it stops that hub, starts the current build on the same port and home, and brings every project from `hub.json` back on its own `/p/<id>/` URL, then prints the sign-in link as usual. When an agent run or an MCP session is live on the old hub, the replacement is deferred to the first `ndx start` after that work ends, and `--replace-hub` forces it now. Project servers answer `GET /api/live-work` with what a restart would cut off: open MCP sessions and Sidecar turns in progress, the hub-scope Sidecar's included, all of which defer a replacement. A project whose live work cannot be read (a timeout, a server error) defers it too, and the note names that project; a server too old to have the route, or a project with no running server, has none. A start that fails once the old hub is stopped is tried again, and a second failure says that `hub.json` is intact and the next `ndx start` brings every project back.
  
  A hub running in the other authentication mode than `ndx start` asked for is replaced in the requested mode the same way, instead of `ndx start` asking you to stop it: an open hub becomes a token hub, and a token hub becomes an open one only when the command asked for no token (`--no-auth`, `web.auth=false`) and passed `--replace-hub`, which the notice says. Without `--replace-hub`, such a command joins the token hub and is served with the token, so one project's setting never turns the token off for every project on the hub. With live work on it the replacement defers, and an open hub still never serves a project that wants the token.
  
  Hub-side faults no longer end in restart advice. A hub started without `--ndx-cli` finds `@n-dx/core` beside its own package; a hub with no n-dx binary looks for its own entry again before each start and health check; `/api/hub/health` reports what is still missing as `faults`, and `ndx start` replaces such a hub. A sidecar stop the hub does not confirm is a note and no longer fails `ndx extensions disable`/`enable`/`remove`/`add`.
  
  `ndx start` replaces only a hub older than itself: one with no build identity, an older `@n-dx/web` version, or an earlier build of the same checkout (`/api/hub/health` now reports the hub's package root). A newer hub, or one started from another checkout, keeps serving, with a one-line note.
  
  When the automatic rebuild of a `dist/` that is there but lags its source fails, or another process still holds the rebuild after the wait, `ndx start` warns with the build's output and goes on with the existing build, leaving an older hub serving; only a missing build is fatal.
  
  When `ndx start` replaces the hub, signed-in dashboard tabs stay signed in: the old hub hands its live sessions (as digests, in an owner-only file the new hub deletes on reading) to the new one. `ndx hub stop` still signs every tab out. `@n-dx/llm-client` exports `writeOwnerOnlyFile`.
  
  Two `ndx start` that replace the same older hub at once both succeed: the second joins the hub the first started instead of failing on the port, and never stops it — a replacement stops only the hub it judged.
  
  The automatic rebuild's lock is claimed atomically when its owner is gone, and is stale once older than any rebuild may take, so two waiters never build into one `dist/` at once.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`913d868`](https://github.com/en-dash-consulting/n-dx/commit/913d86826ac5929e9dbcb40173f93fc42510b37b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - (experimental, off by default; enable with `web.sidecar`) Sidecar uses the trusted vendor CLI path for fresh and resumed sessions and explains missing binaries.
  
  Local overrides and PATH discovery remain supported. Missing-binary errors identify the setting to repair.

- [#1017](https://github.com/en-dash-consulting/n-dx/pull/1017) [`62ec0da`](https://github.com/en-dash-consulting/n-dx/commit/62ec0dab7a8cb18fa8306412dbb4a7b07c49e890) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test workers drop git's command-line config and repository-location variables inherited from the host, so the bare-repository `listWorktrees` test passes when the suite runs from a shell that exports `GIT_CONFIG_PARAMETERS='safe.bareRepository=explicit'`.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`c32fbda`](https://github.com/en-dash-consulting/n-dx/commit/c32fbdaa97af98358f522adff484d6b73fd525e4) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A tool result now carries an optional `isError` flag. The Claude parsers set it from `is_error`, and the Codex parser sets it from a command's failed status or non-zero exit code. It is left unset when the stream says nothing.

- [#1013](https://github.com/en-dash-consulting/n-dx/pull/1013) [`9bde7d5`](https://github.com/en-dash-consulting/n-dx/commit/9bde7d58dfe64816d4407fb8f809b7be23b59114) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The repository trust assessment lists the PRD's saved run blocks as one directory source (`.rex/changes/`, or the rex directory when blocks sit in more than one PRD root) instead of one path per file. Every `sources` entry stays a real path, and the new `prdRunBlocksPath` field names the PRD entry. The trust report prints the count beside it (`.rex/changes/ (214 PRD items with saved run settings)`). The `run-settings` finding names at most five blocks before "and N more". The trust report, the dashboard's source list and the readiness evidence no longer grow with the number of PRD files. The trust digest is unchanged, so no accepted checkout re-prompts.

## 0.10.3

### Patch Changes

- [#942](https://github.com/en-dash-consulting/n-dx/pull/942) [`cfdc67c`](https://github.com/en-dash-consulting/n-dx/commit/cfdc67c6c577a9543d3aebee17ebb36b5d544fc9) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Auth and key messages put the vendor CLI login first, point at `ndx config credentials.<vendor>` for a key, never suggest a key as a command-line value, and say that storing a key does not switch modes. A refused interpreter `--helper` prints one line.
  
  Soft freeze: message text only. No key, flag, exit code or MCP tool changes.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`ad6d15d`](https://github.com/en-dash-consulting/n-dx/commit/ad6d15d964cd561a8d5c97125bccd13da76c8282) Thanks [@ryrykeith](https://github.com/ryrykeith)! - When n-dx gives the Claude CLI an API key itself (`llm.claude.auth api` with a key from config, the environment, the credential store or a helper, or a configured key under `auto`), it also sets `CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1`, so commands the agent runs through Claude Code no longer inherit `ANTHROPIC_API_KEY`. The CLI still authenticates with the key.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`7c74c0a`](https://github.com/en-dash-consulting/n-dx/commit/7c74c0a4ae2177c037764e88250d7da8314cceca) Thanks [@ryrykeith](https://github.com/ryrykeith)! - When the Claude subprocess scrub is on, a credential-shaped variable that `hench.guard.env.allow` lets through (such as `DB_PASSWORD`) is now named in the run log, value never shown, because the agent's own commands will not see it while hench's test gate still does.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`1d9d42e`](https://github.com/en-dash-consulting/n-dx/commit/1d9d42eb9e68c697b185755779f1514ce123957c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Under `llm.<vendor>.auth cli`, and whenever n-dx sets the vendor key itself, the vendor CLI child no longer receives a token the CLI ranks above that key or its login: `ANTHROPIC_AUTH_TOKEN` for Claude, `CODEX_API_KEY` for Codex, in any casing. Login plumbing and Bedrock and Vertex credentials are unchanged.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`d273ed6`](https://github.com/en-dash-consulting/n-dx/commit/d273ed6b775380b42f73fe33461ec1bb7f1e6478) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Codex sessions: a fresh turn always carries the overrides that blank the Codex key in the agent's commands, whatever policy flags `startVendorSession`'s caller passes. Previously only resumed turns added them, so a caller with no policy flags, or flags without the overrides, started an agent that could read `OPENAI_API_KEY` under `llm.codex.auth` `api`.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`487b1f3`](https://github.com/en-dash-consulting/n-dx/commit/487b1f3110e6d483aa954d321ad7e2620f4cc0f5) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Every `codex exec` n-dx spawns (agent runs, resumed runs, the cross-vendor reviewer and the auth check) now passes `-c shell_environment_policy.set.<NAME>=''` for `OPENAI_API_KEY`, `CODEX_API_KEY` and `CODEX_ACCESS_TOKEN`, so the commands the Codex agent runs see those names empty whatever `~/.codex/config.toml` sets. Codex still authenticates with the key.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`9819d06`](https://github.com/en-dash-consulting/n-dx/commit/9819d060a940af8643aca5a75d56e8f33c282df8) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The default provider registry picks codex's API or CLI from `llm.codex.auth`, not from whether a key resolves. A codex key held only in the credential store with auth unset, or any key under `auth cli`, now gives the codex CLI instead of throwing, and no stored helper runs to decide. Google auth-mode detection goes through the same decision.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Integrate agent containment with tracked-local configuration checks, protected-config restoration and extension sidecars. Endpoint changes in committed local config invalidate trust; extension sidecars never receive hub browser-session credentials.

- [#942](https://github.com/en-dash-consulting/n-dx/pull/942) [`00aab92`](https://github.com/en-dash-consulting/n-dx/commit/00aab92e5851881e9a1cc41c9a9da64cc8561b7b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A stored credential can be a password-manager command instead of a value: `ndx config credentials.<name> --helper "op read op://vault/item/field"`. The command is split with shell-style quoting and no expansion; `|`, `;`, `&`, `>`, `<`, `$(` and backticks are refused. When the key is needed, n-dx runs it without a shell, with stdin closed and a 10 s timeout. Its one line of output is the value, kept for the process. A failing helper counts as no key and is run again after 60 s, so a long-running hub picks the key up once the password manager is unlocked; one warning per failure streak names the command and never its output. `ndx config credentials` names each helper without running it; `--check` runs them. hench's guard refuses `security find-generic-password` and every configured helper's command even when `guard.allowedCommands` lists them, and Claude CLI runs deny them as `Bash(<command>:*)` rules, plus the double- and single-quoted spellings when a path in the command holds a space. For an interpreter helper (`node get-key.mjs`) the denied prefix runs through the script, so agents may still run `node` itself; an interpreter with inline code or no script (`bash -c`, `node -e`) is refused at `--helper` time. An allowed interpreter such as `node -e` can still read the store or run a helper.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`a1f8c38`](https://github.com/en-dash-consulting/n-dx/commit/a1f8c38c9cb36811b1ddf1bc59bb1ad90b328d6a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Credential store review nits: the landing page re-enables Initialize after a failed Google key store; the Claude scrub warning is Claude-only and no longer names GitHub tokens; a refused Windows credential-CLI spawn prints one line; `ndx config credentials --import` without a terminal exits 1 when a different stored key blocks a vendor.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`0e1a76c`](https://github.com/en-dash-consulting/n-dx/commit/0e1a76cec65ce9dc65ec3631ff8a2e5357ac6e30) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Credential store: a live writer's lock is never taken over. The lock and the takeover guard are written to a temp file and hard-linked into place, so neither is ever seen empty, and a writer paused mid-create (sleep, SIGSTOP, swap) or a lagging clock on a network ndx home no longer costs a credential update. The guard records its holder's PID and is reclaimed only when that process is dead, never by age. The 5 s rule now applies only to an empty lock an older version left.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`18f73d1`](https://github.com/en-dash-consulting/n-dx/commit/18f73d1adc74e9270393af01bd8bc08a00d58f31) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Credential store writes work on an ndx home whose volume has no hard links (exFAT, FAT, macOS smbfs). Where linking fails with ENOTSUP, EOPNOTSUPP, ENOSYS, EPERM or EXDEV, the lock and the takeover guard are published as a directory and their filled holder file is renamed in. A lock directory with no holder file yet is always treated as held, never as stale.

- [#942](https://github.com/en-dash-consulting/n-dx/pull/942) [`aa24773`](https://github.com/en-dash-consulting/n-dx/commit/aa24773abcc085275cf75aee2969695500b437cf) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add the per-user credential store, `<ndx home>/credentials.json`:
  `resolveCredential` (environment first, then the store), `setCredential`,
  `unsetCredential` and `credentialStatus`. Writes are atomic, lock against
  other processes, and leave the file owner-only (0600, or an owner-only ACL on
  Windows). The spawnable `dist/cli/credentials.js` stores a value read from
  stdin and never prints one. Vendor keys are not read from the store yet.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`c5c0b9c`](https://github.com/en-dash-consulting/n-dx/commit/c5c0b9cff96aa682dda19250eb1f9a65385ea1e0) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Credential store: taking over a dead writer's lock no longer lets two writers in at once. Concurrent writers could drop an entry. Writers that judge the same lock stale now contend for one guard file, and the winner removes the lock only when it has not changed. An empty lock left by a writer killed mid-create is taken over after 5 s, instead of every later write timing out.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`4e5e18d`](https://github.com/en-dash-consulting/n-dx/commit/4e5e18d93dd694139980d4b3fc0b40c14bd4e014) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx config credentials` and `ndx status` name a credential store n-dx refused to read (readable by other users, invalid JSON, unknown version) and its fix, instead of reporting no key. Warnings the credential CLI prints on a successful write now reach the user, and storing a key into a store others could read warns to rotate the keys it held.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Repository git hooks run again for every commit hench makes — the agent's `git` tool and hench's own lifecycle commits, staging and stashes — as they would for a human commit. They are confined rather than skipped: the `git` tool already runs inside the OS sandbox, so hooks it triggers inherit it; for lifecycle commands, each hook git starts is re-executed inside the sandbox through a generated wrapper (`core.hooksPath`), with read-write access to the project and git directory, read-only access to hench's own state and the operator's local config, and the tool network setting. A hook that needs the network requires `sandbox.network: "allow"`. With the sandbox off or unavailable, hooks run unconfined.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Bound vendor CLI sessions. The Claude CLI now receives `--max-turns` from the resolved turn cap; Codex, which has no turn flag, is capped by counting agent steps from its event stream. A new `guard.sessionTimeout` (default two hours, 0 disables) stops a session's process tree and ends the run with status `timeout`. New `hench.maxCostUsdPerRun` and `hench.maxCostUsdPerDay` caps (off by default) are checked before every vendor spawn against the run ledger, and a run that has reached one stops with `budget_exceeded`; a task's saved `run` block cannot raise them. SIGINT and SIGTERM now stop the vendor CLI in flight and record the run as cancelled, and a second signal terminates it before exiting. Claude tool results are recorded on the run's tool calls, and API-provider runs keep the guard's audit summary and session counters on the run record.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Run the agent's `run_command` and `git` children inside an OS sandbox (Seatbelt on macOS, bubblewrap on Linux): read-write to the project and a private scratch directory, read-only to the toolchain, no access to credential directories or hench's own state, and no network unless allowed. On by default; switched off only from the environment (`NDX_SANDBOX=off`), `.n-dx.local.json` or the user config, never from a tracked file. An autonomous run refuses to start when no backend is usable, unless the operator opted out. Each run prints the posture it runs under.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Run the Claude CLI that `ndx work` drives inside the same OS sandbox as the agent's tool commands: the project read-write except hench's own config, the CLI's own config and login, the n-dx install its MCP servers start from, and no access to the operator's other credential directories. On macOS its network is TCP 443 to any host, the system resolver, loopback (every local TCP port) and Unix sockets inside the project and scratch directories; on Linux bubblewrap cannot filter the network, so the CLI shares the host network unrestricted. Codex keeps its own `--sandbox workspace-write` confinement. Autonomous Claude runs refuse to start unconfined unless the operator opted out.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - `list_directory` and `search_files` now run every entry they visit through the guard's path check, so blocked directories and files are left out of listings and search results rather than only being refused as the top-level argument. The guard baseline's secret-path patterns gain `.n-dx.local.json`, the machine-local override file that holds API keys.

- [#942](https://github.com/en-dash-consulting/n-dx/pull/942) [`2947bf6`](https://github.com/en-dash-consulting/n-dx/commit/2947bf691d9891c3bd7e2f2a2e7098f6fd2681f2) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Jev availability is visible: `ndx status` prints `jev: available (env|file|helper)` or `jev: unavailable`, rex `get_capabilities` and the sourcevision manifest's `lastAnalysis` carry `jev: {available, source}`, never the key. `llm.typesafe.required: true` warns once per process when a Jev-routed call falls back to a text model, and `ndx config credentials.typesafe --test` makes one request and reports ok, rejected or unreachable with the key's fingerprint.
  
  Soft freeze: `llm.typesafe.required` and `--test` are a new `ndx config` key and flag, and `ndx status` gains a `jev` line. rex `get_capabilities` gains an additive `jev` field and the sourcevision manifest's `lastAnalysis` an optional `jev` field, so MCP output grows but no field changes or disappears.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`d64421e`](https://github.com/en-dash-consulting/n-dx/commit/d64421ee2a37c0a5102d62e36c60f944b118b57a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A TypeSafe key held behind a helper command no longer reads as available before the helper has run. `ndx status` shows `jev: unverified (helper, not run; …)` and rex `get_capabilities` reports `jev: { available: null, source: "helper" }`, and neither runs the helper. `manifest.lastAnalysis.jev` records what the run's own helper call gave: `available: false` when it failed, `null` when the run never called it. Manifests written before this still validate.

- [#942](https://github.com/en-dash-consulting/n-dx/pull/942) [`aa502f6`](https://github.com/en-dash-consulting/n-dx/commit/aa502f6a067ba2cb77c8922f875ba01b235e526c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Jev reads its TypeSafe key from the per-user credential store when `TYPESAFE_API_KEY` is not exported, so MCP servers inside a hench run, the hub and a fresh shell find it without the key reaching any child process environment. `resolveJudgmentRoute` now takes `{ env, ndxHome }` options; the new `configuredJudgmentRoute` reports the route config asks for without a key.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Add an OS-level confinement module for agent child processes: backend detection (Seatbelt on macOS, bubblewrap on Linux), profile generation from one policy, and argv wrapping. Not yet wired into hench's spawn paths.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`a3c5b79`](https://github.com/en-dash-consulting/n-dx/commit/a3c5b794609a0801e17abc192c1531399a1bc3dd) Thanks [@endash-shal](https://github.com/endash-shal)! - Tighten the OS sandbox profiles. Confined processes can no longer rewrite the repository's git control files (`.git/config`, `config.worktree`, `commondir`, `hooks/`, `info/attributes`, a linked worktree's `.git` file and common directory) or move the git directory away, so hench's unconfined git cannot be steered into running a program a child configured. A `.n-dx.local.json` the repository commits no longer sets the sandbox mode or network. The macOS vendor profile drops raw UDP 53 for the system resolver's socket, limits Unix sockets to the project and scratch directories, and no longer admits all egress through a local-address rule; every macOS profile allows only named Mach services. Read-only toolchain roots at or above the home directory are dropped, and ndx home (the dashboard token, for the vendor CLI), `.git-credentials`, Cargo credentials, `.codex/auth.json` and `.pypirc` are denied. Under bubblewrap a credential or config file is masked with an empty file instead of a tmpfs, which bwrap refused, failing the spawn; a networked child gets the systemd-resolved directory read-only; and a caller can opt in to placeholders that stop a child creating an absent protected path such as `.ndx/`.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`db72033`](https://github.com/en-dash-consulting/n-dx/commit/db72033f058aac14532464b04e01bc80c07fdc15) Thanks [@endash-shal](https://github.com/endash-shal)! - Refuse a credential write to a machine-local config path git tracks even when nothing is on disk there (a deleted tracked file, a sparse checkout) or only a committed dangling symlink is. The local-config classifier now counts an lstat-visible entry as present, and `isLocalConfigTracked` takes `evenIfAbsent` for writers.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`52d8828`](https://github.com/en-dash-consulting/n-dx/commit/52d8828fb29763f8796e006685332bc88bd8ae8a) Thanks [@endash-shal](https://github.com/endash-shal)! - Credential redaction stays linear on long lines: the assignment-key prefix and the URL scheme are bounded, and an assignment key must have its `=` or `:` within reach, so a 100 KB hyphenated or dotted line is scrubbed in milliseconds instead of tens of seconds. The token list also matches OpenAI's `sk-svcacct-…` and `sk-admin-…` keys (any `sk-` key whose body carries `-` or `_`), Google OAuth client secrets (`GOCSPX-`), Slack app tokens (`xapp-`), Grafana service account tokens (`glsa_`) and PyPI upload tokens (`pypi-`).

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Widen credential redaction: Stripe, SendGrid, Vault, Shopify, Twilio, Discord and Azure client-secret shapes, Slack and Discord webhook URLs, signed-URL query parameters, `Authorization: Token` headers, short Bearer tokens, PGP private key blocks, `Cookie`/`Set-Cookie` headers, `--token`-style flags, bare AWS secret keys beside an access key id, and more assignment keys (`*_PASS`, `PWD`, `AUTH`, `DSN`, `SIG`, `ENCRYPTION_KEY`, `SIGNING_KEY`, …). A password-named key now redacts short and all-digit values. Rules skip spans an earlier rule already replaced, so a URL whose userinfo is a token no longer comes out with a marker inside a marker.

- [#907](https://github.com/en-dash-consulting/n-dx/pull/907) [`91d5b85`](https://github.com/en-dash-consulting/n-dx/commit/91d5b857fd888e1fbf76a6f995aba0662be65493) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The run verdict now reads a vendor failure from the run's error as well as from failure events, so `vendor-transient` fires on default config (the event pipeline is off by default). An auth, rate-limit or transient error counts; an auth failure's action is to re-authenticate the vendor CLI and re-run, not to retry later. `no-changes` now needs the agent to have made a tool call, so a run that dies on its first turn from a vendor or CLI error is no longer told to tighten its done-when. `classifyVendorError` classes a CLI "session limit" message as `rate_limit`.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`c772b48`](https://github.com/en-dash-consulting/n-dx/commit/c772b48ded3518371cf488f2f2c2806ba4bd0c59) Thanks [@endash-shal](https://github.com/endash-shal)! - Strip additional credential variable names from child environments, including PAT, key, password, JWT, DSN, session, webhook and database URL names. Named directory and desktop session plumbing still passes. Tools that require a newly filtered variable must list it in a trusted `hench.guard.env.allow` policy. An exact user deny now takes precedence over plumbing exceptions.
  
  Keep valid user environment denies when a repository policy field is malformed. Refuse credential writes to tracked or unclassifiable local config, warn for other local writes, classify CI's local-config checks through the existing trust classifier, and explain skipped Claude settings when git cannot answer without printing the configured binary.

- [#901](https://github.com/en-dash-consulting/n-dx/pull/901) [`59f8bb5`](https://github.com/en-dash-consulting/n-dx/commit/59f8bb54a2b22d65f854d3fe517969497e74aa50) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Every side effect a Sidecar session can cause now goes through one broker, the new `ndx-sidecar` MCP server, which the dashboard serves at `/api/sidecar/sessions/:id/mcp` while a turn runs. Its tools are `run_command`, `start_work`, `propose_prd_change`, `place_change_card`, `propose_edit`, `github_read`, `draft_github_post`, `migration_decision` and `ledger_append`. Each write tool waits on a permission card: it is announced as a `sidecar:card` WebSocket message, listed at `GET …/cards`, and decided at `POST …/cards/:cardId`. It goes through without a card only when it matches the Sidecar allow-list (`GET`/`DELETE /api/sidecar/allow-list`). Only an exact command and GitHub reads can be allow-listed; work, resets, pushes, edits, PRD writes, placements, migration decisions and posts never can. An approved call is recorded but not carried out yet. The Claude CLI now spawns with `--tools Read,Grep,Glob`, `--setting-sources ""`, the broker as its only MCP server (`--strict-mcp-config`) and `--allowed-tools mcp__ndx-sidecar`, so the operator's own `permissions.allow` rules never decide a call. Codex spawns in a read-only sandbox that never asks for approval. llm-client's `ClaudeTurnFlags` gains `tools` and `settingSources`.

- [#901](https://github.com/en-dash-consulting/n-dx/pull/901) [`6ade936`](https://github.com/en-dash-consulting/n-dx/commit/6ade93699652bcd8b969df739b5cfd290a60dc0e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add the Sidecar drawer behind `web.sidecar`, which stays off by default. With it on, a top-nav Sidecar button (⌘J) docks a resizable drawer beside every page: a transcript that resumes from its cursor after a reload, a composer with Stop, an agent picker fed by `/api/llm/catalog`, and tool calls that expand to their raw input and result.
  
  - Permission cards are decided in order, oldest first, with an orange paused bar while the agent waits, ⌘↵ / ⌘⌫, a deny note sent to the agent, "Always allow" only where a call can be allow-listed, and a command card's effects from the command manifest with layout paths expanded. Ending a session withdraws its waiting cards, drawn as denied with "session ended". A top-nav badge counts waiting cards.
  - The drawer names a missing vendor CLI with its install command, and a signed-out one with its login command, which survives a reload.
  - Sessions take a target and can be renamed or re-lensed through `PATCH /api/sidecar/sessions/:id`; the lens packet now opens a session's first turn as well as a refreshed one. `GET /api/sidecar/lenses` lists each lens and whether it is available.
  - A sessions list shows each session's branch, lens, model, turns, cost and waiting cards, with Resume, Rename and End, for this worktree or all of them.
  - The drawer attaches the current page's item, including a task picked in the Tasks tree, and picks its lens; a lens that is not built yet shows "not available yet" and the session runs General.
  - Each finished turn writes a `sidecar` line, with its lens, to the dashboard usage ledger, and LLM Utilization shows Sidecar spend as its own bucket.
  
  Outside the flag: Claude tool results now reach hench runs as well as the Sidecar. The session driver turns each `tool_result` block on a Claude stream-json `user` line into its own event carrying the call's id, and hench records each result on the call it names without changing turns, completion or token totals. The dashboard's status dock drops the worktrees pill, and the uncommitted-files warning becomes an orange "N uncommitted" chip in the bottom bar that opens the same commit panel.

- [#930](https://github.com/en-dash-consulting/n-dx/pull/930) [`e8abbbd`](https://github.com/en-dash-consulting/n-dx/commit/e8abbbd2175c9bdceb9ca71a5021724a5c6b4093) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A repository's own `.n-dx.json` can no longer turn off the Sidecar's network-read cards. `web.sidecarGithubReads: true` in the shared config (or a committed `.n-dx.local.json`) applies only once the checkout is trusted (`ndx trust accept .`): until then `github_read` raises a card, and neither the Diagnose branch packet nor `GET /api/branch-health` runs gh. The key is a `network-reads` trust finding and is in the trust digest. The user's own `.n-dx.local.json` always applies, and the dashboard now saves the setting there.

- [#901](https://github.com/en-dash-consulting/n-dx/pull/901) [`953ec71`](https://github.com/en-dash-consulting/n-dx/commit/953ec71697c023f82e8625120094788ac1d9c1d0) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A vendor session started without an explicit `env` now gets the parent environment filtered by `resolveVendorCliEnv` (with optional `envPolicy` and `llmConfig`), never the full `process.env`; `addTokenUsage` is exported. The web server gains a Sidecar session registry (not yet routed): sessions keyed by scope and worktree, persisted to `.hench/sidecar/index.json` so they resume by vendor id after a restart, forgetting the id after a 2-hour idle TTL, with JSONL transcripts in a self-ignoring directory.

- [#901](https://github.com/en-dash-consulting/n-dx/pull/901) [`a545c96`](https://github.com/en-dash-consulting/n-dx/commit/a545c96e51ff6dd0200744f45c9ba787f8582d6f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Sidecar turns travel over HTTP: `POST /api/sidecar/sessions/:id/turns` answers `202` once the prompt is in the transcript, each appended frame is announced as a `sidecar:frames` WebSocket message with the session's cursor, and `GET …/frames?after=<cursor>` returns the frames, so a reloaded client resumes from the last cursor it rendered. Sessions can also be listed, created, interrupted and ended. Every `/api/sidecar` route refuses while the new `web.sidecar` feature flag (off by default) is off. A vendor session's turn now carries the whole reply in its assistant and completion events (`parseLine` takes a `textLimit`; hench keeps its 500-character summaries), and an interrupt escalates to a kill after 500 ms, so it stops a turn within 2 s. The process-table scan that finds the CLI's children has its own 1 s budget.

- [#901](https://github.com/en-dash-consulting/n-dx/pull/901) [`f1b41dc`](https://github.com/en-dash-consulting/n-dx/commit/f1b41dc389d50716424882a1c4a034375806ed87) Thanks [@ryrykeith](https://github.com/ryrykeith)! - llm-client gains resumable multi-turn vendor CLI sessions (`startVendorSession`, `resumeVendorSession`: start, sendTurn, interrupt, end and resume on the Claude and Codex CLIs, each turn emitting RuntimeEvents with token usage). The per-vendor resume and fork argv, output parsers and session-id capture moved out of hench's CLI adapters into llm-client's session drivers, which the adapters and the fork strategy now build on; hench's behaviour is unchanged.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`b640e8c`](https://github.com/en-dash-consulting/n-dx/commit/b640e8c1a54a04101455b9fedec4dd9665294c25) Thanks [@endash-shal](https://github.com/endash-shal)! - Repository trust reads the `run` block from every Markdown file under the PRD roots, not only `index.md`, so a run block saved on a leaf task or subtask (`<slug>.md`) moves the digest like one on a folder node.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Repository trust: the digest now covers hench's run posture (`autonomous`, `autoCommit`, `skipFullTestGate`, `apiKeyEnv`, `claudePath`), the project config's `llm.*.cli_path`, `api_endpoint`, `llm.local.host`/`port`, `llm.google.apiKeyEnv` and `web.auth`, the assistants' project files (`.claude/settings.json`, `.claude/hooks/**`, `.codex/config.toml`) and every `run` block saved on a PRD item, each with a warning finding when it widens execution; `secret-paths-unblocked` is a warning. While the checkout is not trusted, `loadLLMConfig` and `loadClaudeConfig` ignore the tracked file's `cli_path`, `api_endpoint`, `apiKeyEnv` and local host (`.n-dx.local.json` still applies), and the API providers resolve their endpoint through one shared helper.

- [#942](https://github.com/en-dash-consulting/n-dx/pull/942) [`fc0e78c`](https://github.com/en-dash-consulting/n-dx/commit/fc0e78cdb4fb656a4c4aa493b38a224447ebb807) Thanks [@ryrykeith](https://github.com/ryrykeith)! - New `llm.<vendor>.auth` setting (`cli`, `api` or `auto`, default `auto`)
  chooses which credential claude, codex and google get. `ndx config
  credentials.claude|codex|google` stores a vendor key in the per-user
  credential store. A stored key is used under `api` (and by google, which has
  no CLI login); under `auto` only a configured or exported key selects the API,
  so storing a key never moves a vendor off its CLI login. `cli` keeps the vendor
  key out of the CLI child. `ndx config credentials [dir]` prints each vendor's
  mode and key source, never a value. hench refuses `provider=api` under `auth
  cli`, or with no key it may use, before the run starts; `ndx work --resolve`
  reports `auth`. A project config's `llm.<vendor>.auth api` applies only once
  the repository is trusted.
  
  Soft freeze: `llm.<vendor>.auth` and `credentials.<vendor>` are new keys, and
  `--resolve` gains a top-level `auth` field. With no stored vendor key and no
  `auth` set, every mode choice and child environment is unchanged. The missing
  API key errors now name `ndx config credentials.<vendor>` and
  `llm.<vendor>.auth`. No MCP tool changes shape.

## 0.10.2

### Patch Changes

- [#931](https://github.com/en-dash-consulting/n-dx/pull/931) [`e147a8f`](https://github.com/en-dash-consulting/n-dx/commit/e147a8fd658bb12dd687592b9d983a88697ebdfc) Thanks [@endash-shal](https://github.com/endash-shal)! - API and local agents edit files without rewriting them whole. hench's tool set for the API, local and Gemini loops gains `edit_file` (replace an exact `old_string` with `new_string`; it must match once unless `replace_all` is set, the error names the count, and CRLF files keep their line endings), and the system prompt tells those agents to use it for existing files. `write_file` now refuses to replace an existing file larger than `hench.guard.writeShrinkMinBytes` (default 1024) with content under `hench.guard.writeShrinkRatio` of its size (default 0.5, 0 disables) unless the call passes `rewrite: true`, and points the model at `edit_file`. Livelock, plan-only and completion checks, run summaries and run events count `edit_file` as a file change. Both keys are documented in `ndx config --help`, offered by `hench config` and the dashboard, and checked by the repository trust review.

- [#931](https://github.com/en-dash-consulting/n-dx/pull/931) [`c5a6067`](https://github.com/en-dash-consulting/n-dx/commit/c5a6067cfe5db0239e428ecb218a0dc8f92c3a98) Thanks [@endash-shal](https://github.com/endash-shal)! - Local-model runs survive a dropped LM Studio connection. A refused or dropped connection to the local server (`fetch failed`, `ECONNREFUSED`, `ECONNRESET`, `UND_ERR_SOCKET`, …) is retried with capped exponential backoff on the provider's blocking and streaming paths and in hench's local tool loop, configured by the new `llm.local.maxRetries` (default 6), `llm.local.retryBaseDelayMs` (default 2000) and `llm.local.retryMaxDelayMs` (default 60000) — about two minutes, long enough for a model reload. When those run out the error is a retryable `ClaudeClientError` with the new reason `"network"`, naming the server, the attempts made and the settings to raise, and hench's local loop retries the turn again on `hench.retry.*` before failing the task. A request that hits `llm.local.timeoutMs` still fails without a retry. The settings are listed and validated by `ndx config`.

- [#931](https://github.com/en-dash-consulting/n-dx/pull/931) [`95875df`](https://github.com/en-dash-consulting/n-dx/commit/95875df8e3ddd5fb6a931df791fa6891c1c0fc07) Thanks [@endash-shal](https://github.com/endash-shal)! - Local-model runs no longer die on a slow turn or a malformed reply. Node's fetch waits at most 300 s for response headers, and LM Studio sends none for a non-streamed completion until generation finishes, so a slow model's turn failed with `UND_ERR_HEADERS_TIMEOUT` whatever `llm.local.timeoutMs` said — and the connection retries then resent the same slow request. Local completions (the provider's blocking path, and hench's local tool loop, context summarizer and verifier) are now requested with `stream: true` and `stream_options.include_usage`, so the headers arrive at once, and the server-sent chunks are assembled back into the non-streamed response — content and reasoning concatenated, tool calls merged by index, the finish reason and the usage chunk — so tool-call parsing and token accounting read the same shape as before. `llm.local.timeoutMs` still bounds the whole request (0 = no limit), and a connection dropped mid-stream is retried like a refused one. No new dependency. A 400/500 from the local server saying the model produced malformed output (LM Studio: "The model produced output that does not match the expected … format", and similar) — or the same error arriving inside the stream as an error event — is now resent up to the new `llm.local.maxFormatRetries` times (default 3; 0 disables), one log line per resend; ordinary 400s such as a context-length error, streamed or not, are not resent. When the resends run out the error says what happened and names the setting. `parseLmStudioError` reads LM Studio's string-valued `error`. `ndx config` validates and documents `llm.local.maxFormatRetries`, and the dashboard's Local server settings gain a Retries row for it and the three connection-retry settings.

## 0.10.1

### Patch Changes

- [#881](https://github.com/en-dash-consulting/n-dx/pull/881) [`3668341`](https://github.com/en-dash-consulting/n-dx/commit/3668341ec83e50ded68f9697fb5880833235d8fc) Thanks [@endash-shal](https://github.com/endash-shal)! - The hub's `/x/<name>/` proxy now keeps the per-user token away from extension sidecars: the `X-Ndx-Token` header, the `ndx_token` cookie and a bearer carrying the token are removed from forwarded HTTP and WebSocket requests, and `X-Ndx-Base-Path: /x/<name>/` is added. The bare `/x/<name>` redirects to `/x/<name>/`. A disabled or unapproved extension answers 404 with the reason, as an unknown one does. `x` is reserved as a project id: the hub refuses to register it, and a repository named `x` gets a hashed id.
  
  The proxy strips the hub token from query parameters as well as headers and cookies, preserves redirects already under the mount, and replaces client-supplied sidecar credentials. Each hub launch uses a separate random NDX_SIDECAR_SECRET checked by the sidecar on HTTP, health and WebSocket requests. Running sidecars revalidate approval, stop on revocation even with open sockets, and exit when the hub lifetime pipe closes. The hub accounts for cold-request disconnects, stopped-instance connections, health-port races and crash backoff.

- [#881](https://github.com/en-dash-consulting/n-dx/pull/881) [`fd0913b`](https://github.com/en-dash-consulting/n-dx/commit/fd0913b4cae9d925f39ed90b9479bdf99b974e1e) Thanks [@endash-shal](https://github.com/endash-shal)! - The hub now runs extension sidecars at `/x/<name>/`. The first request starts the sidecar on an ephemeral loopback port and waits up to 20 s for its `health` path; past that it answers 503 naming the log file under `<ndx home>/ext/<name>/logs/`. A sidecar with no request and no open WebSocket for `idleStopMinutes` is stopped, and `ndx hub stop` stops every one. A crashed sidecar restarts on the next request, backing off after three crashes in five minutes. None starts while available memory is at or below the hub's memory floor. The hub learns how to start each one from the new `ndx extensions sidecar <name> --json`, so discovery, approval and the config check stay in n-dx. `spawnManaged` gains a `logFile` option that appends a child's output to a file.

- [#867](https://github.com/en-dash-consulting/n-dx/pull/867) [`de8bc93`](https://github.com/en-dash-consulting/n-dx/commit/de8bc939849ed25a4376dca29ec18646cc906954) Thanks [@dependabot](https://github.com/apps/dependabot)! - Dependency updates: `@anthropic-ai/sdk` ^0.133.0 → ^0.137.0 (llm-client, hench), `web-tree-sitter` 0.27.0 → 0.27.1 (lang-runtime), and `react` / `react-dom` ^19.3.0 → ^19.3.1 (core, graview-face).

- [#816](https://github.com/en-dash-consulting/n-dx/pull/816) [`c101993`](https://github.com/en-dash-consulting/n-dx/commit/c101993d87650ef58470c03e85584a0ecc3a4481) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Every child process gets the sanitized environment ([#686](https://github.com/en-dash-consulting/n-dx/issues/686), [#635](https://github.com/en-dash-consulting/n-dx/issues/635)).
  
  - A run can no longer leave n-dx's own config files changed, whichever vendor, provider or tool wrote them. `ndx work` snapshots `.n-dx.json`, `.n-dx.local.json`, `.ndx/config.json`, `.ndx/config.local.json`, `.mcp.json`, `.claude/settings.json`, `.claude/settings.local.json` and `.codex/config.toml` before the agent starts. It puts back any that changed after every vendor CLI exits, after every API-loop tool call, and before the test gate. This covers a Codex agent (`codex exec` has no per-path deny), an allowed command such as `node -e` or `npm` under either vendor, and a write under another spelling such as `.N-DX.local.json`. The run fails, and its record (`protectedConfigWrites`) and output name each path and what happened to it, never the content. Don't run `ndx config` or save dashboard settings while `ndx work` is running: an edit made during the run is put back too. The finding says the file changed during the run, without claiming the agent did it, and tells you to save your own change again after the run. A `.claude/`, `.codex/` or `.ndx/` that the agent swapped for a link out of the project is replaced by a directory before anything is put back, so the restore never writes or deletes outside the project, and the run reports the swap as `replaced`. A `.ndx/` created during a run on a legacy-layout project is removed, so the next command reads the same layout and config. A protected directory that cannot be read, such as a link loop, refuses the run at start with a message naming it.
  
  - Commands the repository owns no longer see your credentials. The test gate, post-task tests, `pnpm audit` / `pnpm outdated`, requirement validation commands, the cleanup typecheck, completion validation, rex's `verify_criteria` test command, the pair reviewer's fallback test run and `ndx ci`'s `pnpm docs:build` now run with the same credential filter as the agent's shell (`guard.env`), instead of inheriting the whole parent environment. A `guard.env.allow` entry the repository ships (`.hench/config.json` or the `hench` section of `.n-dx.json`) reaches these commands only while you trust the repository (`ndx trust accept .`). Entries in your git-ignored `.n-dx.local.json` always apply.
  - The cross-vendor pair reviewer's CLI follows the same rule: in an untrusted checkout it keeps the `hench.guard.env.allow` entries in your `.n-dx.local.json` and drops only the repository's, and its warning names only the dropped entries.
  - The same rule now covers the agent's own shell. An untrusted checkout's `guard.env.allow` no longer reaches `run_command`, git or the vendor CLI during `ndx work`; the trust warning says to move a variable your own tests need to `hench.guard.env.allow` in `.n-dx.local.json`, or to run `ndx trust accept .`.
  - Vendor CLI environments keep each vendor mode's credentials from one table. Codex keeps the variable named by the `env_key` of the model provider your own Codex config selects (`$CODEX_HOME/config.toml`, default `~/.codex/config.toml`), so Codex on Azure OpenAI starts with its key; a repository's `.codex/config.toml` and its n-dx config are never read for it. The Gemini CLI on Vertex AI (`GOOGLE_GENAI_USE_VERTEXAI` on) keeps `GOOGLE_API_KEY`, `GOOGLE_APPLICATION_CREDENTIALS`, `GOOGLE_CLOUD_PROJECT` and `GOOGLE_CLOUD_LOCATION`. A mode's names are kept only while that mode is active, and `ndx work` reports by name when an active mode has none of its credentials (for the executor and the pair reviewer alike), without promising a fallback the vendor may not have. Two configurations are not detected yet and still read as mode-off, so their credentials are stripped: the Gemini CLI on Vertex AI selected through `selectedAuthType` in its `settings.json` rather than `GOOGLE_GENAI_USE_VERTEXAI`, and Codex profiles kept in the `--profile` file layout rather than `config.toml`. Until they are covered, list the variables they need in `hench.guard.env.allow` in your `.n-dx.local.json`.
  - A repository cannot choose which variable is sent as an API key, or where it is sent. `api_endpoint` (Claude, Codex, Google, and the legacy `claude` block) and `llm.google.apiKeyEnv` in the shared `.n-dx.json` apply only once you trust the repository; until then they are ignored with a warning, and the trust review lists them. The same fields in your `.n-dx.local.json` always apply, and `ndx config` now writes them there. A repository you trusted before that sets one of them reads as changed and asks again. `llm.google.apiKeyEnv` is now read by every loader, not only the auth preflight. `ndx config --test-connection` follows the same rule, so it no longer sends your Claude API key to an untrusted repository's endpoint. So does the Google auth check in `ndx auth`, `ndx init` and `ndx config llm.vendor google`: an untrusted repository's `apiKeyEnv` no longer picks which variable it sends.
  - A repository cannot choose the vendor CLI binary n-dx runs. `llm.claude.cli_path`, `llm.codex.cli_path` and the legacy `claude.cli_path` in the shared `.n-dx.json` apply only once you trust the repository, for `ndx auth`, `ndx init`, `ndx config llm.vendor`, `ndx work` and the cross-vendor reviewer; until then they are ignored with a warning naming the field, and the trust review lists them. `.n-dx.local.json`, where `ndx config` writes `cli_path`, always applies. A repository you trusted before that sets one reads as changed.
  - Nor can it through hench's `claudePath` or the dashboard's CLI version probe. A `claudePath` other than the bare `claude` in `.hench/config.json` or the `hench` section of `.n-dx.json` is listed by the trust review, including when an override of the wrong type in `.n-dx.json` or a tracked `.n-dx.local.json` sits over it, and `ndx work` spawns it only once you trust the repository; `hench.claudePath` in `.n-dx.local.json` always applies, and `ndx init` (for a discovered install path), `ndx config hench.claudePath`, `hench config claudePath` and the dashboard's "Claude CLI Path" now write it there instead of `.hench/config.json`. A checkout an older `ndx init` wrote such a path into reads as untrusted after upgrade; re-running `ndx init` moves it to `.n-dx.local.json` and the checkout reads as baseline again, however init finds Claude (`CLAUDE_CLI_PATH`, a local `cli.claudePath`, `PATH`) and with `--no-claude`. A `hench.claudePath` already in `.n-dx.local.json` is kept. A `claudePath` that is not a well-known install location was set by hand and stays where it is. The dashboard's model catalog probes the binary runs use (`CLAUDE_CLI_PATH`, then the trust-gated `cli_path`) instead of reading `cli.claudePath` and `llm.codex.cli_path` raw from the project config.
  - Nor can it choose the variable hench's API loop sends as the Anthropic key. An `apiKeyEnv` other than `ANTHROPIC_API_KEY` in `.hench/config.json` or the `hench` section of `.n-dx.json` is listed by the trust review and applies only once you trust the repository; until then `ndx work` sends `ANTHROPIC_API_KEY`. `hench.apiKeyEnv` in `.n-dx.local.json` always applies, and `ndx config hench.apiKeyEnv`, `hench config apiKeyEnv` and the dashboard's "API Key Env Var" now write it there, so setting your own no longer marks the checkout untrusted. A repository you trusted before that sets one reads as changed.
  - Nor through `cli.claudePath`. `ndx init` probes and registers MCP servers with the Claude binary before the trust review, so it reads `cli.claudePath` only from `.n-dx.local.json`, where `ndx config cli.claudePath` now writes it. One in the shared `.n-dx.json` is never run and is listed by the trust review; a repository you trusted before that sets one reads as changed. Move a hand-set shared value to `.n-dx.local.json`; `ndx init` names the field and the move while the shared one is skipped.
  - Vendor CLI checks outside `ndx work` get the same environment as `ndx work`'s vendor CLI, no longer your whole shell. That covers the auth check in `ndx auth`, `ndx init` and `ndx config llm.vendor`, the `cli_path` check in `ndx config --test-connection` and `ndx config llm.codex.cli_path`, and the dashboard's CLI version probe. A credential outside the vendor's mode, such as `GITHUB_TOKEN` or the other vendor's key, no longer reaches the binary. The dashboard's probe also applies your `hench.guard.env.deny`, and when the repository's `hench.guard.env` is malformed, the CLI checks ignore only the malformed field and keep every valid deny list, yours included.
  - Nor through `graview.bin`. `ndx graview check|describe|serve|mcp` spawns a `graview.bin` from the shared `.n-dx.json` (or a committed `.n-dx.local.json`) only once you trust the repository; until then it is ignored with a warning and the next source (`NDX_GRAVIEW_BIN`, `PATH`, the product face, npx) is used. The trust review lists it with the vendor CLI paths. One in your untracked `.n-dx.local.json`, and `NDX_GRAVIEW_BIN`, always apply. A repository you trusted before that sets one reads as changed.
  - Nor through its own `node_modules`. When nothing else provides graview, `ndx graview` falls back to `npx -y graview@<pinned>`. That now runs in a directory n-dx owns under the ndx home rather than the project root, so a `graview` the repository installs in `node_modules` is never run, and the repository's `.npmrc` is never read.
  - Nor through `graview.app`. `ndx graview serve` runs the product face a shared `.n-dx.json` (or a committed `.n-dx.local.json`) names only once you trust the repository; until then it is ignored with a warning and the installed `@n-dx/graview-face` is used. The trust review lists it with the vendor CLI paths. One in your untracked `.n-dx.local.json` always applies. A repository you trusted before that sets one reads as changed.
  - `ndx graview` no longer hands your shell's credentials to graview. A graview from `PATH` or the product face, the `npx -y graview@<pinned>` fallback (a binary fetched from the registry) and the product face's server get the same filtered environment as repository commands, instead of the whole parent environment. `PATH`, `HOME` and npm's own config still reach them; npm auth tokens do not.
  - A `guard.env.deny` in `.hench/config.json` now reaches repository commands when the `hench` section of `.n-dx.json` also carries a `guard`. The trust review merged the two `guard` objects shallowly, so a project-config `guard` without `env` dropped the deny entry; it now deep-merges them as hench and `ndx config` do. A trusted repository whose two files both carry a `guard` may read as changed once and ask again.
  - A `.n-dx.local.json` the repository commits is no longer read as yours. Every gate that applied the local file regardless of trust (the agent's shell and repository commands' `guard.env.allow`, the pair reviewer's CLI environment, `cli_path`, `api_endpoint`, `apiKeyEnv`, `hench.claudePath`) now asks git whether the file is tracked. A tracked one is repository config: the trust review lists it (`local-config-tracked`) with what it sets, and none of it applies until you run `ndx trust accept .`; `ndx init` never probes a `cli.claudePath` from it. An untracked file keeps applying everywhere, and in a checkout that is not a git repository nothing is tracked, so the file applies as before. Inside a git checkout where git cannot answer (`detected dubious ownership`, git missing, a corrupt index), the file counts as tracked and waits for `ndx trust accept .`. A file committed under a case variant (`.N-DX.local.json` on macOS or Windows), or reached through a symlink the repository commits (a symlinked `.ndx`, or a local file linking to a committed one), counts as tracked too, and `ndx init` asks the same check through `hench trust status`. So does a local config inside a submodule (a `.ndx` submodule's `config.local.json`, delivered by `git clone --recursive`) or any other nested git work tree, which git in the superproject cannot see; its finding names that directory and gives no `git rm --cached` advice. The finding and its `git rm --cached` advice name the paths git tracks (the case variant as committed, or the symlink and its target), so the advice matches.

- [#816](https://github.com/en-dash-consulting/n-dx/pull/816) [`916ed4e`](https://github.com/en-dash-consulting/n-dx/commit/916ed4e7925e23a5f0bd2c059340f733f0a975ab) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Repository trust can no longer be steered by the repository ([#686](https://github.com/en-dash-consulting/n-dx/issues/686)).
  
  - The guard baseline comes from marker files (`go.mod`, `Package.swift`, an Xcode project), not from the `language` the repository declares. A JS/TS checkout declaring `swift` no longer gets `xcodebuild` and `xcrun` without trust: it reports a `language-mismatch` warning, needs `ndx trust accept .`, and hench clamps it to the JS/TS baseline until then.
  - Every guard baseline blocks every ecosystem's dependency directories at any depth (`**/node_modules/**`, `**/vendor/**`, `**/.build/**`, `**/DerivedData/**`, `**/Pods/**`, `**/Carthage/**`); only the allowed commands depend on the language. A marker file such as a zero-byte `Package.swift`, or a polyglot checkout's root `go.mod`, can no longer drop `node_modules` from an untrusted checkout's clamp, and the clamp keeps the agent out of `web/node_modules/` or a workspace package's `node_modules/` as well as the root's. New hench defaults block all of them; existing configs, including root-only `node_modules/**`, still read as baseline, and hench widens such a root-only entry to any depth when it runs an untrusted checkout.
  - A repository guard that drops its own ecosystem's dependency directory (`node_modules/**` in a JS/TS checkout, `vendor/**` in Go, the Swift set in Swift) now raises a `dependency-paths-removed` warning, so the checkout needs `ndx trust accept .` and is clamped until then. Before, such a guard read as baseline and was never clamped.
  - `verify_criteria` runs a repository's test command only once the user has accepted this exact execution config with `ndx trust accept .`. Before, a plain command such as `pnpm test` ran on any checkout that was otherwise at the defaults. The command rex actually runs is what the trust digest covers, including a `rex.test` override in the project config; a non-string `test` never runs. Soft freeze: `verify_criteria` keeps its result shape, but `runTests: true` is now refused, with the existing `testsSkipped` note and `trust` field, on a checkout that has a test command and no matching trust record.
  - The commands hench's test gate runs — `hench.testGate.command`, `hench.testGate.rerunCommand` and `hench.fullTestCommand`, from `.hench/config.json` or the project config — are reviewed like `rex.test`: each is a `test-command` finding (a warning when it chains or fetches) and is in the trust digest, so swapping one after `ndx trust accept .` reads as `changed`. An invalid-typed override cannot hide the value beneath it. While a checkout is untrusted or changed, hench withholds these commands and the gate auto-detects one instead. Checkouts that set none keep their digest.
  - `rex verify` applies the same rule. It still runs tests unless `--dry-run`, but a repository's test command runs only after `ndx trust accept .`; until then it prints the mapping, says to accept, and exits 1, so a CI step with no trust record fails rather than passing without running tests. `--format=json` carries the same `testsSkipped` and `trust` fields as `verify_criteria`.
  - `ndx trust accept .` on a checkout whose only deviation is a test command names the command and says verify_criteria and `rex verify` can now run it, instead of "Nothing to trust".
  - `ndx trust .` on such a checkout says whether its test command is accepted, naming the accept command until it is, instead of "nothing to trust". `ndx init` prints that full report too rather than its one-line baseline summary.
  - Trust output escapes terminal control characters from repository values. `ndx trust .`, `ndx trust accept .` and the run-time trust warning show ESC, CR, other C0/C1 controls and bidi overrides as `\xNN` / `\uNNNN`, so a test command, allowed command or MCP server entry cannot erase or rewrite the line the user is reviewing. Finding `message` strings carry the escaped form; `values`, the evaluated config and the trust digest keep the raw values.
  - The trust review reads the project config's `hench` section the way hench does: deep-merged over `.hench/config.json`, with a field of the wrong type falling back to the layer below. Before, an override such as `"allowedCommands": 0` read as an empty allowlist in the review while hench ran the wide `.hench/config.json` guard beneath it, so the checkout read as baseline and was never clamped, and a later change to `.hench/config.json` did not move the trust digest. hench now also reverts an invalid `.n-dx.local.json` field to the `.n-dx.json` value beneath it rather than to `.hench/config.json`.
  - The agent can no longer write n-dx's own config files. hench's guard refuses `.n-dx.json`, `.n-dx.local.json`, `.ndx/config.json`, `.ndx/config.local.json`, `.mcp.json`, `.claude/**` and `.codex/**` whatever the configured guard says, trusted or not, and every guard baseline lists them (`NDX_CONFIG_BLOCKED_PATHS`). Blocked paths now match regardless of case, so `.N-DX.local.json` or `.ENV` no longer reaches the blocked file on macOS or Windows. Under `provider=cli` the Claude CLI is spawned with `--disallowed-tools` `Edit(...)` rules for the same paths. Before, PRD content or a README could steer the agent into writing `.n-dx.local.json` with `hench.guard.env.allow: ["*"]`, a `cli_path` or an endpoint, which applied with no trust review because that file is read as the user's own.

## 0.10.0

### Patch Changes

- [#846](https://github.com/en-dash-consulting/n-dx/pull/846) [`6144a9c`](https://github.com/en-dash-consulting/n-dx/commit/6144a9cd36eb62a872b0578dda68016c01f314e9) Thanks [@endash-shal](https://github.com/endash-shal)! - A wrong Gemini API key is now an authentication failure. Google answers a bad key with HTTP 400 (not 401) and a body carrying the `API_KEY_INVALID` reason; the Google provider routed only 401 and 403 to the auth classifier, so a mistyped `GEMINI_API_KEY` surfaced as a generic failure. `complete()`, `stream()` and `generateContentWithTools()` now throw an `AuthFailureError` with the re-authentication guidance for that 400, `validateAuth()` answers `false` for it, and the shared auth signature recognises `API_KEY_INVALID`, so hench's auth halt sees it too. A 400 that does not name the key is still a non-auth failure.
  
  `AuthFailureError.authReason` for a plain-text auth error is now a normalized reason — `invalid API key`, `token expired`, `not logged in`, `401 Unauthorized`, `403 Forbidden`, `unauthorized` or `authentication failed` — instead of the raw message echoed back; the provider detail is taken as the reason only when it was built from a JSON error body, where the extracted `error.message` is kept as before. The user-facing `message` is unchanged.

- [#846](https://github.com/en-dash-consulting/n-dx/pull/846) [`4443ec0`](https://github.com/en-dash-consulting/n-dx/commit/4443ec08e1432dd0648c5e1c8f972408d3bff5c9) Thanks [@endash-shal](https://github.com/endash-shal)! - The LLM error classifier no longer takes cubic time deciding whether a long provider error body is an authentication failure, and `parseLmStudioError` no longer takes cubic time on a long LM Studio body that repeats "model not". The auth signatures read the first 4 KB of the message and allow at most 80 characters between the words of a phrase; the model-not-loaded signature allows 200. A JSON body longer than the window still yields its `error.message`. Finding the `[ndx-debug:<path>]` sentinel no longer takes quadratic time on a message full of unclosed openings. Results are otherwise unchanged.

- [#846](https://github.com/en-dash-consulting/n-dx/pull/846) [`166e33f`](https://github.com/en-dash-consulting/n-dx/commit/166e33fc06eee3b00482fa5283eb0e3731af6efe) Thanks [@endash-shal](https://github.com/endash-shal)! - One host and port shape rule for the local LLM endpoint. `@n-dx/llm-client` exports `isPlausibleLlmHost`, `isValidPort` and `describeLocalEndpointProblem`, and the local inference provider refuses a saved `llm.local.host` or `llm.local.port` that fails them before building its URL — a hand-edited `.n-dx.json` used to reach `fetch` unchecked. The dashboard imports the rule instead of carrying a copy, and reports a saved port written as a string as invalid rather than silently probing 1234. `ndx config llm.local.host` (and `llm.local.verifier.host`) refuses a host carrying a path, credentials, a second port or whitespace, and accepts `localhost`, `127.1`, `[::1]` and a LAN name — `127.1` was previously coerced to a number and refused. A parity test holds core's inline copy equal to llm-client's.

- [#749](https://github.com/en-dash-consulting/n-dx/pull/749) [`2b00932`](https://github.com/en-dash-consulting/n-dx/commit/2b00932c9219ba7eb18f446493e2549170aafe48) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx migrate --plan` shows the preflight banner and a run summary that lists the `--out` plan as written and says model calls are not counted. `llm.routes` for `prd.migrate.judge` (or `*`) turns the Jev review off.
  
  Adds a config key under the soft freeze: `llm.routes` accepts `prd.migrate.judge` (the migration's Jev review), and a route to a tier turns that review off. `ndx migrate --plan` prints the preflight banner and run summary. No flag or MCP tool changes shape.
  
  On Windows, the guard that keeps `rex export`, `rex migrate-plan --out`/`--summary` and `rex tree-diff` from writing inside the rex directory now sees through 8.3 short-name aliases such as `RUNNER~1`. It resolved paths with `fs.realpathSync`, which leaves short names unexpanded, so a project or output path written in short form slipped past the check. It now uses `realpathSync.native`; macOS and Linux behave as before.
  
  Fixes a CLI guard under the soft freeze (Windows only): the same commands refuse a path they already meant to refuse. No flag or MCP tool changes shape.

- [#846](https://github.com/en-dash-consulting/n-dx/pull/846) [`2471bd7`](https://github.com/en-dash-consulting/n-dx/commit/2471bd7263746886671f0c29cb8abe94bf28b8c1) Thanks [@endash-shal](https://github.com/endash-shal)! - The Windows spawn guard now refuses what cmd.exe would actually expand. [#790](https://github.com/en-dash-consulting/n-dx/issues/790) refused a `%NAME%` token only when `NAME` was in the environment, but cmd.exe also expands variables it computes itself (`%CD%`, `%RANDOM%`, `%CMDCMDLINE%`, the undocumented `%__APPDIR__%` and `%__CD__%`, …) and reads the name before a `:~` or `:a=b` modifier, so `%CMDCMDLINE:~-1%` slipped through and expanded to a bare `"` that ended the argument. A token carrying a line break is refused too, since cmd.exe silently drops everything after it. Every cmd.exe invocation passes `/v:off`, and sourcevision's `execFileSyncCli` is llm-client's, so there is one recipe. Those sourcevision spawns (`rex tree`, `ps`) now appear in `claude_commands.log` like every other spawn through these helpers.

- [#839](https://github.com/en-dash-consulting/n-dx/pull/839) [`0e03074`](https://github.com/en-dash-consulting/n-dx/commit/0e0307419bbbf9a6a8a0222908f523ebdfac06ea) Thanks [@endash-shal](https://github.com/endash-shal)! - Windows: no more console windows from n-dx's child processes. `exec()` and `spawnCli` in llm-client gain a `windowsHide` option that defaults to true, and every other production spawn in the monorepo passes it; a new root policy test (`windows-hide-policy`) fails any spawn that does not. The vendor-CLI log `claude_commands.log` is now gitignored by `ndx init` and discounted by hench's uncommitted-work gate, so a fresh project's first agent run no longer refuses completion over it. The Overview page's isometric hero shows its Options button again.

## 0.9.1

### Patch Changes

- [#616](https://github.com/en-dash-consulting/n-dx/pull/616) [`02aa8af`](https://github.com/en-dash-consulting/n-dx/commit/02aa8afe08842e6d56b65f52d3364007485b72c2) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The v2 agent brief is built from the change and the product nodes it affects. `buildChangeBrief` renders the work, the change's intent and amendments (proposed text included), each amended or touched capability with its own and inherited capability criteria, requirements, health and whether its spec was reviewed, the constraints that bind them, depends-on neighbours one hop out, where the capabilities live in code, the last three changes to those nodes, and the project's commands, workflow and log.
  
  One measured 4,000-token budget covers the whole brief. Sections are admitted capabilities-and-constraints first; a list that does not fit is trimmed in place — falling back to a compact form that still names every capability — rather than dropped, and every trim says what it left out. Nothing takes a vendor or model, and the sectioned and flat renders are byte-identical, so a CLI run and an API run send the same brief.
  
  `@n-dx/llm-client` exports `estimateTokens` and `CHARS_PER_TOKEN`, the model-independent half of `budgetPreflight`, so a caller sizing text against its own budget needs no model id.
  
  The two sections the budget never trims, `task` and `change`, bound every free-text field and every list they render — description, failure reason, done-when criteria, tags, blockers, an amendment's summary, proposed text and criteria, and the touched-without-amending list. An unbounded one would not have made the brief long, it would have made the brief exceed its budget and drop the capabilities section the budget exists to protect.

- [#675](https://github.com/en-dash-consulting/n-dx/pull/675) [`0fa0251`](https://github.com/en-dash-consulting/n-dx/commit/0fa0251bb16de71d69aabbe9243a86bf2325dadb) Thanks [@endash-shal](https://github.com/endash-shal)! - Bitbucket and Atlassian credentials are redacted in full, not up to their
  first `-`, `_`, `+` or `/`.
  
  The four Atlassian patterns in `redact.ts` were written from memory with no
  network access, and their body character classes were too narrow. A body
  character outside the class ends the match, so the prefix was replaced and
  everything after that character stayed in the run record in plain text — the
  worst shape a redaction bug can take, because the output looks redacted.
  
  Each class is now taken from a published detector ruleset, cited in the code:
  
  - `ATBB` (Bitbucket Cloud app password) — trufflehog's
    `bitbucketapppassword` detector, whose own fixture `ATBBa9iO-tyg7u_op`
    carries both `-` and `_`. The length floor also came down: real app
    passwords are far shorter than the previous 20-character body minimum, so
    one was not matched at all.
  - `ATATT` / `ATCTT` — gitleaks' `atlassian-api-token` and trufflehog's
    `atlassian/v2`. Both show `+` and `/` in the body; neither was in the class.
  - `BBDC-` (Bitbucket Data Center, prefixed since Data Center 8) — the body is
    plain base64, so `+`, `/` and `=` belong in it.
  
  The unit-test fixtures were runs of a single repeated letter built to clear
  each regex's own floor, so they could only ever confirm the regex against
  itself. They now carry the documented body characters, and a new test checks
  the *suffix* after each one rather than the whole token — the old assertion
  (`not.toContain(secret)`) passed even when half the credential survived.

- [#675](https://github.com/en-dash-consulting/n-dx/pull/675) [`1923d4d`](https://github.com/en-dash-consulting/n-dx/commit/1923d4d06a947f1d6b296acbf7418e694c304cad) Thanks [@endash-shal](https://github.com/endash-shal)! - Claude Code CLI runs now honour `llm.effort`, passing it as `--effort <level>`.
  
  The Messages API paths have sent `llm.effort` as `output_config.effort` since
  the effort work landed, but CLI runs dropped it: the llm-client CLI provider
  ignored `CompletionRequest.effort` and hench's CLI agent loop passed no
  `--effort` at all. A project that set `llm.effort` got it on API runs and
  silently not on CLI runs.
  
  Both now resolve through `resolveClaudeCliEffort`, which shares the API path's
  validation — an unknown level or a model that does not accept effort is
  dropped with the same warning — and stops before its per-model default.
  `CLAUDE_DEFAULT_EFFORT` exists to hold the API's heavy tier at the depth it
  had before Opus 5.5 lowered its own API default; Claude Code picks its own
  default per model, so sending ours unasked would override that choice on every
  run nobody configured. With no rule matched the flag is omitted and the CLI
  decides.
  
  `agent/lifecycle/api-effort.ts` is now `agent-effort.ts`, since it serves both
  of hench's loops.

- [#809](https://github.com/en-dash-consulting/n-dx/pull/809) [`cb236e9`](https://github.com/en-dash-consulting/n-dx/commit/cb236e93e169b0f10301f47ffa26e0bf681c9259) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Update `@anthropic-ai/sdk` to 0.133 (hench, llm-client) and `zod` to 4.6.7 (hench, rex, sourcevision, web). Both are additive releases with no change to n-dx behaviour.

- [#627](https://github.com/en-dash-consulting/n-dx/pull/627) [`8507518`](https://github.com/en-dash-consulting/n-dx/commit/8507518864af56e93cf8a6c2aad6c3bb9a9236a1) Thanks [@dependabot](https://github.com/apps/dependabot)! - Dev dependencies bumped, including vitest 5. No runtime change: the published packages ship the same code, and the one test that vitest 5 rejected (a `vi.mock` written inside a test body) now declares its mock at module scope.

- [#787](https://github.com/en-dash-consulting/n-dx/pull/787) [`d7c49c3`](https://github.com/en-dash-consulting/n-dx/commit/d7c49c3927f08f5743f43274034dee29f6843ecb) Thanks [@endash-shal](https://github.com/endash-shal)! - Fail-forward mode: a settings toggle that commits work as it happens instead of letting it pile up uncommitted.
  
  With it on, an autonomous loop that finds work left in the tree after an iteration commits it and carries on, rather than refusing to continue — so an interrupted loop still leaves each finished iteration committed. Settings changes commit too, including ones made from the pre-run menu, which writes the same file through the same handler as the settings page. `--allow-dirty` suppresses it: the operator asked for their tree to be left alone.
  
  Every commit it makes is scoped to the paths that step touched and uses a constant message for its kind. Work that belongs to the operator is refused outright rather than committed: anything already staged (including a `git add -p` hunk selection), and anything at all while a merge, rebase, cherry-pick or revert is in progress — `git add` on a conflicted path marks it resolved, and mid-rebase the commit then succeeds with the conflict markers in it. A failed commit unstages whatever it had staged, so it leaves the index as it found it. It also refuses to commit a config that carries a credential. Commits carry the usual `N-DX` trailers. Nothing is ever pushed. Off by default, and with it off behaviour is unchanged.
  
  The toggle is read through `isFailForwardEnabled` in `@n-dx/llm-client` rather than from the dashboard's feature registry, because `ndx work` and the hench run loop are separate processes that never reach the web server — two readers of one toggle would have drifted. The value is re-read at each decision point, so turning it off mid-run is obeyed at the next boundary rather than after a restart.
  
  The toggle also carries an info control on the settings page explaining what is committed and when; `FeatureDefinition` gains an optional `details` field for toggles whose effects reach outside the dashboard.

- [#647](https://github.com/en-dash-consulting/n-dx/pull/647) [`2cd2e40`](https://github.com/en-dash-consulting/n-dx/commit/2cd2e40b5927eb23a9633aaddc37bbce559c3101) Thanks [@dnaniel](https://github.com/dnaniel)! - New package `@n-dx/graview`: a read-only projection of an n-dx project into [Graview](https://graview.dev). `ndx graview emit .` writes a `graview-document` declaration (the kinds area, capability, constraint, change, task, release, zone, component, run and commit, with every stored and derived rex relation as a typed edge, five titled lenses and two rules) and a `{nodes, edges}` seed snapshot built from the rex PRD model, sourcevision's zones and components, and hench's run records. `ndx graview check|describe|serve|mcp .` re-emit and spawn the `graview` CLI on the files, so the graph is never older than the tree on disk; `serve` is the store's HTTP and live WebSocket wire that a Graview face connects to, and `mcp` is read-only.
  
  No n-dx package depends on `@graview/*`: the binary is a peer tool resolved from `graview.bin` in the project config, `NDX_GRAVIEW_BIN`, PATH, the installed product face's own `graview`, then `npx -y graview@0.1.20`. Output lands under the layout's new `graviewDir` (`.ndx/graview` or `.graview`), which `ndx init` now gitignores; nothing is written under the rex, sourcevision or hench directories, and the N-DX-Item trailer cache `computeRealizedBy` keeps goes under the graview dir too. File nodes are opt-in (`--files`).
  
  Commits and releases come from git for every tree, v1 included: each commit on main whose `N-DX-Item` trailer names a change or task is a `commit` node (subject, author, date) that `landedFor` it, and a finished change with no stamped `shippedIn` ships with the first release tag containing its landing, so each `release` is dated by its tag and counts what it shipped. The caches go under the graview dir.
  
  A v1 tree projects the product layer rex's migration plan proposes (the plan's rules stage, pure and deterministic): an epic is an area, a feature with completed work a capability with a template statement, a constraint-shaped feature a constraint, the work under them changes placed on them, the rest in the Inbox. Every product node from the plan says `proposed`, and `graview.proposeProductLayer: false` projects the tree as changes only.

- [#623](https://github.com/en-dash-consulting/n-dx/pull/623) [`090e111`](https://github.com/en-dash-consulting/n-dx/commit/090e111efc45edac8a0bcdf420fd55b2baabc117) Thanks [@mikemikimike](https://github.com/mikemikimike)! - Filter credential-shaped environment variables before launching vendor CLIs,
  including retries and cross-vendor reviewers, while retaining the active
  vendor's authentication, including Claude's active Bedrock and Vertex modes.
  An explicit `hench.guard.env.allow` entry permits the matching variables to
  reach hench runs and the cross-vendor reviewer; projects that need additional
  credentials for tests or MCP servers must opt in there. One-shot completions
  from rex, sourcevision and the dashboard always use the default filter.

- [#662](https://github.com/en-dash-consulting/n-dx/pull/662) [`0562de4`](https://github.com/en-dash-consulting/n-dx/commit/0562de42cb52dda567b9b1358d987e380519b51a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `POST /api/llm/config/preview` resolves unsaved edits without writing them. It
  takes `PUT /api/llm/config`'s body, plus an optional `provider` (the field the
  page saves through `/api/hench/config`), and returns `effective`,
  `effectiveProblems`, `tiers`, `failover` and `review` for the saved config with
  those edits applied in memory. Refused edits come back in `editProblems`
  instead of failing the request. `GET` and the preview now share one resolver;
  `@n-dx/llm-client` exports `parseLLMConfig`, the in-memory half of
  `loadLLMConfig`.

- [#616](https://github.com/en-dash-consulting/n-dx/pull/616) [`65731af`](https://github.com/en-dash-consulting/n-dx/commit/65731afcf429ea011d2bb1ee4e5f537a6739b0e4) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The v2 migration plan can have Jev review it. Review runs when `rex.placement.models` is `jev` or `both`, or the `jevReview` option is set, and needs a TypeSafe key. Without a key the pass is skipped with one warning. Each item gets one Jev request (task class `prd.migrate.judge`) that batches its questions: a held item's kind and placement, whether an area's title names a job a user does, whether each criterion states product behaviour, and whether each linked test exercises its criterion. Each judged entry records its lowest confidence. The plan summary gains a review queue (held items first, then entries by ascending confidence) and counts of what Jev flagged and dropped. A test link Jev judges irrelevant is dropped only under `autoAccept: confident`. Otherwise it is flagged. A different kind or a process criterion is flagged, never applied. After Jev drops a link, review is re-checked against the approved spec hash, as after any redraft. Migrations may define `summarize`, which rebuilds the summary after every pass.

- [#627](https://github.com/en-dash-consulting/n-dx/pull/627) [`00e7462`](https://github.com/en-dash-consulting/n-dx/commit/00e74627b65fe3bcc453d4330ef5d9969b82d177) Thanks [@dependabot](https://github.com/apps/dependabot)! - Production dependencies bumped: zod 4, ink 8, react 19.3, @anthropic-ai/sdk 0.131, @modelcontextprotocol/sdk 1.32.1 and pdfkit 0.20. TypeScript stays on 6.x because sourcevision parses source with its compiler API, which TypeScript 7 does not ship, and preact stays on 10.x until its web test and leave-guard changes are worked through. Schemas move to zod 4's two-argument `z.record`; reserved and loosely-typed state keys are declared optional, since zod 4 no longer treats a missing `z.unknown()` key as optional; and the SDLC evidence list keeps its at-least-one rule as a tuple so it still infers the non-empty type.

- [#694](https://github.com/en-dash-consulting/n-dx/pull/694) [`8228a7e`](https://github.com/en-dash-consulting/n-dx/commit/8228a7eb48c34ea6eb394a1b56d2736c7e759553) Thanks [@endash-shal](https://github.com/endash-shal)! - Test-only: each package's vitest config splits its files into a shared-worker project and an isolated one for files that mock modules or globals, through `tests/vitest-isolation.mjs`. Same tests, less per-file worker and module-graph cost. No production code changed.

- [#694](https://github.com/en-dash-consulting/n-dx/pull/694) [`173f13e`](https://github.com/en-dash-consulting/n-dx/commit/173f13e17743c32f839c1619fc221e7d8c584148) Thanks [@endash-shal](https://github.com/endash-shal)! - Test-only: vitest keeps console output for failing tests and drops it for passing ones (`silent: "passed-only"`). A green run of the monorepo no longer prints thousands of lines of task briefs, init summaries and fixture warnings. No production code changed.

- [#675](https://github.com/en-dash-consulting/n-dx/pull/675) [`7a6eeab`](https://github.com/en-dash-consulting/n-dx/commit/7a6eeabfe2a97d511ebbc980f0e1155134e88d48) Thanks [@endash-shal](https://github.com/endash-shal)! - Count each assistant message's tokens once, and price a task's runs in the dashboard.
  
  Claude's `--output-format stream-json` emits one `assistant` line per *content block*, not per message, and every line repeats the finished message in full — `usage` included. A turn that writes a sentence and calls three tools arrives as four lines carrying one turn's tokens four times. Claude Code's session transcripts have the same shape. Both of hench's live ingestion paths summed line by line, so every run's totals were multiplied by the turn's average block count: on a measured session, 234 usage-bearing lines carrying 57 distinct messages, a 4.27x over-count that recorded 23.5M cache-read tokens against the 5.5M actually read.
  
  `UsageMessageFilter` in `@n-dx/llm-client` holds the identity rule — the first sighting of a `message.id` counts, later ones do not. It is applied in `cli-loop`'s token extraction (both the event-pipeline and legacy paths) and in the transcript reader behind `hench record`. Repeats are flagged rather than dropped in the transcript, because cursors and marks address positions by the per-line uuid; removing lines would move every boundary and invalidate every cursor file on disk. Usage carrying no message id is still counted — a vendor that stamps none would otherwise lose its tokens entirely.
  
  The dashboard then had a second problem: it led with a single token total that counted cache reads alongside everything else. Cache reads bill at roughly a tenth of the input rate and outnumber the other three classes by an order of magnitude, so the figure read as tens of millions for work that cost a few dollars. The per-task aggregator now keeps the four billed classes apart instead of collapsing them to one number, and prices each run at the model that run recorded — one task's Haiku and Opus runs are no longer billed at a single blended rate. Cost rolls up through the PRD tree alongside tokens, and the tree's usage column leads with it; the token accounting moves to the cell tooltip, which reports newly-processed tokens and cache reads separately so the price and the token count can be reconciled.
  
  Two errors in the price table itself turned up on the way. `claude-sonnet-5` was priced at $3/$15 — the rates of the Sonnet 4.6 it replaced — overstating every Sonnet 5 figure by 50%; it is the toolkit's standard tier *and* the fallback every unrecognised model is priced at, so the error reached far more surfaces than the runs that named it. And `claude-fable-5-1` was absent, so a Fable 5.1 run silently priced at the Sonnet fallback; its cache-read rate is $0.25/MTok rather than the 0.1x the other Claude rows follow.
  
  Runs already recorded keep the totals they were written with — the run files do not retain message ids, so the over-count cannot be undone after the fact. Runs recorded from here on are correct.

- [#625](https://github.com/en-dash-consulting/n-dx/pull/625) [`e41d31f`](https://github.com/en-dash-consulting/n-dx/commit/e41d31fff91f9599ffc1e85d38cf1fad8da9e162) Thanks [@endash-shal](https://github.com/endash-shal)! - Repository trust now covers `guard.env.allow`. A tracked `.hench/config.json`
  (or a `.n-dx.json` hench override) that passes credential-shaped environment
  variables through to the agent's processes changes the trust digest and raises
  an `env-allow-added` warning in the trust review, instead of taking effect
  unseen on an already-trusted checkout. `guard.env.deny` is not collected — it
  can only remove variables, so it never widens what the agent can read.
  
  A repository that ships no `guard.env.allow` keeps the digest it already had,
  so the upgrade does not re-open trust on checkouts the user has approved.

- [#658](https://github.com/en-dash-consulting/n-dx/pull/658) [`c357d36`](https://github.com/en-dash-consulting/n-dx/commit/c357d364ff0609368c12f8a797e468960fed53f6) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Follow-ups to the vendor CLI credential filter:
  
  - Claude on Bedrock keeps its role and container credentials: the IRSA names
    (`AWS_WEB_IDENTITY_TOKEN_FILE`, `AWS_ROLE_ARN`, `AWS_ROLE_SESSION_NAME`), the
    ECS/Fargate `AWS_CONTAINER_*` names and `AWS_CA_BUNDLE` reach the CLI when
    `CLAUDE_CODE_USE_BEDROCK` is on, and are stripped when it is off. When Bedrock
    or Vertex mode is on and none of its credential variables are set, `ndx work`
    says so once, by name only.
  - The cross-vendor reviewer falls back to the shell test command when its
    environment cannot be resolved (for example, an unreadable config), instead of
    failing the review.
  - The reviewer's shell test command no longer inherits the raw environment. It
    gets the project's `hench.guard.env` policy, without the reviewer vendor's
    authentication variables. If that policy cannot be loaded, the default filter
    applies and the review banner says so.
  - `ndx start --open` on Windows opens the dashboard without `cmd.exe`, so a
    `%NAME%`-shaped sequence in the URL's token or project id is no longer
    expanded.

- [#790](https://github.com/en-dash-consulting/n-dx/pull/790) [`6f9db39`](https://github.com/en-dash-consulting/n-dx/commit/6f9db391476e7a2afff41389cb7f6d6dd85f6fa1) Thanks [@endash-shal](https://github.com/endash-shal)! - The Windows CLI spawn now refuses a command line that `cmd.exe` would rewrite before running it.
  
  `quoteWindowsToken` neutralises every `cmd.exe` metacharacter except one, and said so in its own comment: `%VAR%` is expanded *inside* double quotes, and the substituted text is then parsed as part of the command line. An expanded value holding a double quote therefore ends the argument early, and an `&` after it starts a second command. `cmd.exe` offers no escape for `%` outside a batch file, so quoting cannot close this — the limitation was written down as a caller contract instead, with nothing enforcing it.
  
  `spawnCli`, and the `spawnCli`/`execFileSyncCli` twins in `@n-dx/core`, now check the tokens against the environment they are about to pass and throw rather than spawn. The check is deliberately narrow: `cmd.exe` expands only a name it can resolve and leaves anything else literal, so a path that merely contains a percent sign (`C:\Users\100%cool\bin`) still spawns, and so does one naming a variable that is not set. Only a token that would actually be rewritten is refused, and no CLI the toolkit spawns passes one. Matching is case-insensitive, as Windows environment lookup is.
  
  POSIX spawns are unaffected — they never go through `cmd.exe`.

## 0.9.0

### Patch Changes

- [#588](https://github.com/en-dash-consulting/n-dx/pull/588) [`1dfc0c7`](https://github.com/en-dash-consulting/n-dx/commit/1dfc0c7e7947ffa6054cb6ef9efc214805253a16) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Each package's full build now ends by writing `dist/.build-stamp.json`, a hash of the source it compiled. The repository's affected test gate uses it to tell a current build from a stale one by content rather than by file times, so a partial build no longer hides stale compiled code and an identical-content rewrite no longer demands a rebuild.
   The stamp is excluded from the published tarballs.

- [#532](https://github.com/en-dash-consulting/n-dx/pull/532) [`eff0f79`](https://github.com/en-dash-consulting/n-dx/commit/eff0f79db748ee2ec71c27abbde166fdcfbfc722) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The Jev client and its judgment cache move from sourcevision into `@n-dx/llm-client`, so rex can ask judgment-shaped questions without importing a sibling domain package. Behaviour, the cache file location and its format are unchanged. Per-call ledger accounting, which a foundation-tier module cannot reach upward for, is now an injection seam: sourcevision registers its run ledger through `setJevObserver` when `sv analyze` starts.

- [#579](https://github.com/en-dash-consulting/n-dx/pull/579) [`cf19d5a`](https://github.com/en-dash-consulting/n-dx/commit/cf19d5a29ffa9ad4df8bb2befb2dd3f266785e05) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add the placement decision for a change on the product layer (`core/placement-policy.ts`). `rex.placement.models` (`text`, `jev`, `both`) chooses which tiers run beside the rules, and `rex.placement.autoAccept` (`none`, `agree`, `confident`) decides when a placement is accepted without a person; a change without one gets `needsPlacement`. Jev runs under its own `prd.place.judge` task class, which is not a default judgment route, so exporting `TYPESAFE_API_KEY` alone never turns it on. `confident` needs a Jev pick at confidence 0.8 or higher that is on the rules shortlist. Jev can abstain with a none-of-these option, which is never auto-accepted, and a Jev confidence that is not finite or is outside 0–1 is ignored with a warning. Without Jev, `both` falls back to the text model and `jev` to rules only, each with a warning. Not wired into the store, CLI or MCP yet.

- [#503](https://github.com/en-dash-consulting/n-dx/pull/503) [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `loadLLMConfig` now keeps `llm.claude.reviewModel`, `llm.codex.reviewModel`, `llm.google.reviewModel` and top-level `llm.reviewModel`. They were dropped on load, so a configured reviewer model was silently ignored for those vendors and `ndx work --resolve` reported the vendor default.

- [#529](https://github.com/en-dash-consulting/n-dx/pull/529) [`f46b952`](https://github.com/en-dash-consulting/n-dx/commit/f46b95235daf551cd0cc7c13ae162204aff74527) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Route core, and the rest of hench and web, through the layout resolver
  
  Every remaining literal `.rex/`, `.hench/`, `.sourcevision/` and `.n-dx*` path
  in the orchestration tier now asks `resolveLayout` where the project keeps its
  state, as do the hench and web files the 0.8.0 sweep left behind. On a project
  that has run `ndx migrate-layout`, these all used to read or write a path
  nothing is there — silently, because a missing file is indistinguishable from
  an empty project. Fixed as part of that:
  
  - `ndx start stop` and `ndx start status` could not find a running dashboard on
    the new layout, and left it running.
  - The staleness notice told a migrated project that all three of its tool
    directories were missing and that it should re-run `ndx init`.
  - `ndx ci`, `ndx export` and `ndx refresh` looked for analysis output, the PRD
    tree and run records under the legacy names; the cross-vendor reviewer found
    no codebase context, no PRD excerpt and no configured test command.
  - The guard baseline every hench run is clamped to blocked `.rex/**` and
    `.hench/**` only, so on the new layout the agent was free to write n-dx's own
    state, PRD tree included.
  - The "Strict Safety" workflow template had drifted from that baseline in both
    copies, dropping half its credential patterns — choosing it left a project
    *less* protected than the default. Both copies now derive from the baseline.
  - Hench classified PRD writes by file extension on the new layout, so run
    summaries reported bookkeeping as documentation changes.
  - The note printed after a completion commit named a gitignore path the
    operator does not have, so following it left the tree dirty and the next run
    still refused to start.
  
  New in `@n-dx/llm-client`: `layoutStateNames()`, for the classifiers that are
  handed a path and must recognise n-dx state under either layout rather than
  resolve one.

- [#582](https://github.com/en-dash-consulting/n-dx/pull/582) [`8bae238`](https://github.com/en-dash-consulting/n-dx/commit/8bae2381270ebcd2c419b4c8d8c90ffd87ac3047) Thanks [@endash-shal](https://github.com/endash-shal)! - Every remaining reader of the project config asks the layout resolver where it lives, so a project on the `.ndx/` layout is read from `.ndx/config.json` (and `.ndx/config.local.json`) instead of a root `.n-dx.json` nothing writes. In `@n-dx/llm-client` that is `loadLLMConfig`, `loadClaudeConfig`, `loadProjectOverrides` and `loadProjectOverrideSources`, whose `file` label is now the root-relative path of the file read; `PROJECT_CONFIG_FILE` and `LOCAL_CONFIG_FILE` keep their legacy names for labels. In `@n-dx/hench`: the project CLI name, the Claude weekly budget, archival and retention settings and `hench.fullTestCommand`. In `@n-dx/web`: the config, LLM, features, CLI-timeout, project-settings, SourceVision (zone pins and Ask timeout), token-usage and usage-cleanup routes, the CLI name, and the dashboard usage ledger, which lands at `.ndx/web-usage.jsonl` on that layout; `GET /api/cli/timeouts` now reports `configFile`, the file the overrides live in, and the CLI Timeouts page shows it. The layout-literal inventory reaches zero.
  
  The same sweep found that hench and rex recovered the project root from their own state directory as its parent, which on the `.ndx/` layout is the container — so `loadConfig`'s project overrides and the `loadClaudeConfig` / `loadLLMConfig` adapters read `.ndx/.n-dx.json`, a file nothing writes, and every override was silently ignored on a migrated project. `projectRootOf` in `@n-dx/llm-client` (exported, and through hench's llm gateway) steps over the container, and `loadProjectOverrideSources` and both packages' adapters use it.

- [#503](https://github.com/en-dash-consulting/n-dx/pull/503) [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A website open in the user's browser can no longer make the dashboard spawn `ndx` through the prepare routes.
  
  `GET /api/hench/prep/:taskId` and `GET /api/hench/ready` answer 403 to a foreign `Origin` or a `Sec-Fetch-Site` other than `same-origin`/`none`; header-less CLI requests still work. Prep and preview spawns are capped at 4 in flight (429 beyond), identical prep resolves share one spawn, and a client disconnect kills the child. `exec` gains a `signal` option to support this.

- [#579](https://github.com/en-dash-consulting/n-dx/pull/579) [`86751c5`](https://github.com/en-dash-consulting/n-dx/commit/86751c571f74bb04949e8b5cc1007eddf4ea1e21) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Rank placement candidates for a change from rules (package and path mentions, title word overlap, file evidence against realized-by) and an optional text model on the new `prd.place` task class; the model counts as agreeing only when it picks the rules' top candidate.

- [#532](https://github.com/en-dash-consulting/n-dx/pull/532) [`fefc307`](https://github.com/en-dash-consulting/n-dx/commit/fefc3072a4a1f7a902a5f456fa4475faeebb5b71) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Redaction now covers Bitbucket and Atlassian credentials. The prefixed shapes are recognised wherever they appear — `ATBB` (Bitbucket Cloud app password), `ATCTT` (scoped Bitbucket access token), `ATATT` (Atlassian API token) and `BBDC-` (Bitbucket Data Center HTTP access token) — and two rules cover the forms a credential without a prefix of its own travels in: `Authorization: Basic <base64>`, which is how Bitbucket Cloud sends an app password, and the `-u user:password` flag, which keeps the username as URL userinfo already does. A credential printed bare with no prefix, key, flag or header is still out of reach; `redact.ts` says why.
  
  `redactSecretsDetailed().kinds` now names each kind once, as documented. `assignment` is two rules and appeared twice when both fired.

- [#584](https://github.com/en-dash-consulting/n-dx/pull/584) [`5802bc2`](https://github.com/en-dash-consulting/n-dx/commit/5802bc221ecab89d6be697b65e90d6db8c138674) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Rex can re-point recorded commit SHAs that a rebase, cherry-pick or squash rewrote to the commit they became on main (same author date and subject, patch-id, or N-DX-Item trailer and subject, then an optional host pull-request lookup), returning unmatched SHAs with a reason. `exec` gains an `input` option that writes to the child's stdin.

- [#520](https://github.com/en-dash-consulting/n-dx/pull/520) [`0ec098a`](https://github.com/en-dash-consulting/n-dx/commit/0ec098ae8fe51a8f62a7a8e8400eba9e47971a1d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `rex mcp .` now serves the worktree named by the client's MCP roots, so a Claude desktop session in a linked worktree writes that worktree's PRD rather than the main checkout's ([#499](https://github.com/en-dash-consulting/n-dx/issues/499)). A root naming another worktree of the same repository that has no `.rex/` refuses writes instead of falling back. An explicit directory (`rex mcp /abs/path`) and the dashboard's HTTP MCP keep the directory they were given. `get_capabilities` reports the served `workspace`. `@n-dx/llm-client` exports the shared `resolveWorkspaceFromRoots` helper.

- [#503](https://github.com/en-dash-consulting/n-dx/pull/503) [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add a shared available-memory reading (`readAvailableMemory`, `getAvailableMemory`).
  
  On macOS it counts free + inactive + speculative + purgeable pages from `vm_stat` and takes health from `kern.memorystatus_vm_pressure_level`, instead of `os.freemem()`, which counts only free pages and read a healthy 16 GB Mac as ~115 MB free. When neither can be read the reading is `availableBytes: null` and `pressure: "unknown"`, never 0. Linux and Windows keep `os.freemem()` unchanged. Readings are cached for 5 s and concurrent refreshes share one spawn.

- [#607](https://github.com/en-dash-consulting/n-dx/pull/607) [`ce25794`](https://github.com/en-dash-consulting/n-dx/commit/ce2579434098c1994c73d91b1964f2b54b8f202f) Thanks [@endash-shal](https://github.com/endash-shal)! - One host-neutral git-remote-URL parser, in `@n-dx/llm-client`
  
  `parseGitRemoteUrl` splits an origin remote into `{ host, owner, repo, path, kind }`
  for https, ssh and scp-style forms, where `kind` distinguishes `github`,
  `bitbucket-cloud`, a self-hosted `bitbucket-dc` and `other`. Data Center's `/scm/`
  clone prefix is dropped from the identity path, so the same repository parses the
  same way over https and ssh.
  
  The three readers that each had their own regex now share it: sourcevision's
  analysis manifest and iso export, and the web dashboard's project route. They
  disagreed — web's split on `[/:]` read `ssh://git@host:7999/PROJ/repo.git` as the
  repo `repo` with no owner, while sourcevision's could not parse that form at all.
  A new architecture-policy rule fails the build on a second parser.
  
  An scp-style remote does not need a dotted host: `git@work-github:acme/widget.git`
  (an ssh config alias) and `git@bitbucket:PROJ/widget.git` (a short internal
  hostname) parse like any other. Only a one-character host is refused, because
  that is a Windows drive letter and git reads `C:\src\repo` as a local path.

- [#602](https://github.com/en-dash-consulting/n-dx/pull/602) [`b671123`](https://github.com/en-dash-consulting/n-dx/commit/b6711238559f132c7f0f7099b525d08108cfc445) Thanks [@endash-shal](https://github.com/endash-shal)! - Child processes no longer open console windows on Windows. The shared `exec`
  wrapper defaults `windowsHide` to true, and the core CLI spawn shim, the vitest
  launcher and the e2e helpers set it, so a test suite or an agent run no longer
  flashes a console per spawn across the screen and steals keyboard focus.

- [#503](https://github.com/en-dash-consulting/n-dx/pull/503) [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work --task=<id> --resolve [flags] <dir>` (`hench run --resolve`) prints one JSON object describing the run those flags would start, without starting it: the task, the workspace, every setting (vendor, model, provider, permission mode, review and review model, test gate, budgets, fresh, allow-dirty, reset-deferred) with the config key that supplied it, the per-run options with their flags, types and allowed values, the equivalent `ndx work` command, and each reason the run would refuse — task-not-found, not-actionable, claimed-elsewhere, tree-not-conformant, vendor-unset, vendor-cli-missing, provider-unsupported, model-vendor-mismatch, dirty-tree. It exits 0 when it reports refusals, and takes no claim, writes no PRD or git state and starts no vendor CLI. Resolution uses the run's own flag parsing and model chain, so the reported model is the one the run uses. `resolveTaskModel` now also returns the `source` key that supplied its model.

## 0.8.0

### Minor Changes

- [#459](https://github.com/en-dash-consulting/n-dx/pull/459) [`0e3623e`](https://github.com/en-dash-consulting/n-dx/commit/0e3623edbc25e417982a93db53aa7ae6b70fae2f) Thanks [@endash-shal](https://github.com/endash-shal)! - 0.8.0 — Find your way
  
  A single `.ndx/` directory for project state, with `ndx migrate-layout` to move
  an existing project onto it. A reorganised dashboard: views are stages, Analysis
  opens on the codebase map, settings are three pages (Robot Wrangler, Workflow,
  Project) on a shared save frame, and every moved path redirects. A Live tab for
  watching every run across a repository's worktrees. A per-user token on the hub
  and dashboard, and repository trust gating what a checkout's execution config
  may widen. New Claude model defaults, per-vendor agent models, per-field
  resolution of the legacy `claude.*` keys, and effects declared for every command
  and shown in a preflight banner.
  
  Every other changeset in this release is a `patch`, which is the repo default
  and correct for each change on its own. This one makes the aggregate a minor, as
  the 0.8.0 epic requires.

### Patch Changes

- [#434](https://github.com/en-dash-consulting/n-dx/pull/434) [`66705e6`](https://github.com/en-dash-consulting/n-dx/commit/66705e69a1d66651644ef9a5f5ff684669ebf2e9) Thanks [@endash-shal](https://github.com/endash-shal)! - Carry the token parser's verdict on the runtime event, and serialize session-cache writes.
  
  `RuntimeEvent` now carries `tokenDiagnosticStatus` and `tokenCacheProvenance`. Both were computed by `parseTokenUsageWithDiagnostic` and then discarded when the event was built, so the event pipeline re-derived them from the parsed numbers. That inference cannot match the parser: the parser decides from field presence, while the numbers only show values. An explicit `input_tokens: 0` is a complete measurement that inferred as `partial`, and a zero-valued cache count is omitted from `TokenUsage` entirely, so it inferred as `unavailable` where the parser said `measured` — a parity gap between legacy and event-pipeline run records. Consumers prefer the carried values and keep the inference as a fallback for events produced before the fields existed.
  
  Session-cache mutations now hold an exclusive lock for the whole read-modify-write, and write through a temp file and a rename. `maxConcurrentProcesses` defaults to 3, so concurrent runs in one checkout are normal: two tasks advancing the same batch chain each persisted their own `tasksUsed` and session id over the other's, and `clearSessionCache` could delete a chain written between its own read and its `rm`, breaking the preservation contract it documents. The lock is best-effort by design — a cache is an optimisation, so it proceeds unlocked after a timeout rather than failing a run, and steals a lock left behind by a killed process.

- [#505](https://github.com/en-dash-consulting/n-dx/pull/505) [`1bcd1e2`](https://github.com/en-dash-consulting/n-dx/commit/1bcd1e25c063cb34a6bba3615b55a7d25adc4fef) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add Claude Opus 5.5, Sonnet 5.5 and Fable 5.1, and move the Claude defaults onto them
  
  **The defaults have changed.** The standard tier (and the default when no model is
  configured) is now `claude-sonnet-5-5`. The heavy tier and the review model are now
  `claude-opus-5-5`. The `opus` alias now resolves to `claude-opus-5-5` and `fable`
  to `claude-fable-5-1`. `ndx init` offers Sonnet 5.5 (recommended), Opus 5.5,
  Fable 5.1 and Haiku 4.5.
  
  All three new models have a 1M context window and list pricing, so budget
  preflight, `ndx usage` and the dashboard spend views price them as known. That
  includes dated `-YYYYMMDD` snapshots. Previously they fell back to estimated
  rates and showed `known: false`.
  
  `claude-sonnet-5`, `claude-opus-5` and `claude-fable-5` are still priced and
  resolvable, and `ndx init` accepts them without an unknown-model warning.
  
  The dashboard config footer now shows every version part: `sonnet 5.5`,
  `fable 5.1`, `haiku 4.5`. Before, it showed `sonnet 5` and `haiku 4`.
  
  **Pinning back.** Older Claude Code releases can reject the new model ids on
  CLI-provider runs. If yours does, upgrade Claude Code, or pin the previous model:
  `ndx config llm.claude.model claude-sonnet-5 .`. For the heavy tier and review,
  also set `llm.tiers.claude.heavy` and `llm.claude.reviewModel` to
  `claude-opus-5`.

- [#505](https://github.com/en-dash-consulting/n-dx/pull/505) [`1bcd1e2`](https://github.com/en-dash-consulting/n-dx/commit/1bcd1e25c063cb34a6bba3615b55a7d25adc4fef) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Claude API requests now send `llm.effort` as `output_config.effort`, and Claude Opus 5.5 defaults to `high` effort. `llm.effort` was parsed but never sent. With no matching rule, `claude-opus-5-5` gets `high` so the move from Opus 5 keeps its reasoning depth (Opus 5.5's API default is `medium`), and other models are unchanged. Effort is never sent to a model that rejects it (Haiku 4.5, Sonnet 4.5 and older) or when the value is not `low`, `medium`, `high`, `xhigh` or `max`; both cases print a warning. Claude Code CLI runs are unchanged.

- [#505](https://github.com/en-dash-consulting/n-dx/pull/505) [`1bcd1e2`](https://github.com/en-dash-consulting/n-dx/commit/1bcd1e25c063cb34a6bba3615b55a7d25adc4fef) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Price `claude-sonnet-5` at $2 input / $10 output / $2.50 cache write / $0.20 cache read per MTok. Anthropic made the launch price standard and cancelled the planned rise to $3/$15, so `ndx usage`, budget preflight and the dashboard spend views were over-reporting Sonnet 5 runs by 50%.

- [#489](https://github.com/en-dash-consulting/n-dx/pull/489) [`05a8115`](https://github.com/en-dash-consulting/n-dx/commit/05a811560a19baf95e69bc19a8c906dad2b3fea9) Thanks [@endash-shal](https://github.com/endash-shal)! - Add `auth-token.ts`: `resolveAuthTokenPath`, `readAuthToken`, `ensureAuthToken` and `hasAuthToken` manage the per-user dashboard token file (`<ndx home>/auth.token`, created with owner-only modes) that the hub and project servers require. An existing token file that is readable by others has its mode tightened to 0600 before it is returned.

- [#439](https://github.com/en-dash-consulting/n-dx/pull/439) [`39c6d80`](https://github.com/en-dash-consulting/n-dx/commit/39c6d80441aba2c3dd71d94494b58bf42fc5a4a0) Thanks [@endash-shal](https://github.com/endash-shal)! - The per-user directory the hub keeps its registry, pid and config in is now `~/.ndx/`, resolved by `resolveNdxHome` alongside the project-layout resolver rather than spelled out at each site.
  
  Nothing moves on an existing machine: the lookup takes `$NDX_HOME`, then `$N_DX_HOME`, then `~/.ndx` if it exists, then `~/.n-dx` if it exists, and only a machine with neither starts on `~/.ndx`. A 0.7.x install keeps using `~/.n-dx` until it is migrated. An empty override is treated as unset.
  
  `ndx start` now passes the resolved directory to a hub it spawns as `$NDX_HOME`, and the hub reports a bad config key by naming the resolved file rather than a tilde path that may not be the one in force.

- [#482](https://github.com/en-dash-consulting/n-dx/pull/482) [`29c576a`](https://github.com/en-dash-consulting/n-dx/commit/29c576a196ed033d77a35a2dd87952ca6f32902f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add `listVendorModels` and `isChatModelId`.
  
  `listVendorModels` asks Anthropic's Models API (Claude) or OpenAI's `/v1/models`
  (Codex) for the models a key can use, with the key resolved as the rest of
  llm-client does (config, then `ANTHROPIC_API_KEY` / `OPENAI_API_KEY`). It
  never throws: it returns the models or a reason, and no reason contains the key.
  Ids are filtered with `isModelCompatibleWithVendor` and the new `isChatModelId`,
  which drops embedding, audio, image, moderation, realtime and transcription
  models.

- [#449](https://github.com/en-dash-consulting/n-dx/pull/449) [`ccad056`](https://github.com/en-dash-consulting/n-dx/commit/ccad05698ce562b0ae47b283a59854b299884f5c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add `hench-override` to the vendor/model header's model-source union, and
  export the union as `ModelSource`.
  
  The header could describe a model as coming from a CLI flag, an `llm.*` field
  or the vendor default. `ndx work` now also resolves an agent-only override
  from `hench.models.<vendor>`, which is none of those three — reporting it as
  `configured` would have pointed operators at an `llm.*` key that lost.
  
  An explicitly pinned model now suppresses the tier label whichever rung pinned
  it: a `hench-override` model was not chosen by the tier table, so annotating it
  with a tier would misreport how it was selected. This already applied to
  `cli-override` and is unchanged for every other source.
  
  `ModelSource` is exported so callers can type their own resolution result
  against the header's union rather than restating the string literals.

- [#440](https://github.com/en-dash-consulting/n-dx/pull/440) [`2b144b8`](https://github.com/en-dash-consulting/n-dx/commit/2b144b897262afc597ab9e964febb6cd6c7d9f91) Thanks [@endash-shal](https://github.com/endash-shal)! - Price a dated model snapshot at its base model
  
  Vendors ship ids like `claude-haiku-4-5-20251001` while the price table is keyed
  on `claude-haiku-4-5`, so the lookup missed and fell back — and the fallback is
  `claude-sonnet-5`, a real catalogue entry at roughly three times haiku's input
  rate. Every haiku call was therefore priced at sonnet's rates, and the figure
  looked measured rather than wrong.
  
  `resolveModelPricing` now also tries the id with a trailing eight-digit date
  removed. Only pricing is affected; model *selection* keeps the id it was given,
  and a version suffix that is not a date (`jev-1.13.0`) stays unknown rather than
  being trimmed into something that happens to match.

- [#469](https://github.com/en-dash-consulting/n-dx/pull/469) [`aa0ca02`](https://github.com/en-dash-consulting/n-dx/commit/aa0ca024713788ec46248f12df84e7390c64e2c7) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Resolve the legacy top-level `claude.*` keys against `llm.claude.*` **per
  field**, and stop writing the legacy copies.
  
  **Behaviour change.** A project carrying both an `llm.claude` block and legacy
  `claude.*` keys now honours each legacy field the new block leaves unset. The
  fallback used to be block-level (`llmClaude ?? legacyClaude`), so a modern block
  holding a single field discarded every legacy field beside it — a project that
  set `claude.api_key` once and later pinned `llm.claude.model` silently lost the
  key, and `claude.lightModel` silently reverted to the tier default. Nothing said
  so, because both states are valid config.
  
  `resolveClaudeConfig` in `@n-dx/llm-client` is the one implementation of that
  rule, exported alongside a `sources` map saying where each resolved field came
  from. `loadLLMConfig`, `GET /api/llm/config` and `GET /api/ndx-config` all use
  it, so the CLI, the dashboard and the footer can no longer disagree about which
  value is live.
  
  Two further consequences of reading the resolved view:
  
  - The dashboard footer's auth check (`GET /api/ndx-config`) now counts a
    credential set under `llm.claude.api_key` / `llm.claude.cli_path`. It read
    only the legacy block before, and reported `authMethod: "none"` for a
    perfectly configured project — it happened to work solely because
    `packages/core/config.js` mirrored modern writes back into the legacy keys.
  - That mirror is gone. `ndx config llm.claude.<field>` now writes only
    `llm.claude.<field>`. Existing `claude.*` values are deliberately left where
    they are: they are still read until 1.0.0, so rewriting or removing them would
    change what a project resolves without being asked to. The local-file
    migration still clears a legacy *secret* from the shared file, because a key
    mirrored there by an older version must not stay committed.
  
  Readers that leaned on that mirror move with it. `ndx config --test-connection`
  resolves both locations per field, so it tests a credential stored under
  `llm.claude.cli_path` / `llm.claude.api_key` instead of reporting "No Claude
  configuration set" for a fully configured project. `ndx auth` already resolved
  both and is unchanged. `loadClaudeConfig` in `@n-dx/llm-client`, which supplies
  the API key, CLI path and endpoint to `ndx work` on the API provider and to rex's
  LLM commands, resolves both locations the same way, so a key set with
  `ndx config llm.claude.api_key` reaches them.
  
  Not yet moved: `ndx config claude.<field>` as a *read*, the whole-section
  `ndx config claude`, and the `claude` block in `ndx config --json` still answer
  from the legacy key alone, so they no longer surface a value set under
  `llm.claude.*`. Read it under its own name (`ndx config llm.claude.<field>`)
  until that migration lands.
  
  Writes go to the modern keys only. `PUT /api/llm/config` refuses `claude.model`
  and `claude.lightModel` with a 400 naming the `llm.claude.*` replacement, rather
  than the generic unknown-path error those keys would otherwise get.
  
  `GET /api/ndx-config` also stops falling back to `hench.model` for the displayed
  model. `ndx work` has never read that key, so the footer could name a model
  nothing would run.
  
  One sharp edge worth stating: a legacy `claude.model` that is incompatible with
  the active vendor was previously masked whenever any `llm.claude` block existed,
  and is now resolved — so `ndx work` reports it with the same actionable error a
  bad `llm.claude.model` already gets, instead of silently running the default.

- [#505](https://github.com/en-dash-consulting/n-dx/pull/505) [`1bcd1e2`](https://github.com/en-dash-consulting/n-dx/commit/1bcd1e25c063cb34a6bba3615b55a7d25adc4fef) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Pin the `opus`, `haiku` and `fable` model aliases to literal model ids, so re-pointing a tier can no longer change which model family an alias resolves to.

- [#490](https://github.com/en-dash-consulting/n-dx/pull/490) [`d3c2169`](https://github.com/en-dash-consulting/n-dx/commit/d3c21692f2a8f7582a114fc69fba1c88a7a0205e) Thanks [@endash-shal](https://github.com/endash-shal)! - Add `redactSecrets`, `redactSecretsDetailed` and `redactDeep`: credential redaction for text that is persisted or shown. Well-known token shapes (vendor API-key prefixes, JWTs, private-key blocks, bearer headers, URL passwords) and credential-shaped assignments (`GITHUB_TOKEN=…`, `api_key: …`) are replaced with `[redacted:…]` markers; run-record fields such as token counts are left alone. An assignment's value is taken whole — a quoted value to its closing quote, an unquoted one to the end of the line — so a passphrase containing spaces no longer survives in the clear. `createLineRedactor` is the stateful, line-at-a-time form for callers that never hold the whole text, such as a streaming log writer: it catches a private-key block whose BEGIN and END markers fall on different lines.

- [#491](https://github.com/en-dash-consulting/n-dx/pull/491) [`161da3d`](https://github.com/en-dash-consulting/n-dx/commit/161da3d04bb668f80ffe1a52c3be880cdeafbab1) Thanks [@endash-shal](https://github.com/endash-shal)! - Add repository trust: `evaluateRepoTrust` reads what a checkout ships as execution config (`.hench/config.json` guard and permission mode, `.rex/config.json` test command, `.mcp.json` servers), compares it to the guard baseline for the project's language, and reports whether this user has accepted it. The trust record lives in `<ndx home>/trust/` with owner-only modes, never in the repository. `guardBaselineForLanguage` is now the single source of hench's default allowlists and blocked paths, and the baseline blocks credential files (`.env`, keys, `.npmrc`, `.netrc`, `.aws/`, `.ssh/`) for every language. `clampGuardToBaseline` narrows a guard to that baseline.

- [#500](https://github.com/en-dash-consulting/n-dx/pull/500) [`0bca3ea`](https://github.com/en-dash-consulting/n-dx/commit/0bca3ea0f0336ec4f317504fb518320c6ac6856d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add a shared available-memory reading (`readAvailableMemory`, `getAvailableMemory`).
  
  On macOS it counts free + inactive + speculative + purgeable pages from `vm_stat` and takes health from `kern.memorystatus_vm_pressure_level`, instead of `os.freemem()`, which counts only free pages and read a healthy 16 GB Mac as ~115 MB free. When neither can be read the reading is `availableBytes: null` and `pressure: "unknown"`, never 0. Linux and Windows keep `os.freemem()` unchanged. Readings are cached for 5 s and concurrent refreshes share one spawn.

- [#436](https://github.com/en-dash-consulting/n-dx/pull/436) [`03590e4`](https://github.com/en-dash-consulting/n-dx/commit/03590e4fa8069232774dce4e1d0fe460b969e530) Thanks [@endash-shal](https://github.com/endash-shal)! - Add a folder-layout resolver and a paths module per package.
  
  n-dx keeps its state in three dot-directories and five loose `.n-dx*` files, named
  directly at roughly 380 source files. `resolveLayout` in `@n-dx/llm-client` makes that
  one decision in one place: it reads a `.ndx/` container first and falls back to the
  legacy layout silently, so existing projects keep working untouched. Each package gains
  a paths module (`resolveRexPaths`, `resolveSourcevisionPaths`, `resolveHenchPaths`,
  `resolveWebPaths`) as the single home for its own folder names, and the orchestration
  tier gets a hand-written twin in `packages/core/layout.js` — it may not import from any
  package tier — pinned to the canonical implementation by a contract test.
  
  No call sites are rewired yet, so behaviour is unchanged.

- [#434](https://github.com/en-dash-consulting/n-dx/pull/434) [`66705e6`](https://github.com/en-dash-consulting/n-dx/commit/66705e69a1d66651644ef9a5f5ff684669ebf2e9) Thanks [@endash-shal](https://github.com/endash-shal)! - Record the session strategy, hit/miss reason and token-data provenance on every run.
  
  Every run record now carries a `session` field naming which session strategy ran
  (`fork` / `batch` / `cold`), whether the cache served it, the named reason it did or
  did not, and how old the entry was. `hench show` and the end-of-run summary print it
  as one line; the dashboard's run detail gains a Session section. Until now the only
  trace of that decision was a terminal line nobody was capturing, so "is batching
  actually hitting?" could not be answered from run history.
  
  API-provider runs record the decision too, as `cold` / `api-provider` — that path holds
  no session resumable by id, and saying so is not the same as saying nothing, which is
  also what a run that died before reaching the decision looks like.
  
  Cache token counts now say where they came from. `tokens.cachedProvenance` and the
  per-turn `cacheProvenance` distinguish a vendor that accounted for caching and
  reported none from a vendor that never reported it at all — both of which used to
  read as a confident `cached: 0`.
  
  Fixes two places where Codex cache data was dropped: the token parsers ignored
  Codex's `cached_input_tokens` / `cache_write_input_tokens` field names, and the Codex
  JSONL event parser kept only input and output from a turn's `usage`. A Codex turn
  reporting 45,472 input with 35,072 cached is now split correctly rather than counted
  entirely as uncached input — the total is unchanged, the attribution and the price
  are not.
  
  All fields are additive; run records written before this change load unchanged.

- [#449](https://github.com/en-dash-consulting/n-dx/pull/449) [`ccad056`](https://github.com/en-dash-consulting/n-dx/commit/ccad05698ce562b0ae47b283a59854b299884f5c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Validate `.n-dx.json`/`.n-dx.local.json` hench overrides (and workflow template
  overlays) against `HenchConfigSchema` instead of merging them in unchecked.
  
  `loadConfig` validated `.hench/config.json` but then deep-merged the project
  overrides on top with no validation, so `hench.maxTurns: -5` produced a run
  that "completed" having executed no turn, `promptCacheTtl: "1hour"` silently
  degraded to a 5-minute cache marker, and an invalid `prune` group crashed the
  pruner. Workflow templates hit the same gap through `applyTemplate`.
  
  `loadConfig` now re-validates the merged result. An invalid top-level override
  field reverts to its value in the already-validated base config (or the
  schema default) with a warning naming the field and the file it came from
  (`.n-dx.json` or `.n-dx.local.json`) — it never stops the run, matching how a
  malformed `.hench/config.json` is already salvaged. `hench template apply`
  gets the same treatment: an invalid template scalar now warns and falls back
  instead of refusing the whole template.
  
  `@n-dx/llm-client` gains `loadProjectOverrideSources`, exposing each
  project-config file's section separately so a caller can attribute a bad
  value to the file it came from.

- [#445](https://github.com/en-dash-consulting/n-dx/pull/445) [`cceceb5`](https://github.com/en-dash-consulting/n-dx/commit/cceceb563ba1650f4e70b9cbe63eec9bbd954e4d) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx init` now starts new projects on the `.ndx/` layout
  
  A project with no n-dx state gets a single `.ndx/` container holding `rex/`,
  `hench/`, `sourcevision/` and `config.json`, instead of three dot-directories
  and a `.n-dx.json` scattered across the root. `.mcp.json` stays at the
  repository root, because the vendor CLIs read it there.
  
  A project that already has n-dx state keeps the layout it has. Re-running init
  is how people pick up new assistant surfaces and repaired config, and it must
  not turn into a migration nobody asked for — moving an existing project is
  `ndx migrate-layout`'s job, where it can snapshot first and `git mv` so history
  follows.
  
  The mechanism is that init creates the container before it spawns the sub-CLIs,
  so each one resolves its own paths and they cannot disagree. Alongside it, the
  paths that `ndx init` writes and that every later command reads now come from
  the resolver rather than from literals: the project and package config files,
  the `requireInit` check, the `.gitignore` and `.gitattributes` blocks, the git
  baseline commit, and hench's own state directory across its CLI.
  
  `relativeToRoot(layout, path)` is new in `@n-dx/llm-client` (and its
  orchestration-tier twin), for the several places that need a resolved path as
  `.gitignore` spells it — root-relative, forward slashes.

## 0.7.2

## 0.7.1

### Patch Changes

- [#410](https://github.com/en-dash-consulting/n-dx/pull/410) [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4) Thanks [@dnaniel](https://github.com/dnaniel)! - Sourcevision can send file archetype classification (`code.classify`) to TypeSafe's Jev, a System One model that answers a Choice over the archetype catalog with a probability per option instead of free-text JSON. Setting `TYPESAFE_API_KEY` opts in; `llm.routes["code.classify"] = "light"` sends the class back to the vendor tier, and `llm.routes["<class>"] = "typesafe"` names the route explicitly. Classifications made this way carry Jev's probability as their confidence rather than a fixed 0.7. A confident `none` leaves the file unclassified; a low-confidence answer is escalated to the text classifier with the file's doc comment. Without the key nothing changes. `@n-dx/llm-client` gains `resolveJudgmentRoute` and `DEFAULT_JUDGMENT_ROUTES`; `LLM_VENDOR` and `ClaudeClient.complete` are untouched.
  
  With the same key, finding severity and category are graded by Jev (`finding.judge`: a Score and a Choice per finding, applied when confidence clears 0.5, with the confidence recorded on the finding) and each enriched zone gets two fragility Nouls (`zone.judge`) that become structural observations above 0.7. The enrichment prompts, including the meta pass, stop asking the text model for severity and category when the route is active; without the key every prompt is byte-identical to before. `enforceSeverityRules` still runs last.
  
  With the key present, `analyze` now runs a judgment-first cascade by default: zone names are selected by Jev from deterministic candidates (package, directory, archetype) and merged by a pair judgment; descriptions are templated from facts; fragility is judged once and only zones inside the 0.4–0.6 band, at most six per run (measured on three repositories), are escalated to generative narration; every generated finding is then judged for evidential support, metric paraphrase, anchor file, type and scope, and dropped or annotated accordingly. `--narrate` restores the full generative pass. Jev answers are cached per question in `.sourcevision/.cache/judgments.json`, and every run records per-phase and per-task-class cost on `manifest.lastAnalysis` and in `.sourcevision/.cache/analyses.jsonl`. Without the key, nothing changes.
  
  Also: warning- and critical-level heuristic (pass 0) findings are judged real-problem-or-artifact and demoted to `info` at 0.3 or below; the most cross-linked files get a `move-file` finding (`moveReason: "zone-judgment"`) when Jev places them confidently in another zone; a finding emitted under both a zone and `global` is kept once; `--per-zone` now reaches the analyzer.
  
  Re-runs are idempotent: a zone whose generated-name fallback already failed on the same files is not asked again, an escalated zone the previous run narrated on (nearly) the same files keeps its insights instead of being narrated again, and judged state carries no zone names so cache keys are stable across renames. Naming prints progress per Jev batch and per chunk of generated names.
  
  Generation is now one call per kind and off the critical path: `zone-naming` proposes names for the `none` zones in one prompt per chunk of up to 20 and verifies each chunk in one Jev request; `enrich-multiplex` narrates every escalated zone in one prompt; and `analyze` returns once its judged results are written, leaving narration to a detached `sv narrate` child (`manifest.narration`, `.sourcevision/.cache/narration.log`; `--wait` narrates inline).

- [#414](https://github.com/en-dash-consulting/n-dx/pull/414) [`fdd864c`](https://github.com/en-dash-consulting/n-dx/commit/fdd864c4db245e5d69a0ae78534f07c0cc752c0e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Retries now print as their own `retry n/m: <reason>` line across the LLM
  providers and hench, and `@n-dx/llm-client` gains a monotonic progress
  reporter for counters that span phases or batches.
  
  `@n-dx/llm-client` adds a `ProgressReporter` (`createProgressReporter`) that
  turns phase-qualified counters into a running total — switching phases or
  batches never produces a lower displayed number than was already shown — plus
  `printRetryLine`/`formatRetryLine`, which print rate-limit retries in the
  `retry n/m: <reason>` form on their own line and redraw the active progress
  line afterward. `api-provider.ts`, `cli-provider.ts` and
  `codex-cli-provider.ts` all route their default rate-limit message through
  it, replacing the old `Rate limited — retry in Ns… (attempt n of m)` text.
  
  `sourcevision analyze` registers a reporter for the life of the command
  (including recursive `--deep` sub-analyses), and its spinners register
  themselves as the active reporter while they own the terminal line, so a
  rate-limit retry raised inside an enrichment or classification batch pauses
  the spinner, prints its line, and redraws the spinner after it. The zone
  enrichment pass number is deliberately left unclamped: it is an absolute
  identifier (`--target-pass=N` names it) rather than a progress tick, so
  forcing it upward would report the wrong pass.
  
  `hench run` prints its own retries in the same form: the API loop's
  `API returned 429, retrying in 1000ms...` becomes `retry 1/3: API returned
  429, waiting 1000ms`, and the CLI loop's `Transient error on attempt n,
  retrying in Xms...` becomes `retry n/m: transient error, waiting Xms`, where
  `m` is the configured `retry.maxRetries`.

- [#390](https://github.com/en-dash-consulting/n-dx/pull/390) [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396) Thanks [@endash-shal](https://github.com/endash-shal)! - Price token usage at each model's own rates instead of Claude Sonnet's.
  
  **Reported costs rise on upgrade — typically by about half, and Opus-heavy
  projects by up to about two-thirds.** Dashboard and CLI cost figures go up
  because runs are now priced at each model's own rates instead of a flat
  Sonnet rate; no tokens were added and nothing runs more expensively. On this
  repo's baseline batch the same runs moved from $161.08 (flat Sonnet) to
  $247.53 (per model), a 54% rise — the old figure under-reported by about 35%.
  Budget alerts or dashboards keyed to the old under-reported figures will see
  a one-time jump.
  
  `estimateCost` took a `ModelPricing` parameter that every caller left at a
  single hardcoded Sonnet default (3/15 per MTok, cache write 3.75, cache read
  0.30). Opus (5/25) usage was therefore quoted at three-fifths of its real cost —
  on this repo's own run history, which is not all Opus, $124 quoted against a
  real $186. The `(based on Sonnet pricing)`
  label made that honest rather than silently wrong, but it left the figures
  unusable for the before/after comparisons the cost work depends on.
  
  - `@n-dx/llm-client` — `MODEL_COSTS` gains cache-write and cache-read rates,
    so the existing catalog now covers all four billed token kinds for every
    model in `TIER_MODELS` across claude, codex and google. New `model-pricing`
    module exports `resolveModelPricing` (exact id → Claude alias → Codex legacy
    remap → lower-case retry → labelled fallback) and `priceTokens`. Two known under-reporting
    caveats are documented on the table: a 1-hour cache write bills at 2x input
    rather than 1.25x, and long-context surcharges apply above 200K input on
    some models. Neither is recoverable from aggregate token counts.
  - `@n-dx/rex` — token aggregation carries a per-model split (`byModel`) drawn
    from hench per-turn records, which already recorded vendor and model, so a
    run that switched models mid-flight is priced per segment rather than at its
    run-level model. `estimateCost` prices each bucket at its own rates and
    reports a per-model breakdown; tokens with no recorded model, and any
    remainder between the buckets and the totals, form a separate `unattributed`
    line at the fallback rate. An unrecognised model id degrades to that same
    labelled fallback rather than throwing or pricing at zero. `ndx usage` now
    prints the per-model split in place of the blanket Sonnet caveat, and emits
    it in `--format=json`.
  - `@n-dx/web` — the dashboard's duplicate pricing literal is gone; it resolves
    the same fallback rates from the shared table. Its aggregation now carries
    its own per-model split and prices it through rex's arithmetic, so dashboard
    and CLI figures agree for the same runs (see the dashboard-per-model-pricing
    changeset in this release).

## 0.7.0

### Patch Changes

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - Export `hasPosixShell` and `resolveShellKind` from `@n-dx/llm-client`. `resolveShellKind` is now the single source of the sh-vs-cmd.exe decision — `buildShellInvocation` derives its `kind` from it — so a caller that validates a command string before `execShellCmd` runs it (hench's command guard) asks the same question the same way.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - Send the Gemini API key in the `x-goog-api-key` header, not the URL.
  
  Every Gemini request built the key into the URL query string
  (`…/models/<model>:generateContent?key=<API_KEY>`, and `…/models?key=…` for
  auth validation), where proxies, corporate egress logs, and any future
  URL-logging path record it. The `n-dx config llm.google.api_key` validation
  preflight (`packages/core/config.js`) did the same.
  
  All Gemini fetches — completions, streaming, tool calls, `validateAuth`, and the
  config preflight — now pass the key as the `x-goog-api-key` request header and
  build a key-free URL (streaming keeps `?alt=sse`). Same endpoints, same auth, no
  behaviour change. A test asserts no request URL contains `key=` and the header
  carries the key.
  
  Found by the 2026-09-11 adversarial security review (finding G).

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - Add `listWorktrees(cwd)` to `@n-dx/llm-client`: an async helper that parses `git worktree list --porcelain` into `{ path, branch, head, isMain, detached, bare }` entries with realpath-resolved paths, returning `[]` when git is missing or `cwd` is not a repository. Re-exported through hench's `llm-gateway`.

- [#358](https://github.com/en-dash-consulting/n-dx/pull/358) [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d) Thanks [@endash-shal](https://github.com/endash-shal)! - fix(llm-client): stop dropping documented llm.local settings at load time
  
  `extractLocalConfig` whitelists keys, and it only copied `host`, `port`,
  `model`, and `lightModel`. Every other documented `llm.local` setting —
  `timeoutMs`, `maxContextTokens`, `reviewModel`, and the `verifier` block —
  was silently discarded on load: operators set them in `.n-dx.json`, the
  loader dropped them, and the local loop ran on its defaults with no error
  anywhere. Notably this made `llm.local.timeoutMs` (the configurable request
  timeout for slow local models) inert when set via config.
  
  All documented `LocalConfig` fields now survive the load, including
  `timeoutMs: 0` (wait indefinitely), which must not be dropped by a truthiness
  check. The verifier block is validated field-by-field like the rest.

- [#358](https://github.com/en-dash-consulting/n-dx/pull/358) [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d) Thanks [@endash-shal](https://github.com/endash-shal)! - Make the local (LM Studio) per-request timeout configurable via `llm.local.timeoutMs`
  
  Local completions were bounded by a hardcoded 5-minute abort in three places — the
  local API provider, hench's local tool loop, and the second-model verifier (60 s) —
  so a slow local model failed with `NDX_CLI_TIMEOUT` no matter what the CLI-timeout
  settings said. `cli.timeoutMs` / the "CLI Timeouts" page bound a whole command, not
  an individual HTTP request, so setting them to unlimited had no effect on this path.
  
  All three now read `llm.local.timeoutMs` (default 300000, `0` = no timeout), settable
  via `ndx config llm.local.timeoutMs <ms>` or the LLM Provider settings page. The
  timeout error message now names the key to change.

## 0.6.0

### Patch Changes

- [#366](https://github.com/en-dash-consulting/n-dx/pull/366) [`25d7aa6`](https://github.com/en-dash-consulting/n-dx/commit/25d7aa662c414e831fc41dbfc259db94782e0bda) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Spawn the vendor CLI (Claude CLI provider) with `cwd` set to the caller's project directory instead of inheriting the server process's own cwd.
  
  `createLLMClient`/`createClient` now accept an optional `cwd`, threaded through to `cli-provider.ts`'s `spawnCli` call. The dashboard's Ask route (`routes-sourcevision-ask.ts`) passes `ctx.projectDir`, so an Ask request run against a different project no longer executes the CLI wherever `ndx start` happened to be launched from. Hench's own spawn path already passed `cwd` and is unchanged.

- [#351](https://github.com/en-dash-consulting/n-dx/pull/351) [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e) Thanks [@endash-shal](https://github.com/endash-shal)! - Run shell commands in a shell that exists on Windows.
  
  `execShellCmd` hardcoded `sh -c` on every platform. On Windows `sh` ships with
  Git for Windows and is on PATH only inside Git Bash, so from PowerShell or
  cmd.exe — the default shells — the spawn failed with ENOENT. `exec` reported
  that as `exitCode: 1` with empty output, which is indistinguishable from a
  command that ran and failed: hench's test gate concluded the suite was broken
  after essentially every task, and `rex verify` reported `passed: false` for
  tests that never started.
  
  `execShellCmd` now resolves the shell per platform — `sh -c` wherever a POSIX
  shell is resolvable, `cmd.exe /d /s /c` on a Windows box without one. POSIX
  behaviour is unchanged, and Windows machines that have Git for Windows keep
  POSIX semantics rather than being switched to cmd.exe.
  
  `ExecResult` gains `launched`, which is `false` when the command never started.
  Callers that infer pass/fail from `exitCode` alone can no longer mistake an
  unlaunchable command for a failing one; `rex verify` and hench's `run_command`
  now report the two cases differently.
  
  The two remaining sites that spawned `sh` directly (hench's `execShell`, rex's
  `verify`) are routed through `execShellCmd`, and an architecture-policy guard
  fails the build if a new one appears.

- [#356](https://github.com/en-dash-consulting/n-dx/pull/356) [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13) Thanks [@endash-shal](https://github.com/endash-shal)! - Build rex's and sourcevision's LLM prompts through `PromptEnvelope` so their cost
  is attributable per section rather than as one opaque total.
  
  Every prompt in `rex/src/analyze/` and `sourcevision/src/analyzers/` is now
  declared as a list of named sections against a shared per-package vocabulary,
  with the paired `*Prompt` function reduced to an assembly call. Prompt text is
  unchanged apart from removed doubled blank lines, where an absent conditional
  block used to leave its own padding behind — pinned by `prompt-text-identity`
  snapshot suites in both packages.
  
  The section-measurement helpers (`promptSectionCosts`, `dominantPromptSections`,
  `formatPromptSectionCosts`, `extractPromptSectionDiagnostics`) moved down to
  `@n-dx/llm-client` so rex and sourcevision, which sit below hench and cannot
  import from it, share one implementation instead of a copy; hench keeps only its
  CLI rendering and reaches the rest through its existing gateway.
  
  The prompt census now follows module-local helper calls when extracting static
  prompt text. Factoring duplicated text into a helper previously dropped it from
  the count entirely, so a refactor could silently shrink the baseline. Correcting
  this raised the recorded totals ~5% with no prompt growing — the earlier figures
  were an undercount — and the baseline records the revision so the jump is not
  misread as a regression. The baseline also now reports a per-section breakdown
  for each envelope-built package.

- [#360](https://github.com/en-dash-consulting/n-dx/pull/360) [`94dc3bb`](https://github.com/en-dash-consulting/n-dx/commit/94dc3bb9b2e7e82b3d13e73059e43a78f69e30a9) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Bind hench's automatic commits to the checkout the run started in. Run records
  now carry `worktreeRoot`, `branch` and `startHead`, captured at run start, and
  each of the four automatic commit sites (pre-run gate, completion metadata,
  commit-message watcher, review repairs) re-checks them before committing. A run
  whose HEAD has been moved to another branch, detached, or whose worktree root no
  longer matches refuses to commit and reports the expected and actual values,
  leaving the working tree untouched.
  
  `getCurrentHead` and `getCurrentBranch` now capture git's stderr instead of
  inheriting it, matching their `rev-parse` siblings: probing a directory that may
  not be a repository no longer prints `fatal: not a git repository` to the
  terminal.

- [#351](https://github.com/en-dash-consulting/n-dx/pull/351) [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e) Thanks [@endash-shal](https://github.com/endash-shal)! - Add `POST /api/sourcevision/ask`, answering a question from the existing analysis
  
  The SourceVision Ask panel's server half. The request is
  `{ prompt, seed? }` validated by a zod schema; the response is
  `{ answer, vendor, model, tokens, contextSources }`.
  
  **Bundle, not a tool-use loop.** Context is pre-assembled from the
  `.sourcevision/` artifacts already on disk — manifest, inventory, imports,
  zones, findings, derived next steps, component count, and a `CONTEXT.md`
  excerpt — and sent in a single non-agentic call. A loop that queried lookups on
  demand would answer a wider range of questions, but at an unbounded number of
  round trips per question and with no way to test what the model actually saw. A
  unit test now asserts the assembled facts reach the completion request, which is
  the property the whole endpoint rests on. Every section is capped and reports
  what it cut, so the bundle does not grow with the repository until the vendor
  rejects it as an opaque 400.
  
  **Analysis is the only ground truth.** The endpoint reads no source, and refuses
  with `no_analysis` rather than letting the model answer from its priors when
  nothing has been analysed. All sourcevision access — including the five artifact
  schema types the reads are parsed against — goes through
  `server/domain-gateway.ts`; the gateway's export cap moved 15 → 16 with that
  reason recorded.
  
  **Named failures, and it cannot hang.** Vendor and model come from the project's
  own config via `loadLLMConfig` + `resolveTaskModel` (new `sourcevision.ask`
  class, standard tier, reroutable through `llm.routes`), and the pair that served
  the call is reported back so the panel never has to guess which model produced
  an answer. The call races a budget — `sourcevision.ask.timeoutMs`, default 120s,
  also passed down so a CLI-mode child bounds itself — and every failure returns a
  named `kind` (`timeout`, `rate_limit`, `auth`, `network`, `no_analysis`,
  `invalid_request`, `llm_error`) with the vendor's retry delay when it supplied
  one, instead of a generic 500. A provider that already threw a typed
  `ClaudeClientError` is trusted over re-classifying its message, so a 429 the
  provider knew about is never downgraded to `unknown`.
  
  The task-class registry contract test now scans `web` as well as the three
  domain packages: web declares classes now, and an unregistered one there
  resolves silently to the standard tier exactly as it would anywhere else.

- [#360](https://github.com/en-dash-consulting/n-dx/pull/360) [`94dc3bb`](https://github.com/en-dash-consulting/n-dx/commit/94dc3bb9b2e7e82b3d13e73059e43a78f69e30a9) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add `getWorktreeRoot(cwd)` and `getGitCommonDir(cwd)` to the llm-client exec
  helpers, re-exported through hench's llm-gateway.
  
  Both run `git rev-parse` synchronously, matching their `getCurrentHead` /
  `getCurrentBranch` siblings, and return a realpath-resolved absolute path or
  null outside a repository. `getWorktreeRoot` reports the containing worktree's
  own root — a linked worktree's, not the main checkout's — and
  `getGitCommonDir` reports the shared `.git`, which is identical across every
  worktree of one repository. Together they let a caller tell "same repo,
  different worktree" from "different repo", which is what binding a hench run's
  automatic commits to the worktree it started in requires.

## 0.5.2

### Patch Changes

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop emitting `--full-auto`, which `codex exec` no longer accepts.
  
  `compileCodexPolicyFlags` returned `["--full-auto"]` for `workspace-write` +
  `never` — the autonomous default. codex-cli 0.147.0 removed that flag from
  `codex exec`, so every unattended codex spawn died on argument parsing before
  reaching the model: `error: unexpected argument '--full-auto' found`. The whole
  codex agent path was broken.
  
  Both halves of the policy are now stated explicitly — `--sandbox <mode>` plus
  `-c approval_policy=<value>`, since `codex exec` has no approval flag. That is
  also more robust than a preset: a preset is a name codex can retire, while
  `--sandbox` and `approval_policy` are the settings it was composed from. The
  one preset kept is `danger-full-access` + `never` →
  `--dangerously-bypass-approvals-and-sandbox`, still on the exec surface and the
  only way to express "no sandbox at all".
  
  `mapApprovalToCodexFlag` returned `"default"` and `"full-auto"` — names of exec
  flags, not `approval_policy` values, and both gone. It now returns the config
  values codex accepts (`on-request`, `never`), read off the CLI's own rejection
  message, and the compiler uses it so the mapping is single-sourced.
  
  The gap that let this ship was that every test asserted our flags against our
  own expectations. A new integration test scrapes `--help` from the *installed*
  codex and asserts each flag we emit is one that binary accepts, for both `exec`
  and `exec resume` — so the next arg-surface drift fails a test instead of
  silently breaking every run. It skips when codex is absent, and says so.
  
  Verified end to end against codex-cli 0.147.0: a real autonomous spawn now
  exits 0 with `turn.completed`, and resuming that thread answers from the prior
  turn with 85% of input tokens served from cache — the batch session strategy
  working on codex for the first time.

- [#347](https://github.com/en-dash-consulting/n-dx/pull/347) [`f0cf5d3`](https://github.com/en-dash-consulting/n-dx/commit/f0cf5d3bab556b80251a47206ad5fdc0ee587e93) Thanks [@jeremylumanbailey](https://github.com/jeremylumanbailey)! - Fix Codex provider spawning codex exec --full-auto, which the Codex CLI removed entirely. compileCodexPolicyFlags now emits --sandbox workspace-write for the default execution policy instead of the removed flag.

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Add `resolveTaskModel` — the class→tier→model resolution layer over
  `resolveVendorModel`.
  
  Call sites declare what kind of work a call is (a task class such as
  `prd.rename` or `git.commit-message`), config maps classes to tiers, and the
  vendor catalog maps tiers to models. Ships the built-in `DEFAULT_ROUTES`
  registry (mechanical single-shot classes → light; judgment work → standard;
  `agent.execute` stays standard until telemetry justifies heavy), new
  `LLMConfig` surfaces (`tiers` per-vendor tier→model overrides including the
  `free` tier, `routes` with exact-then-longest-glob-prefix matching, `effort`
  per class, `escalation` policy shape), and never-throw semantics: unknown
  classes route to standard, unknown tier names degrade to standard, a `free`
  route without a configured model falls through to light, and vendors that
  cannot distinguish tiers resolve to the nearest available model. This makes
  the previously unreachable heavy tier reachable via
  `llm.routes["agent.execute"] = "heavy"` with no code change.

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Thread task classes through every package's LLM choke point, and pass the
  routing config surfaces through the `.n-dx.json` loader.
  
  rex's `spawnClaude`/`resolveConfiguredModel` accept `{ taskClass }` alongside
  the legacy bare weight (the class wins; an explicit model still beats both),
  and the analyze call sites now declare their classes — renames, merges,
  consolidation checks, assessment, and clarify rounds route light by registry
  default exactly as before, while proposals, modify, spec synthesis, smart-add,
  and restructuring declare their standard-tier classes. `prd.decompose` is
  deliberately not declared yet: its registry default is light, and that flip is
  gated on the escalation ladder. sourcevision's `callClaude` gains the same
  option, `resolveLightModel` now resolves through `zone.enrich-scan`, and the
  enrichment passes and meta-evaluation declare their classes. hench resolves
  the agent loop via `agent.execute` (standard by default — but
  `llm.routes["agent.execute"] = "heavy"` now reroutes a run with no code
  change), the pre-run commit message via `git.commit-message`, and CLI-path
  run records carry the resolved tier in `weight` instead of always "standard".
  `loadLLMConfig` passes `llm.tiers`, `llm.routes`, `llm.effort`, and
  `llm.escalation` through its whitelist so the new config actually reaches
  runtime. A repo-level contract test walks declared task classes and fails on
  any class missing from `DEFAULT_ROUTES` or any choke point that stops
  declaring its classes.

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Guard the tier catalog against drifting out of the cost and context-window
  tables.
  
  Bumping a tier constant to a newer model is an edit this repository has already
  made twice — `claude-opus-4-7` → `claude-opus-5`, and `gpt-5.5` →
  `gpt-5.6-terra`. Nothing required the matching `MODEL_COSTS` and
  `MODEL_CONTEXT_WINDOWS` entries to be added alongside, and nothing failed when
  they were missing.
  
  The consequence would have been quiet. `budgetPreflight` falls back to a 128K
  window for an unlisted model, so a 200K-token prompt bound for a 1M-context
  model is reported as not fitting and rejected as too large, while
  `estimatedCostUsd` becomes undefined and cost estimation stops without saying
  so — all with a green suite.
  
  A new test iterates every tier the catalog can resolve to and asserts both
  tables cover it, skipping the local vendor's deliberately empty entries.
  `GOOGLE_MODELS` is folded into the same rule: the previous coverage assertion
  reached the google tiers and nothing else, which is exactly the asymmetry that
  let claude and codex drift unguarded. The two tables are also checked against
  each other, since a model priced but unsized breaks a different half of
  preflight.
  
  No production behaviour changes. The runtime fallbacks are deliberately left
  alone: `llm.tiers.<vendor>.<tier>` lets a project point a tier at any model id,
  including one this catalog has never heard of, so those must keep working. It
  is the built-in catalog that needs enforcing, and only a test can enforce that.

## 0.5.1

### Patch Changes

- [#332](https://github.com/en-dash-consulting/n-dx/pull/332) [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce) Thanks [@endash-shal](https://github.com/endash-shal)! - Ctrl-C now reaches commands run through `exec()`. Tree-kill puts POSIX children in their own process group so a timeout can reach grandchildren, which also took them out of the group the terminal signals — so an interrupt no longer stopped them, and hench's `run_command` and `git` tools had to be killed by hand. While a detached child is alive, a SIGINT arriving at the parent is now forwarded to the child's group. One shared listener regardless of how many commands are in flight, removed as soon as the last child settles, and it stands down and re-raises when nothing else is listening so a CLI never ends up ignoring Ctrl-C. Windows is unchanged — it never detaches for tree-kill.

- [#332](https://github.com/en-dash-consulting/n-dx/pull/332) [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce) Thanks [@endash-shal](https://github.com/endash-shal)! - Make the tests' `sh`-on-PATH dependency explicit instead of failing opaquely.
  
  `sh` is absent from a stock Windows PATH — it ships with Git for Windows, which Git Bash exposes and PowerShell/cmd.exe do not. Tests that spawn `sh -c` therefore passed from Git Bash and failed from PowerShell on the same commit, and no failure message mentioned a shell: the orphan test reported `expected false to be true` after burning a 5s wait, because the grandchild that never started also never wrote its pid. Two of these were investigated as suspected regressions during a merge before the shell was identified as the variable.
  
  The audit found more than the two files that prompted it: **28 shell-dependent cases across 5 files**, of which 21 were failing and **5 were passing vacuously** — a case asserting "nothing was written after the timeout" is trivially satisfied when nothing ever ran, and hench's `reports exit code on failure without output` is satisfied by a spawn that failed to launch. Those were green on machines where the behaviour was never exercised, which is the worse half of this bug.
  
  Each site now skips with `sh` named, via one helper per suite boundary, all delegating to the production `isExecutableOnPath` probe. The `sh` indirection itself is preserved, not removed: libuv puts every non-detached child it spawns on Windows into a global job object, so spawning `node` directly would reap the tree for free and make the tests vacuous — which is how an earlier version of the orphan test managed to prove nothing.
  
  For hench the skip says more, because there `sh` is not scaffolding: `run_command` and the post-task test runner spawn `sh -c` on *every* platform, so a machine without `sh` cannot run those tools at all. The skip records which product capability went unverified rather than implying a test artifact.
  
  Also: shell spawns in tests no longer discard their own failure. `stdio: "ignore"` is about the child's output, and with the spawn error thrown away an unresolvable shell looked identical to a surviving orphan. Full inventory and the rules for adding a new shell-spawning test are in `tests/shell-spawn-inventory.md`.

- [#342](https://github.com/en-dash-consulting/n-dx/pull/342) [`a7b3227`](https://github.com/en-dash-consulting/n-dx/commit/a7b3227e42f778bedb0e19343cf42443f545c167) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add `ndx work --review`: an adversarial review pass that runs after a task's
  changes validate and before the commit prompt, so must-fix repairs ship in the
  same commit as the work they repair.
  
  **`--review` changes meaning; the old gate is now `--approve-diff`.** The flag
  previously showed the diff and prompted for approval. That gate is unchanged
  apart from its name — pass `--approve-diff` to get it. The two are independent
  and compose: the review pass runs first, so a human answering the diff prompt
  sees the repaired tree rather than the one the implementer left behind. Runs
  that pass `--review` print a line saying where the old behavior went.
  
  **The reviewer resumes the work session.** On the Claude CLI the pass re-enters
  the session that just did the work (`--resume <session-id>`, captured from the
  `session_id` that `--output-format stream-json` stamps on every line) and runs
  it on a stronger model. That inherits what the diff cannot show: which
  approaches were tried and abandoned, which files were read and found
  irrelevant, what the implementer believed it was doing. Vendors whose CLI has no
  resume equivalent — and any run where the session id never arrived — fall back
  to a fresh reviewer seeded with the task, its acceptance criteria, and the
  change's scope.
  
  Resuming invites anchoring, so the reviewer's system prompt is built against it:
  prior reasoning in the conversation is named as evidence under test rather than
  a position to defend, and every finding must carry inputs-to-wrong-result
  concrete enough to be refuted. Findings that cannot be triggered are dropped
  rather than softened.
  
  **Review gets its own model tier, `REVIEW_MODELS`.** Review is read-heavy and
  judgment-dense but short — one diff, one pass — so its token volume is a
  fraction of the run it audits and a stronger model costs little in absolute
  terms. Claude defaults to `claude-opus-5` ($5/$25 per MTok): Opus-tier reasoning
  at the same input price as Opus 4.8, where `claude-fable-5` would cost twice as
  much for a single pass. Codex and Google resolve to their existing top tier;
  local uses whatever is loaded.
  
  Resolution is `--review-model` → `llm.<vendor>.reviewModel` → `llm.reviewModel`
  → the vendor default. `llm.model` and `llm.<vendor>.model` are deliberately
  excluded: inheriting the execution model would mean a project that pins a cheap
  executor silently gets a cheap reviewer, which defeats the reason the tier
  exists. `--review-model` without `--review` is an error rather than a no-op.
  
  **Findings are triaged, not just listed.** Autonomous runs apply the verdict
  policy directly — `must-fix` is repaired in-session with the test that would
  have caught it, `should-fix` and `out-of-scope` are captured as rex items after
  checking `.rex/prd_tree/` for an existing item describing the same defect, and
  `not-worth-fixing` is reported with its reason. Interactive runs still stop and
  ask before writing anything to the PRD. The reviewer is barred from committing,
  from changing task status, and from any command that rewrites analysis or PRD
  state concurrently with the run.
  
  **A broken review never fails a valid task.** By the time the pass runs, the
  task's own completion validation has already passed, so a reviewer that dies,
  writes nothing, or writes something unparseable tells us nothing about the work
  — the failure is reported and the run continues. The distinction is preserved
  on the run record (`run.review`) rather than left in terminal scrollback,
  because a review that silently did not happen must not read as one that found
  nothing. Report transport is a JSON file under `.hench/reviews/<run-id>.json`,
  keyed by run so a re-review keeps both, and cleared before each pass so a stale
  report can never be read as the current one. Unknown enum values in a report
  are coerced toward alarm — an unrecognized severity becomes `critical`, an
  unrecognized action becomes `failed` — so a garbled field demands attention
  instead of reading as clean.
  
  The pass requires the CLI provider and errors out on `provider=api` rather than
  accepting the flag and doing nothing. Its token usage is charged to the run it
  reviewed, so `ndx usage` reflects what `--review` actually costs.

- [#339](https://github.com/en-dash-consulting/n-dx/pull/339) [`a1ab6cc`](https://github.com/en-dash-consulting/n-dx/commit/a1ab6cc90d5ae171fddcc623c670a1e1c0df2a12) Thanks [@endash-shal](https://github.com/endash-shal)! - Update LLM model catalogs to current vendor releases
  
  Refreshes the Claude, Codex, and Gemini model catalogs and fixes several
  incorrect context-window and pricing entries. Two of the previous defaults
  pointed at models that are no longer usable.
  
  **Claude**
  - `claude-opus-4-8` → `claude-opus-5` in the init catalog, the `opus` shorthand
    alias, and the `heavy` tier (was `claude-opus-4-7`).
  - Added a `fable` shorthand alias for `claude-fable-5`.
  - Corrected context windows: `claude-sonnet-4-6` and `claude-opus-4-7` are 1M
    models, not 200K.
  - Corrected pricing: `claude-haiku-4-5` is $1.00/$5.00 (was $0.80/$4.00) and
    `claude-opus-4-7` is $5.00/$25.00 (was $15.00/$75.00).
  - Default remains `claude-sonnet-5`.
  
  **Codex** — GPT-5.6 replaces the GPT-5.4/5.5 line
  - Default is now `gpt-5.6-terra` (was `gpt-5.5`), with `gpt-5.6-sol` as a new
    `heavy` tier (codex previously had no tier above standard) and `gpt-5.6-luna`
    as `light` (was `gpt-5.4-mini`).
  - `gpt-5.4` and `gpt-5.4-mini` retire from ChatGPT-authenticated Codex sessions
    on 2026-08-31; `gpt-5.3-codex` and `gpt-5.2` are already unavailable there.
    All four are now legacy aliases that normalize to OpenAI's stated
    replacements, so existing `.n-dx.json` files keep working after upgrade.
  - `gpt-5.5` is still supported and remains a selectable catalog entry.
  - `openai-api-provider` default was `gpt-4o`; now `gpt-5.6-terra`.
  
  **Google**
  - `gemini-2.0-flash` has been **shut down** by Google and was the configured
    `light` tier — replaced with `gemini-3.5-flash-lite`. `standard` moves from
    `gemini-2.5-flash` to `gemini-3.7-flash`.
  - `heavy` intentionally stays on `gemini-2.5-pro`, the newest *stable* Pro
    model. `gemini-3.1-pro-preview` is newer but is a preview release whose ID
    may be renamed or withdrawn; it remains selectable via `llm.google.model`.
  - Corrected `gemini-2.5-flash` pricing to $0.30/$2.50 (was $0.15/$0.60).
  
  Also refreshes the dashboard's model suggestions, which still listed retired
  IDs (`claude-haiku-3-5`, `claude-3-7-sonnet-20250219`, `o3`, `o4-mini`), and
  updates model examples in `ndx config --help`, `ndx init --help`, and the
  configuration guide.

- [#331](https://github.com/en-dash-consulting/n-dx/pull/331) [`cfdd3b5`](https://github.com/en-dash-consulting/n-dx/commit/cfdd3b5d3f53ad7e6a032fa855ba66a359818be9) Thanks [@jeremylumanbailey](https://github.com/jeremylumanbailey)! - Add `--verbose`/`--debug` live progress across `ndx init` and `sourcevision analyze`, and replace scattered vendor string literals with shared `LLM_VENDOR` constants.
  
  **Live progress instrumentation.** `ndx init` gave no visibility into a slow `sourcevision analyze` run — `--debug` reached the child process but its output was fully captured and discarded on success, so a slow run was indistinguishable from a hung one. `ndx init`'s spinner now forwards the child's own progress live (throttled so a high-volume `--debug` firehose can't stall the pipe via backpressure), and the Components phase (component parsing, route detection, server-route detection) gets per-operation timestamped tracing plus automatic gap detection that flags any silence past 250ms by naming the last known checkpoint. A worker-thread-backed live stopwatch prints an incrementing "current operation runtime" for any operation still in flight — verified to keep ticking even during a fully synchronous, non-yielding block, which a same-thread timer cannot do. `hench`'s shell tool gets equivalent live-tail output for long-running commands.
  
  **Fixed a real infinite loop this instrumentation surfaced.** `inferPrefix` (server-route prefix inference) could spin forever on any two ordinary routes that share no deeper common path (e.g. `/users/:id` and `/orders`) — confirmed live via a CPU sample showing 100% of time in `String.prototype.lastIndexOf`. Also tightens `isLikelyRouteFile` so a client-side `api/` directory (axios/fetch-style callers, not Express-style route definitions) is no longer scanned for server routes at all, and adds a length guard against any future misextracted route "path" that's actually an unrelated string literal.
  
  **Vendor literal consolidation.** Replaces hardcoded `"claude"`/`"codex"`/`"google"`/`"local"` string comparisons throughout `core`, `hench`, `rex`, `sourcevision`, and `web` with the canonical `LLM_VENDOR`/`DEFAULT_LLM_VENDOR`/`LLM_VENDORS`/`isLLMVendor` helpers exported from `provider-interface.ts` and re-exported through each package's llm-client gateway, so the supported-vendor set has one source of truth instead of being duplicated ad hoc at each call site.
  
  **Fixed `ndx config <key>` incorrectly reporting an initialized project as stale.** The pre-dispatch directory resolver used for the staleness check and command-timeout config load treated a config key like `llm` as a target directory when no explicit directory argument was given, so `ndx config llm` looked for `.sourcevision`/`.rex`/`.hench` under a nonexistent `llm/` subdirectory and reported a fully-initialized project as uninitialized.

## 0.5.0

### Minor Changes

- [#295](https://github.com/en-dash-consulting/n-dx/pull/295) [`21283a2`](https://github.com/en-dash-consulting/n-dx/commit/21283a22fcd2b68d5f016fe923e49908c141ebf0) Thanks [@jeremylumanbailey](https://github.com/jeremylumanbailey)! - When running ndx config llm.vendor claude if the auth is outdated, a vague error message would show. Now the error message is more explicit and users can run "ndx auth" to troubleshoot that their auth for the configured llm is up to date

### Patch Changes

- [#317](https://github.com/en-dash-consulting/n-dx/pull/317) [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92) Thanks [@endash-shal](https://github.com/endash-shal)! - Surface concise re-authentication guidance when a provider rejects credentials, and stop dumping raw JSON error payloads.
  
  A new canonical helper in `@n-dx/llm-client` (`authFailureGuidance` / `authFailureMessage`) is the single source of truth for auth-failure wording: it names the provider, states the cause (`Invalid or expired credentials`), and gives the exact fix — `claude logout && claude login`, `codex logout && codex login`, or `ndx config llm.google.api_key <KEY>`. Every entry point now reads identically:
  
  - **`ndx init` / `ndx config llm.vendor`** — the core preflight (`packages/core/config.js`) replaces the verbose `Details: <raw JSON>` dump with the concise, ANSI-colored guidance (red headline, yellow remediation). The NDX error code (e.g. `NDX_CLAUDE_PREFLIGHT_AUTH_REQUIRED`) is demoted to a dim secondary line instead of the headline, and JSON payloads are never printed. A missing Google key gets a distinct "No API key configured" message.
  - **`ndx work`** — the runtime LLM providers already throw `AuthFailureError`; its message is now the canonical, JSON-free line.
  - **`ndx plan` / `ndx analyze`** — rex/sourcevision route auth errors through the shared classifier and (for rex) render `AuthFailureError` with the shared remediation.

- [#329](https://github.com/en-dash-consulting/n-dx/pull/329) [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff) Thanks [@endash-shal](https://github.com/endash-shal)! - Redact secrets in the logged `commandLine`, and cover every secret pattern in the twin tests.
  
  `cli-log` redacted `args` but wrote `commandLine` through verbatim. On Windows that is the same data twice: `buildWindowsCliCommandLine(binary, args)` embeds the argv into the command line, so a key that `redactArgs` correctly replaced with `<redacted>` in the `args` field reappeared in full in `commandLine` on the same log line of `claude_commands.log`.
  
  `redactArgs` cannot be reused for this, and reaching for it makes things worse rather than better. It iterates its argument, so handing it a string walks the individual characters — every pattern is anchored (`^sk-ant-…`), no single character matches, and the field is emitted as an array of letters with the secret fully intact:
  
  ```json
  "commandLine":["c","l","a","u","d","e"," ","-","-","a","p","i","-","k","e","y"," ","s","k","-","a","n","t","-","S","E","C","R","E","T"]
  ```
  
  So both twins gain a `redactCommandLine(line)` that tokenises on whitespace, preserves the original spacing, and applies the same `SECRET_FLAGS` / `SECRET_PATTERNS` tables through the surrounding quotes that `buildWindowsCliCommandLine` adds. Returns a string, as the field's own type always claimed.
  
  **Two of the four `SECRET_PATTERNS` were never exercised.** The parity block drove five fixed records, and between them they only ever hit `gh[pousr]_`; the per-twin behaviour block added `sk-ant-`. Nothing anywhere passed an `AIza…` (Google AI Studio) or a non-Anthropic `sk-…` token, in either twin. Either pattern could have been dropped from either copy with the whole suite green — and a dropped pattern means the key it matches is written to disk in plaintext. Both now have cases, plus `redactCommandLine` coverage per twin and a secret-bearing `commandLine` in the parity records.
  
  Verified by deleting the `AIza` pattern from the core twin alone: 4 assertions fail across both the behaviour and parity blocks, where previously that deletion was invisible.
  
  Also corrects both twins' TWIN docblock, which pointed at `tests/unit/cli-log-parity.test.js`. No such file exists — the guard is the `cli-log twin parity` block inside `tests/unit/cli-log.test.js`. A pointer whose only job is telling the next person where the tripwire is should not name a file that was never there.

- [#329](https://github.com/en-dash-consulting/n-dx/pull/329) [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff) Thanks [@endash-shal](https://github.com/endash-shal)! - `exec` no longer reports a timeout while the process tree is still alive.
  
  The timeout path already awaited the tree kill before resolving, but the `close` handler resolved too — and `close` fires when the DIRECT child's pipes close, which with `shell: true` is the moment the shell dies, not the moment its descendants do. Since `finish()` is idempotent, `close` won the race and the awaited path was effectively dead code (its own comment assumed as much). Callers therefore resumed against a live tree still holding the cwd and any port it had bound.
  
  On Windows that surfaced as `EBUSY: resource busy or locked, rmdir` when a test tore down its workspace immediately after a timeout — hench's `tests/unit/tools/shell.test.ts`, on a CI runner slow enough for `taskkill /T` to still be running. Everywhere else it was silent: a leaked process nobody attributed to the timeout.
  
  `close` now defers to the timeout path when our own timer fired, so the promise settles only after termination completes. An externally delivered signal is not ours to wait on and still reports immediately. The timeout path was also hardened to settle even if the kill itself throws — previously a rejected kill left nothing to resolve the promise, which only went unnoticed because `close` was resolving first.
  
  Note the trade: a timed-out `exec` now takes as long as the tree kill needs (bounded by `forceKillTimeoutMs`) before it returns. That is the point — the previous latency was borrowed against correctness.

- [#329](https://github.com/en-dash-consulting/n-dx/pull/329) [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff) Thanks [@endash-shal](https://github.com/endash-shal)! - Make a command timeout actually stop the command, descendants included.
  
  `exec` delegated its timeout to Node's `execFile`, which signals only the process it spawned. Anything that process had itself started survived — kept running, kept holding file handles, kept writing to the workspace — while the caller had already been told the command stopped. Measured on Windows with a 400ms timeout: the reported result was `Command timed out after 400ms`, yet the surviving process went on to write four more times, and a temp directory it held could not be removed for 52 seconds.
  
  That report is what an autonomous agent acts on. It reads files and runs the next command believing the previous one finished, so a build or codemod still writing underneath it can corrupt the state being read.
  
  `exec` now owns the timeout timer and terminates the whole process tree when it fires: a process-group signal on POSIX (`SIGTERM`, escalating to `SIGKILL`, waiting on the *group* rather than the direct child), and `taskkill /T /F` on Windows. `exitCode: null` still signals a timeout, and an externally-killed child still reports the same way it always did. Opt out with `treeKill: false` when a child must stay in the caller's own process group.
  
  Not a Windows-only fix, though Windows is where it was caught: the orphan survived on POSIX too, just invisibly, because unlinking open files is permitted there so no EBUSY drew attention to it. On Windows, libuv's global job object masks the problem for node-spawned node, but not for the cases that matter — `sh`, `cmd`, `make`, and pnpm/npm shims all leave their children behind.
  
  The primitive is exported as `terminateProcessTree` / `treeKillSpawnOptions`. It is a deliberate twin of `terminateTree` in `packages/core/child-lifecycle.js`, since the orchestration tier must not import from packages; a parity test fails if the two diverge.

- [#298](https://github.com/en-dash-consulting/n-dx/pull/298) [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad) Thanks [@endash-shal](https://github.com/endash-shal)! - Detect authentication/session loss before it cascades. `@n-dx/llm-client` now exports `isAuthError(message)`, a shared predicate that recognizes both API auth failures (401/403, rejected/invalid keys, `unauthorized`) and CLI session loss (`not logged in`, `please run … login`, `/login`, expired/revoked sessions or OAuth tokens, `re-authenticate`). `classifyLLMError` uses it, so lost-session messages are now classified as `auth` with re-authentication guidance. In hench's CLI run-loop, `processErrorResult` checks for auth errors *before* the transient-retry check: auth loss is never transient, so the run now fails immediately with actionable re-auth guidance (and a distinct `auth_error` log event) instead of burning retries on a failure the user must fix.

- [#317](https://github.com/en-dash-consulting/n-dx/pull/317) [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92) Thanks [@endash-shal](https://github.com/endash-shal)! - Enforce the git-subcommand allowlist in CLI provider mode. Previously only the
  API-provider agent loop honored `guard.allowedGitSubcommands`; CLI-mode spawns
  were granted a blanket `Bash(git:*)`, which auto-approved destructive
  subcommands (`reset`, `clean`, `revert`, `push`). The Claude CLI adapter now
  grants `git` at subcommand granularity (`Bash(git commit:*)`, …) drawn from the
  guard allowlist, so destructive subcommands fall through to a permission prompt
  (denied under a non-interactive `acceptEdits` spawn). Codex remains
  sandbox-gated (no per-command allowlist). When no allowlist is present, `git`
  keeps its legacy unscoped grant.

- [#329](https://github.com/en-dash-consulting/n-dx/pull/329) [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff) Thanks [@endash-shal](https://github.com/endash-shal)! - Clear the losing timer in every bounded termination wait, so a CLI exits when its work is done.
  
  `Promise.race([waitForChildExit(child), delay(forceKillTimeoutMs)])` reads as "wait, but not forever". It also leaks: when the child wins the race, the `delay` timer is still armed, and an armed timer holds the event loop open. Nothing was waiting on it — the process simply could not exit until it fired.
  
  Measured against `sh -c "sleep 30"` with a 300 ms command timeout, before and after, no other change:
  
  | | `exec()` resolves | process exits | dead time |
  |---|---|---|---|
  | before | 432 ms | 5436 ms | ~5000 ms |
  | after | 445 ms | 446 ms | ~1 ms |
  
  The 5 s is `DEFAULT_FORCE_KILL_TIMEOUT_MS`. Any CLI that finished immediately after a command timeout sat idle for the full kill grace period before returning to the shell.
  
  Nine sites across the two twins, all of them replaced with a `raceWithTimeout` helper that clears its own timer in a `finally`:
  
  - `packages/llm-client/src/process-tree.ts` — four `waitForChildExit` races, the `taskkill` completion race, and `captureStdout`'s bare `setTimeout(finish, timeoutMs)`. That last one is the worst of the set: it is reached on every POSIX non-freeze kill via `posixDescendants` → `readProcessTable`, where `ps` returns in milliseconds but the timer is armed for the whole grace period.
  - `packages/core/child-lifecycle.js` — the `childTarget` wait adapter and both Windows tree-kill races. Same defect, and it had to be fixed twice because the orchestration tier cannot import `@n-dx/llm-client` (spawn-only rule).
  
  The polling `delay()` calls are deliberately untouched. Those are awaited directly rather than raced, so their timer always fires and never outlives its await — replacing them would add a `clearTimeout` that can never run.
  
  No behavioural change to the kill sequence itself: the same signals go out in the same order with the same bounds, and every existing termination test passes unmodified. What changes is only how long the process lingers afterwards.

- [#317](https://github.com/en-dash-consulting/n-dx/pull/317) [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92) Thanks [@endash-shal](https://github.com/endash-shal)! - Add `ndx auth` — on-demand credential verification for the active LLM vendor.
  
  The command re-runs the same provider auth preflight used by `ndx init` / `ndx config llm.vendor` and exits 0 when credentials are valid (printing the active vendor, resolved model, and "credentials valid") or 1 on failure (printing the canonical, JSON-free auth-failure guidance). It works without an initialized project — the default vendor (claude) is checked when no config exists.
  
  Every vendor's auth-failure remediation (and the flattened `authFailureMessage` used by runtime errors) now ends with the canonical verification step `Verify credentials: ndx auth`, exported from `@n-dx/llm-client` as `VERIFY_CREDENTIALS_STEP`, so users always know how to confirm a fix.

- [#329](https://github.com/en-dash-consulting/n-dx/pull/329) [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff) Thanks [@endash-shal](https://github.com/endash-shal)! - Add a BETA option to make the POSIX timeout kill definitive: freeze the process tree, prove it is frozen, then kill it. **Off by default.**
  
  It ships behind a flag because the sweep it replaces has far more mileage: the freeze path's unit coverage injects its seams, and its behaviour against real POSIX processes is not yet proven in CI. Enable per-project with `ndx config experimental.posixFreezeTreeKill true`, or for a single run with `NDX_POSIX_FREEZE_KILL=1`. `ndx config --help` documents it as BETA and NOT RIGOROUSLY TESTED so nobody turns it on unaware.
  
  The previous approach enumerated descendants and signalled them, which is inference. Its hole is reparenting: a descendant whose parent dies is adopted by init, so the pid→ppid link the enumeration depends on dissolves at exactly the moment the killing starts. The old code collected descendants *before* signalling to work around that; freezing first removes it, because reparenting only happens when a parent exits and nothing exits until enumeration is finished.
  
  On timeout, `exec` now SIGSTOPs the tree, closes over its descendants to a fixpoint — a pass that discovers nothing, rather than a fixed number of rounds — verifies every member reads as stopped in the process table, and only then SIGKILLs, leaves before parents. It terminates because SIGSTOP cannot be caught, blocked, or ignored and a stopped process cannot fork, so new arrivals can only come from processes that were still running at the previous read, and that set shrinks monotonically. When the child *is* a process-group leader the fast path skips enumeration entirely: group membership is inherited rather than listed, so `SIGSTOP` then `SIGKILL` on the group are atomic over the whole tree.
  
  SIGKILL, never SIGTERM: a stopped process does not act on SIGTERM — the signal queues until SIGCONT — so a "graceful" attempt against a frozen tree is a silent no-op. Freezing and graceful termination are therefore mutually exclusive, and this policy is opt-in via `freeze` on `terminateProcessTree`, used only for timeouts and runaways. Graceful shutdown keeps its SIGTERM grace period unchanged, and a test pins that the two policies stay distinct.
  
  Windows is unchanged. It has no pure-JS pause — libuv maps the signals it supports onto TerminateProcess, and the real equivalents all need native code — so `taskkill /T` remains a tree walk. Its failure mode is the mirror image of POSIX's and is now documented where taskkill is invoked: Windows never reparents, so a link survives its parent's death and can dangle onto a recycled pid.
  
  Known limit, recorded in the code: a deliberate double-fork daemon escapes parentage by design and no enumeration finds it. That is a policy question about whether agent-run commands may daemonize, not a detection one.

- [#298](https://github.com/en-dash-consulting/n-dx/pull/298) [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad) Thanks [@endash-shal](https://github.com/endash-shal)! - Reconcile Codex model identifiers across the config surface. Removed the dead `gpt-5.4mini` legacy alias from `LEGACY_CODEX_MODEL_ALIASES` (its target `gpt-5.4-mini` is already a direct catalog model and the non-hyphen key was never a shipped ID). The remaining legacy brand IDs (`gpt-5-codex`, `gpt-5.1-codex-max`, `gpt-5.1-codex-mini`) now match the orchestration-tier list in `init-llm.js`, with cross-reference comments pinning the two tiers together. Updated the hench vendor-compatibility error hint from the outdated `gpt-4o, o1` to current Codex models (`gpt-5.5, gpt-5.4-mini`).

- [#279](https://github.com/en-dash-consulting/n-dx/pull/279) [`18b36f7`](https://github.com/en-dash-consulting/n-dx/commit/18b36f73c0b18bdf508b956e3fb42e5bbf5aeabd) Thanks [@endash-shal](https://github.com/endash-shal)! - Refresh the Claude model catalog shown in `ndx init` and align the runtime default. Adds **Claude Fable 5** (`claude-fable-5`) and **Claude Sonnet 5** (`claude-sonnet-5`) to the selector, and promotes Sonnet 5 to the recommended default (replacing the previous-generation Sonnet 4.6 as the pre-selected model and as `DEFAULT_CLAUDE_MODEL` / `NEWEST_MODELS.claude`). Sonnet 5's 1M context window and pricing are registered for budget preflight. `claude-sonnet-4-6` remains a valid, accepted model id (kept in the context/cost maps and added to the init legacy-alias list) so existing configs and `--claude-model=claude-sonnet-4-6` keep working without warnings. Codex and Gemini catalogs are unchanged.

- [#328](https://github.com/en-dash-consulting/n-dx/pull/328) [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4) Thanks [@endash-shal](https://github.com/endash-shal)! - Self-heal can be stopped from the dashboard. The web server exposes `POST /api/commands/self-heal/stop`, which kills the managed loop process (SIGTERM) and reports it as stopped rather than failed. The Self-Heal panel shows the current iteration and phase parsed from loop output, with a Stop button while it runs.

- [#328](https://github.com/en-dash-consulting/n-dx/pull/328) [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4) Thanks [@endash-shal](https://github.com/endash-shal)! - Self-heal and n-dx workflow visibility in the dashboard. The dashboard can now run and observe the full n-dx flow: self-heal with live iteration/phase progress and a stop control, full sourcevision analysis with async progress, rex fix/reshape/CI actions with dry-run previews, a Commands reference with inline run triggers, and views for the previously UI-less requirements, adaptive-optimization, and activity-log APIs. Command references throughout the dashboard and hench prompts resolve from the project's detected CLI name.

- [#328](https://github.com/en-dash-consulting/n-dx/pull/328) [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4) Thanks [@endash-shal](https://github.com/endash-shal)! - Dashboard job progress now streams while commands run: full/targeted sourcevision analysis, data refresh, and self-heal spawn through `spawnManaged` with a new `onStdout` chunk callback, so status endpoints expose live output, refresh phases, and self-heal iteration progress mid-run instead of only after exit. The `signal` option briefly added to the buffering `exec` is removed — `spawnManaged.kill()` covers cancellation.

- [#330](https://github.com/en-dash-consulting/n-dx/pull/330) [`1146047`](https://github.com/en-dash-consulting/n-dx/commit/11460479eb2c3806de00fd3fb5a4e42e1164b056) Thanks [@endash-shal](https://github.com/endash-shal)! - Local-loop tasks reset to pending on infra failures (retryable instead of deferred), `--reset-deferred` documented in hench help, and single-item PATCH via the web API restores startedAt/completedAt timestamping and status validation.

- [#329](https://github.com/en-dash-consulting/n-dx/pull/329) [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff) Thanks [@endash-shal](https://github.com/endash-shal)! - Record every vendor CLI invocation to an append-only `claude_commands.log`.
  
  Each `claude` / `codex` spawn now appends one JSON line capturing the timestamp, vendor, binary, argv, cwd, platform, the spawning helper, and — on Windows — the fully-built verbatim command line. The log accumulates across sessions, giving a project a consistent history of what was actually run.
  
  Wired at the spawn chokepoints rather than per call site, so a single edit per tier covers everything downstream:
  
  - `packages/llm-client/src/exec.ts` `spawnCli` — covers `cli-provider.ts` (claude), `codex-cli-provider.ts` (codex), and hench's `cli-loop.ts`
  - `packages/core/win-spawn.js` `spawnCli` + `execFileSyncCli` — covers `pair-programming.js` reviewer runs and `config.js` preflight/`--version` probes
  - `packages/core/claude-integration.js` — the `ndx init` MCP registration `claude mcp add/remove` calls, which use raw `execSync` and bypass the helpers
  
  Behaviour:
  
  - **On by default**; opt out with `NDX_CLI_LOG=0` (also `false` / `no`).
  - **Path**: `<cwd>/claude_commands.log`, overridable via `NDX_CLI_LOG_PATH`. Gitignored, along with its rotated `.1` generation.
  - **Secrets redacted before the write** — values following `--api-key`/`--token`/`--password` (and the `--flag=value` form), plus standalone `sk-ant-*`, `sk-*`, `gh[pousr]_*`, and `AIza*` tokens become `<redacted>`. The log is a plain file that outlives the process, so redaction happens at write time rather than read time.
  - **One atomic single-line append per invocation**, so concurrent `ndx` processes interleave cleanly by line instead of tearing.
  - **Never throws** — an unwritable cwd, permission error, or full disk cannot turn a logging failure into a spawn failure.
  - **Rotates at 1 MB** to `claude_commands.log.1`, mirroring `.rex/execution-log.jsonl`.
  
  The implementation is duplicated as `packages/llm-client/src/cli-log.ts` and `packages/core/cli-log.js` because the orchestration tier must not import `@n-dx/llm-client` (spawn-only rule) — the same constraint that already forces the `quoteWindowsToken` twin. `tests/unit/cli-log.test.js` runs the full behavioural suite against both copies and asserts they emit byte-identical lines for a shared record table; both twins are imported from source so the parity check cannot fail on a stale `dist/`.
  
  Also adds `cli-log.js` to `@n-dx/core`'s `files` allowlist — without it the published package would import a file it does not ship.

- [#334](https://github.com/en-dash-consulting/n-dx/pull/334) [`4206697`](https://github.com/en-dash-consulting/n-dx/commit/42066975f4b7ffcec402df7446d2a0101ff929c6) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Security and modernization pass over all dependencies. Resolves all 45 `pnpm audit` findings (2 critical, 16 high) via updated direct dependencies and refreshed pnpm overrides (hono, @hono/node-server, fast-uri, ip-address, js-yaml, nanoid, postcss, qs, vite, ws, body-parser). Modernizes major tooling: TypeScript 6.0, vitest 4.1.10, ink 7, ora 9, jsdom 30, esbuild 0.28, @modelcontextprotocol/sdk 1.30, @anthropic-ai/sdk 0.117, changesets 3. Raises the supported Node.js floor from 18 to 22 (Node 18 and 20 are both end-of-life; CI already runs Node 22).

- [#323](https://github.com/en-dash-consulting/n-dx/pull/323) [`261c839`](https://github.com/en-dash-consulting/n-dx/commit/261c839396af3063f1d0f9a50657e86dd275a22d) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop quoting bare command names in the Windows cmd.exe verbatim command line so PATHEXT resolution still applies. `buildWindowsCliCommandLine` quoted every token including the binary, and a quoted command name makes cmd.exe look for an exact filename match on PATH instead of trying `.CMD`/`.EXE`/… in turn. When a PATH directory holds an extensionless file beside its shim — exactly what pnpm/npm global installs produce (`pnpm` + `pnpm.CMD`, `claude` + `claude.CMD`) — cmd found the extensionless POSIX script, failed `CreateProcess`, and exited 1 with `The system cannot find the path specified.`, making the CLI look absent on Windows. Arguments are still quoted unconditionally and binary paths containing spaces or metacharacters keep their quotes, so the GH [#68](https://github.com/en-dash-consulting/n-dx/issues/68) spaced-path handling is unchanged. Non-Windows platforms are unaffected — they use a plain `spawn` and never build a cmd.exe command line.

- [#299](https://github.com/en-dash-consulting/n-dx/pull/299) [`ab24172`](https://github.com/en-dash-consulting/n-dx/commit/ab241723f3822cca76e801d4628289b3c45b0b84) Thanks [@stevemikedan](https://github.com/stevemikedan)! - Harden CLI spawning on Windows so launching `.cmd` shims (claude, codex, rex) no longer fails. Node can't spawn a `.cmd` directly (post-CVE-2024-27980), and the previous `shell: process.platform === "win32"` workaround triggered the `[DEP0190]` deprecation and broke on paths containing spaces.
  
  - **New `spawnCli` helper** (`@n-dx/llm-client`) routes CLI binaries through `cmd.exe /d /s /c` with `windowsVerbatimArguments` and never uses `shell:true`. Argument quoting follows the Microsoft ArgvQuote / cross-spawn rules (unconditional quoting, backslash-run doubling before quotes, embedded-quote doubling) so paths with spaces and tokens with cmd.exe metacharacters (`& | < > ^ ( )`) are handled. The orchestration tier (`@n-dx/core`) carries an equivalent `win-spawn.js` twin (it cannot import `@n-dx/llm-client`), kept in lockstep by a cross-package parity test.
  - **All CLI-binary spawn sites** are routed through the helper: the claude and codex providers, the hench agent loop and its adapters, the `ndx config` CLI-path validator, `ndx pair-programming`'s reviewer, and sourcevision's `rex` invocations.
  - **Prompts are delivered via stdin** for the codex hench adapter and the pair-programming reviewer (previously passed as an argv token), preventing multi-line prompt truncation and command injection through `cmd.exe`.
  - **`diagnoseCliInvocation`** produces an actionable message when a CLI binary is missing or not invokable — distinguishing a not-found binary, a configured absolute path that doesn't exist, and a binary present on PATH but failing to run — and works from the close/non-zero-exit path on Windows (where a missing `.cmd` never raises `ENOENT`). Detection is anchored to the spawned binary so a legitimate run's own error output isn't misclassified.
  - A **regression guard test** fails CI if any CLI spawn site reintroduces the `shell:true` + args (`DEP0190`) pattern.
  
  No behavior change on macOS or Linux.

## 0.4.6

### Patch Changes

- [#243](https://github.com/en-dash-consulting/n-dx/pull/243) [`925d9a8`](https://github.com/en-dash-consulting/n-dx/commit/925d9a846e35ca8cbd98084ff5aa0152bc486f99) Thanks [@dnaniel](https://github.com/dnaniel)! - Raise the per-CLI-call timeout default from 120s to 300s. Zone-enrichment and classification prompts ask the model for several KB of JSON (1.5–2.5k output tokens), and Sonnet's time-to-first-token alone can run 30–120s before generation begins. Because `--output-format json` buffers the whole response, a slow-but-legitimate completion looks like `stdout=0B` until it finishes — and a 120s cap killed many of these mid-generation, surfacing as "claude hung past 120s". The new 300s default lets them complete; `NDX_CLAUDE_PER_CALL_TIMEOUT_MS` still overrides it.

- [#267](https://github.com/en-dash-consulting/n-dx/pull/267) [`579d831`](https://github.com/en-dash-consulting/n-dx/commit/579d831018b949938f6ad18a0a637315a2b9b352) Thanks [@stevemikedan](https://github.com/stevemikedan)! - Fix Codex CLI provider on Windows: pass prompt via stdin instead of argv. On Windows, `shell: true` routes through cmd.exe which splits unquoted multi-word arguments on spaces, causing Codex to receive a fragmented prompt. Passing `-` as the prompt argument and writing to `proc.stdin` bypasses cmd.exe argument parsing.

- [#269](https://github.com/en-dash-consulting/n-dx/pull/269) [`545d611`](https://github.com/en-dash-consulting/n-dx/commit/545d611c9a47a372ada5e9b65f2a48d034d37482) Thanks [@en-drza](https://github.com/en-drza)! - Introduced animated carolinaBlue loader and aesthetic DX improvements for long-running status and work commands.

- [#239](https://github.com/en-dash-consulting/n-dx/pull/239) [`b9570fd`](https://github.com/en-dash-consulting/n-dx/commit/b9570fd2d7528c6e315f1a1fc6b3aa33e8537da2) Thanks [@endash-shal](https://github.com/endash-shal)! - Added Google integration

## 0.4.5

### Patch Changes

- [#222](https://github.com/en-dash-consulting/n-dx/pull/222) [`75fe836`](https://github.com/en-dash-consulting/n-dx/commit/75fe8361174f0913d21b8cb7d393dca05cf5fa0f) Thanks [@endash-shal](https://github.com/endash-shal)! - reduce code size, improve skills for claude

- [#236](https://github.com/en-dash-consulting/n-dx/pull/236) [`6bdf00b`](https://github.com/en-dash-consulting/n-dx/commit/6bdf00b7af631518bbb829bb89160638b500507b) Thanks [@endash-shal](https://github.com/endash-shal)! - init changes to readmes, and startup messages

## 0.4.4

## 0.4.3

### Patch Changes

- [#229](https://github.com/en-dash-consulting/n-dx/pull/229) [`2a754b2`](https://github.com/en-dash-consulting/n-dx/commit/2a754b21efed8738ce798eb1cc231d34e668efa0) Thanks [@dnaniel](https://github.com/dnaniel)! - Republish via npm Trusted Publishing. 0.4.2 was bumped in source but never
  made it to the registry because the original NPM_TOKEN-based publish in
  the Release run for [#227](https://github.com/en-dash-consulting/n-dx/issues/227) returned E404. Workflow now uses OIDC; this
  changeset moves all six packages to 0.4.3 so they get published with
  provenance attestation.

## 0.4.2

### Patch Changes

- [#216](https://github.com/en-dash-consulting/n-dx/pull/216) [`29bd146`](https://github.com/en-dash-consulting/n-dx/commit/29bd14608135ee9b0ae1168f77226113436da67a) Thanks [@dnaniel](https://github.com/dnaniel)! - Close the child's stdin immediately when calling `exec()`. `execFile`
  pipes stdio by default, but `exec` never writes to the child's stdin —
  leaving it open caused any spawned process that reads stdin (e.g.
  `rex add`'s `readStdin()` in non-TTY mode) to hang forever waiting for
  an EOF that would never arrive. This was the root cause of the
  dashboard Quick Add timing out at 240 s with zero output from a
  daemonized `ndx start`.

- [#216](https://github.com/en-dash-consulting/n-dx/pull/216) [`29bd146`](https://github.com/en-dash-consulting/n-dx/commit/29bd14608135ee9b0ae1168f77226113436da67a) Thanks [@dnaniel](https://github.com/dnaniel)! - Correct the haiku model id. `TIER_MODELS.claude.light` and
  `MODEL_ALIASES.haiku` referenced `claude-haiku-4-20250414`, which doesn't
  exist — the API returns 404, but the Claude CLI provider hangs silently
  on the bad id instead of erroring. That caused dashboard Quick Add (which
  forces the light tier via `--fast`) to time out at 240 s with zero
  output. Updated to the dateless alias `claude-haiku-4-5` (matching the
  existing pattern used for `opus`/`sonnet`); it resolves to the latest
  Haiku 4.5 release without pinning to a snapshot that will eventually be
  deprecated.

- [#224](https://github.com/en-dash-consulting/n-dx/pull/224) [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8) Thanks [@dnaniel](https://github.com/dnaniel)! - Make `sv analyze` (and especially `--full`) substantially faster.

  - **Parallel enrichment batches.** Previously batches inside a single
    enrichment pass ran sequentially because each fed an `enrichedNames` hint
    forward to the next. That hint was advisory (collisions are resolved
    post-hoc), so batches now run via `Promise.allSettled`. On a typical
    7-zone repo this roughly halves Phase 4 wall-clock per pass.
  - **Early-exit `--full` on convergence.** The pass loop now fingerprints
    zone identity + finding/insight counts after each pass and stops as soon
    as a pass produces no observable change. Stable codebases routinely run
    4 passes today where 1–2 do all the real work; the rest were dead weight.
  - **`ZONES_PER_BATCH` 5 → 7.** Lets the typical small-to-medium project run
    in a single batch instead of two.
  - **Tightened file-header excerpts.** Per-file cap 800 → 400 chars,
    per-batch budget 6 KB → 2.5 KB. Headers are still useful as ground-truth
    for "is this documented", but the previous budget inflated the full
    prompt enough to consistently miss the 90 s per-call timeout on slower
    networks.
  - **Per-call timeout configurable + default bumped.** `claude` CLI
    invocations now default to 120 s (was 90 s) and respect
    `NDX_CLAUDE_PER_CALL_TIMEOUT_MS=<ms>` for users on slow networks /
    larger prompts. The 90 s cap was killing many legitimate-but-slow
    full-prompt completions before first byte (claude buffers stdout fully,
    so partial progress is invisible).

## 0.4.1

### Patch Changes

- [#201](https://github.com/en-dash-consulting/n-dx/pull/201) [`d512d05`](https://github.com/en-dash-consulting/n-dx/commit/d512d05fe8726aafa635f04b98275dc2520482e4) Thanks [@endash-shal](https://github.com/endash-shal)! - Adding auto-changing llm models for long runs, self-heal improvements and bug fixes.

## 0.4.0

### Minor Changes

- [#198](https://github.com/en-dash-consulting/n-dx/pull/198) [`4de9d46`](https://github.com/en-dash-consulting/n-dx/commit/4de9d46036963129b0e962e1c9aed7e0b9d87262) Thanks [@endash-shal](https://github.com/endash-shal)! - Address security findings, fix package publishing regression, and refresh documentation.

  **Security** — clears 27 of 30 Dependabot advisories:

  - `@modelcontextprotocol/sdk` ^1.25.3 → ^1.29.0 (rex, sourcevision, web) — fixes cross-client data leak via shared transport reuse (GHSA-345p-7cg4-v4c7) plus transitive `hono`, `@hono/node-server`, `path-to-regexp`, `ajv`, and `qs` advisories.
  - `@anthropic-ai/sdk` ^0.85.0 → ^0.94.0 (hench, llm-client) — fixes insecure default file permissions in the local-filesystem memory tool (GHSA-p7fg-763f-g4gf).
  - `vitest` ^4.0.18 → ^4.1.5 (root) — fixes transitive `vite` and `picomatch` advisories.
  - Adds range-scoped `pnpm.overrides` for `picomatch`, `postcss`, `hono`, `@hono/node-server`, `ajv`, `path-to-regexp`, `qs`, and `vite` to pin patched versions in transitive trees the resolver would otherwise leave on older cached versions.

  Audit drops from 11 high / 21 moderate / 2 low to 1 high / 2 moderate. The remaining advisories (rollup, esbuild, vite reached via `vitepress`) are dev-server-only docs-build vulns deferred to a follow-up.

  **Packaging regression guard** — moves `assistant-assets/` under `packages/core/` so it ships inside the published `@n-dx/core` tarball, and adds two e2e tests to prevent recurrence:

  - `tests/e2e/published-assets-bundled.test.js` — asserts `pnpm pack` includes the assistant-assets payload.
  - `tests/e2e/published-package-loadability.test.js` — installs each packed tarball into a clean fixture and verifies CLIs load.

  **Docs** — README, getting-started, and quickstart updates with screenshots in `documentation/` to walk through `ndx init`, `analyze`, `plan`, `work`, `status`, `start`, `ci`, and `self-heal`.

## 0.3.4

### Patch Changes

- [#197](https://github.com/en-dash-consulting/n-dx/pull/197) [`3aabfef`](https://github.com/en-dash-consulting/n-dx/commit/3aabfefc59c0e6246767e1af0ee4e0ddf0ce8307) Thanks [@endash-shal](https://github.com/endash-shal)! - added more documentation changes

## 0.3.3

## 0.3.2

## 0.3.1

## 0.3.0

### Patch Changes

- [#167](https://github.com/en-dash-consulting/n-dx/pull/167) [`9ce5ee5`](https://github.com/en-dash-consulting/n-dx/commit/9ce5ee50f9c2a8f90099f2a0fed17475441d55c7) Thanks [@endash-shal](https://github.com/endash-shal)! - more documentation additions and sourcevision token optimizations

- [#168](https://github.com/en-dash-consulting/n-dx/pull/168) [`04c8310`](https://github.com/en-dash-consulting/n-dx/commit/04c8310e0ea15eb329b4839b71518d015f5f755f) Thanks [@endash-shal](https://github.com/endash-shal)! - Vendor-aware batch construction and response handling in self-heal

  - **`llm-client`**: Add `VENDOR_CONTEXT_CHAR_LIMITS` — per-vendor safe prompt size constants (claude: 640K chars, codex: 400K chars) derived from each vendor's context window.
  - **`hench/summary.ts`**: Recognise Codex CLI tool names (`shell`, `str_replace_editor`, `create_file`) in `buildRunSummary`. Fixes IC-1: file-change tracking now works for Codex runs.
  - **`hench/cli-loop.ts`**: Bound the brief text to `VENDOR_CONTEXT_CHAR_LIMITS[vendor]` before each dispatch. Uses the vendor/model resolver from `llm-gateway` rather than a Claude-specific constant.
  - **`hench/shared.ts`**: When `toolCalls` is empty in self-heal mode, fall back to `git diff --name-only HEAD` to populate `filesChanged`. Fixes IC-2: the mandatory test gate now runs for Codex (which does not emit structured tool events).

- [#168](https://github.com/en-dash-consulting/n-dx/pull/168) [`04c8310`](https://github.com/en-dash-consulting/n-dx/commit/04c8310e0ea15eb329b4839b71518d015f5f755f) Thanks [@endash-shal](https://github.com/endash-shal)! - Added more codex fixes, added full codex integration and other smaller fixes

## 0.2.3

### Patch Changes

- [#155](https://github.com/en-dash-consulting/n-dx/pull/155) [`46184f2`](https://github.com/en-dash-consulting/n-dx/commit/46184f2130fef7c6394a2dba1581e3c350b3b817) Thanks [@endash-shal](https://github.com/endash-shal)! - model and quality of experience improvements

## 0.2.2

### Patch Changes

- [#138](https://github.com/en-dash-consulting/n-dx/pull/138) [`deb1b73`](https://github.com/en-dash-consulting/n-dx/commit/deb1b731a25ae3b97e833ecff82b5fa5e9045bba) Thanks [@endash-shal](https://github.com/endash-shal)! - This change optimizes some code, adds timeouts and big fixes for major use cases. No new functionality is added.

## 0.2.1

## 0.2.0

## 0.1.9

### Patch Changes

- [#106](https://github.com/en-dash-consulting/n-dx/pull/106) [`616c799`](https://github.com/en-dash-consulting/n-dx/commit/616c799ef0ef2ed9f96acadb6ba5540270a07a82) Thanks [@ryrykeith](https://github.com/ryrykeith)! - ### SourceVision

  - Go language support: import graph analysis, zone detection, route extraction, archetype classification
  - Multi-language project detection (Go + TypeScript coexistence)
  - Database package detection and Architecture view panel (194 known packages across Go/Node/Python)
  - Handler → Database flow tracing in Architecture view
  - Architecture view layout improvements for long Go module paths

  ### Rex

  - Go module scanner (`go.mod` dependency parsing)
  - Go-aware analysis pipeline integration

  ### Hench

  - Go test runner support
  - Go-specific agent planning prompts
  - Go guard defaults in schema

  ### Web Dashboard

  - Database Layer panel in Architecture view
  - Handler → DB Flows panel with BFS path tracing
  - Bar chart label improvements (wider labels, SVG tooltips, smart truncation)
  - Table cell overflow handling for long package names

  ### LLM Client

  - Schema updates supporting Go language constructs

- [#98](https://github.com/en-dash-consulting/n-dx/pull/98) [`d940a48`](https://github.com/en-dash-consulting/n-dx/commit/d940a48af8ca288642efebf90a5786ee59bf6a88) Thanks [@dnaniel](https://github.com/dnaniel)! - ### Rex

  - Add `withTransaction` API for safe concurrent PRD writes with file locking
  - Add `level` field to `edit_item` MCP tool for changing item hierarchy levels
  - Fix LLM reshape response parsing with action normalization and lenient fallback
  - Fix `--mode=fast` being ignored when `--accept` is passed to `reorganize`
  - Extract shared archive module for prune/reshape/reorganize
  - Add reorganize archiving (removed items preserved in `.rex/archive.json`)
  - Proactive structure: MCP schema coverage audit test

  ### Hench

  - Show auto-selection reasoning in run header (why task was chosen, skipped counts, unblock potential)
  - Show prior attempt history in task card (retry count, last status)
  - Classify changes in run summary (code/test/docs/config/metadata-only)

  ### Web Dashboard

  - Default to showing all PRD items (fixes blank page for 100% complete projects)
  - Remove redundant StatusFilter, wire status chips to tree visibility
  - Smart collapse: tree starts closed when no active work
  - Hide view-header, promote breadcrumb as page title
  - Show sibling page icons in collapsed sidebar rail
  - Move command buttons (Add, Prune) inline into search row
  - Add filtered-empty state messaging

  ### CLI

  - Surface all package commands through `ndx` (validate, fix, health, report, verify, update, remove, move, reshape, reorganize, prune, next, reset, show)
  - Helpful error when running orchestrator commands on package CLIs
  - Workflow-based `ndx --help` grouping (no package names in primary help)
  - Skip provider prompt on re-init when config exists
  - Unified init status report
  - Branded ASCII art CLI header

  ### Docs

  - New 5-minute quickstart tutorial
  - New troubleshooting guide (7 common issues)
  - Commands reference rewritten by workflow stage

  ### Infrastructure

  - `@n-dx/core` included in release workflow (synced version + auto-publish)
  - `/ndx-reshape` skill for PRD hierarchy restructuring
  - `/ndx-capture` skill updated with automatic parent placement and dependency wiring

- [#99](https://github.com/en-dash-consulting/n-dx/pull/99) [`17e486a`](https://github.com/en-dash-consulting/n-dx/commit/17e486a391d85a65e62d231539bff0a2ee212dc8) Thanks [@dnaniel](https://github.com/dnaniel)! - ### Rex

  - Proactive PRD structure health checks with configurable thresholds
  - Post-write health warnings on `rex add` and `rex analyze`
  - Structure health gate in `ndx ci` (fails below score 50)

  ### Web Dashboard

  - Checkbox multi-select: hover reveals checkbox, click row opens detail panel
  - Remove Edit icon from tree rows (detail panel handles editing)
  - Completion timeline view with date range filters (today/week/month/all)

  ### CLI

  - Fix release workflow: use `npx` for changeset commands (pnpm script resolution bug)

## 0.1.8
