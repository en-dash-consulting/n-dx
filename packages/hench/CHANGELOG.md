# @n-dx/hench

## 1.0.5

### Patch Changes

- [#1308](https://github.com/en-dash-consulting/n-dx/pull/1308) [`6f07567`](https://github.com/en-dash-consulting/n-dx/commit/6f075678b3a98b9462bf2005f9edf8d06b51e3ca) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Token totals of new `ndx work` runs with a review can be higher than before, because every review and fix session now stays in the total.
  
  While a run was active, its record was refreshed every 30 seconds from the main work session alone, which dropped the review and fix sessions already added. In two real runs about half of the tokens were missing. This affected runs with fix rounds, runs that waited for approval under `--approve-diff` after their review, and runs whose reviewer was resumed once to write its report.
  
  The higher numbers show in the token counts of PRD items and of runs in the dashboard, in the `ndx usage` totals, in `hench show` and `hench status`, and in the token budgets n-dx suggests from past runs.
  
  Costs by model do not change, because they come from the per-turn rows, which were complete. `hench.tokenBudget` is enforced as before, on the task's work before its review. Runs already saved keep their old, lower totals.

- [#1315](https://github.com/en-dash-consulting/n-dx/pull/1315) [`4492a71`](https://github.com/en-dash-consulting/n-dx/commit/4492a713991d2e7d33396470c8ee90fa6ea9c9a9) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work` runs with pair-review fix rounds now reach `hench.maxCostUsdPerRun` and `hench.maxCostUsdPerDay` sooner, because the cost of each fix session counts toward both limits.
  
  Action needed: if you set either limit close to what runs with fix rounds cost, raise it with `ndx config hench.maxCostUsdPerRun <usd> .` or `ndx config hench.maxCostUsdPerDay <usd> .`.
  
  Before, a run's spend counted the executor's work and the reviews but left out the sessions that fix what a reviewer found, so the run could start another session after passing a limit.
  
  When a limit stops a fix session or a later review, the run fails, its review result names the limit, and the task is not completed. The work is kept. With `--review-optional` the run can still complete if the limit stopped a review, but not if it stopped a fix session, because must-fix findings are still open.
  
  Runs without fix rounds count the same usage as before. The rounding fix also applies to them when their spend lands exactly on a limit.

- [#1315](https://github.com/en-dash-consulting/n-dx/pull/1315) [`36ff7fd`](https://github.com/en-dash-consulting/n-dx/commit/36ff7fdedf526a9ddbcf190d7bc79c5e921ee90c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - An `ndx work` run whose spend lands exactly on `hench.maxCostUsdPerRun` or `hench.maxCostUsdPerDay` now stops there.
  
  Before, rounding in the sum of session prices could leave the total a tiny fraction of a cent below the limit, so one more session or model request could start. Spend within a billionth of a limit now counts as having reached it.

- [#1315](https://github.com/en-dash-consulting/n-dx/pull/1315) [`986d303`](https://github.com/en-dash-consulting/n-dx/commit/986d303cf029a56715ec02c368ca201d0c287630) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Dependency updates with no intended behavior change.
  
  `@anthropic-ai/sdk` ^1.24.0 → ^1.25.0 (llm-client, hench) and `vite` ^8.4.5 → ^8.4.6 (graview-face).

- [#1277](https://github.com/en-dash-consulting/n-dx/pull/1277) [`e9b0880`](https://github.com/en-dash-consulting/n-dx/commit/e9b08808de420e68f2b8a153e0f9d4ee0d75b5a5) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `rex` and `hench` commands start faster from an npm install: each CLI now loads from a single bundle instead of hundreds of separate modules.
  
  The release bundles `dist/cli/index.js` and adds its shared chunks under `dist/bundle/`. The other `dist/` modules are unchanged, so importing `@n-dx/rex` or `@n-dx/hench` as a library works as before. Command behaviour and output are unchanged.
- Updated dependencies [[`986d303`](https://github.com/en-dash-consulting/n-dx/commit/986d303cf029a56715ec02c368ca201d0c287630), [`e9b0880`](https://github.com/en-dash-consulting/n-dx/commit/e9b08808de420e68f2b8a153e0f9d4ee0d75b5a5), [`0cbde5f`](https://github.com/en-dash-consulting/n-dx/commit/0cbde5f4db3434802c03be6a77449566a419b238), [`457c887`](https://github.com/en-dash-consulting/n-dx/commit/457c887ef49bd9c1950a3862e972e77fe5f7ec31), [`ab27c3a`](https://github.com/en-dash-consulting/n-dx/commit/ab27c3aa6d2c23ab16949b104e051bdec0bf9cf3), [`cd1b12e`](https://github.com/en-dash-consulting/n-dx/commit/cd1b12ed2b1437a31493aa3e2e6df188931c8db0), [`c6fb2ec`](https://github.com/en-dash-consulting/n-dx/commit/c6fb2ec3585a239426f5d3132d97f85240f95a5d), [`d714813`](https://github.com/en-dash-consulting/n-dx/commit/d714813b6218d8991d608d23237cff96ec0597ad)]:
  - @n-dx/llm-client@1.0.5
  - @n-dx/rex@1.0.5

## 1.0.4

### Patch Changes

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

- [#1301](https://github.com/en-dash-consulting/n-dx/pull/1301) [`a1af654`](https://github.com/en-dash-consulting/n-dx/commit/a1af654ee903615fe0cafe9227c880b7802fcee1) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A run reviewed by another model now shows that model's price for the review in PRD item costs and dashboard costs.
  
  Those costs priced the whole run at the run's own model, so they could differ from the spend caps for the same run. Each turn is now priced at the model that used it, and any usage no turn covers is priced at the run's model. `ndx usage` and the dashboard's utilization page now use that rule for uncovered usage too; before, `ndx usage` priced it at a default rate and the utilization page left it out of the cost.
  
  Costs of runs already recorded change with this. Token counts do not.

- [#1265](https://github.com/en-dash-consulting/n-dx/pull/1265) [`0204551`](https://github.com/en-dash-consulting/n-dx/commit/0204551e947343fbf8ef048449acbc8d259ea5cc) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: tests that start processes retry their temp-directory removal, so a Windows `EBUSY` at teardown no longer fails a passing test.
  
  One helper, `tests/temp-dir.mjs`, retries 10 times 100 ms apart, then warns on Windows for a lock error (`EBUSY`, `EPERM`, `ENOTEMPTY`) and throws for anything else; the package helpers delegate to it. The branch-health integration tests wait for the git commands they started before removing anything. `tests/e2e/temp-dir-removal-policy.test.js` fails a test file that starts a process, directly or through one of the repository's process wrappers, and removes a directory recursively without retrying.
- Updated dependencies [[`4488c78`](https://github.com/en-dash-consulting/n-dx/commit/4488c78b551e09ee9212eba7913b635c22bc2f80), [`b998cf8`](https://github.com/en-dash-consulting/n-dx/commit/b998cf8641484714f024d655632d32aba1f21c04), [`1c908ff`](https://github.com/en-dash-consulting/n-dx/commit/1c908ffd920fa6842142f3bdb6cbcc5188ebcb70), [`a75295b`](https://github.com/en-dash-consulting/n-dx/commit/a75295ba493cb0da6c0e1469a43889931390f02a), [`d39d897`](https://github.com/en-dash-consulting/n-dx/commit/d39d89775fcdc549d96507fbacd1cd62fcd5de3e), [`2cf2d13`](https://github.com/en-dash-consulting/n-dx/commit/2cf2d13fcf35003e5c6dd5e419f222ff02fdeda4), [`fd2d9dd`](https://github.com/en-dash-consulting/n-dx/commit/fd2d9ddd3790a09a20cc0619126685151c0a7c64), [`16121a9`](https://github.com/en-dash-consulting/n-dx/commit/16121a9a868e2e54e6f6060aae07891135c0612c), [`a1af654`](https://github.com/en-dash-consulting/n-dx/commit/a1af654ee903615fe0cafe9227c880b7802fcee1), [`0204551`](https://github.com/en-dash-consulting/n-dx/commit/0204551e947343fbf8ef048449acbc8d259ea5cc)]:
  - @n-dx/llm-client@1.0.4
  - @n-dx/rex@1.0.4

## 1.0.3

### Patch Changes

- [#1259](https://github.com/en-dash-consulting/n-dx/pull/1259) [`57dabb4`](https://github.com/en-dash-consulting/n-dx/commit/57dabb4ecd7deea508cf1e9f968d349026d6871d) Thanks [@endash-shal](https://github.com/endash-shal)! - Test-only: the Codex scratch integration test retries its temp-dir removal, so a Windows `EBUSY` no longer fails it.

- [#1256](https://github.com/en-dash-consulting/n-dx/pull/1256) [`ec02f6d`](https://github.com/en-dash-consulting/n-dx/commit/ec02f6dd9656a21e66ded3d48f2522e25c8b725c) Thanks [@dependabot](https://github.com/apps/dependabot)! - Dependency updates with no intended behavior change.
  
  `@anthropic-ai/sdk` ^1.20.0 → ^1.24.0 (llm-client, hench), `@modelcontextprotocol/sdk` ^1.32.2 → ^1.32.3 (rex, sourcevision, web), `web-tree-sitter` 0.27.2 → 0.27.3 (lang-runtime), and `react-router-dom` ^7.18.7 → ^7.18.8 and `vite` ^8.4.1 → ^8.4.5 (graview-face).
- Updated dependencies [[`55dd59d`](https://github.com/en-dash-consulting/n-dx/commit/55dd59d81f50148dbad65b09101cafdeffd9a83e), [`ec02f6d`](https://github.com/en-dash-consulting/n-dx/commit/ec02f6dd9656a21e66ded3d48f2522e25c8b725c)]:
  - @n-dx/llm-client@1.0.3
  - @n-dx/rex@1.0.3

## 1.0.2

### Patch Changes

- [#1205](https://github.com/en-dash-consulting/n-dx/pull/1205) [`f8a66d9`](https://github.com/en-dash-consulting/n-dx/commit/f8a66d9af743e39b2c65c30ad5c09704a4a07593) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Claude API calls to Anthropic now send the API key as `Authorization: Bearer`; a custom `claude.api_endpoint` or `ANTHROPIC_BASE_URL` gateway still receives `x-api-key` and no `Authorization`.
  
  The Anthropic SDK moves to 1.x, which authenticates with a Bearer header by default. Anthropic accepts both forms, but a gateway may read only `x-api-key`, so the Claude API clients n-dx builds through the SDK (the API provider and API key validation in `@n-dx/llm-client`, and hench's API loop and failover) keep the old header whenever `claude.api_endpoint` is configured or `ANTHROPIC_BASE_URL` is set. A configured `claude.api_endpoint` takes precedence over the variable. Nothing needs changing in an existing setup.

- [#1206](https://github.com/en-dash-consulting/n-dx/pull/1206) [`99c684b`](https://github.com/en-dash-consulting/n-dx/commit/99c684bfbf42843446e95f593b5afbfac1772692) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A dashboard `--loop`, `--iterations` or epic-by-epic run now finishes its current task and pauses while the hub holds new work for an update, then resumes where it stopped.
  
  Between tasks, a run the hub's project server started reads the hub's hold file (`update-hold.json` in the per-user n-dx directory). While a hold is in force it stops before choosing the next task, says it stopped for an update and how many tasks are left, and exits cleanly. The dashboard records the run as paused, not failed or completed. Live lists it under "Paused for an update" and the job tray shows it paused. Once the hold is released, the hub puts it back at the head of its queue with the same options and mode, and the run resumes without repeating a finished task. Stop on a paused run removes it.
  
  A run started from a terminal never reads the hold and is unaffected. A missing, expired or unreadable hold file means no hold.

- [#1181](https://github.com/en-dash-consulting/n-dx/pull/1181) [`8fbeca4`](https://github.com/en-dash-consulting/n-dx/commit/8fbeca4ce07d843e9e6c1265aa2f9b3f29899047) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `hench`'s dead-code analyzer no longer depends on another package having installed TypeScript: hench now declares the compiler it loads.
  
  The analyzer imported `typescript` at run time while hench listed it only as a development dependency, so it worked only when a neighbouring package's copy happened to be resolvable. It now loads the TypeScript 6 compiler API from `@typescript/typescript6`, a runtime dependency of hench.

- [#1217](https://github.com/en-dash-consulting/n-dx/pull/1217) [`6e2e6b2`](https://github.com/en-dash-consulting/n-dx/commit/6e2e6b263d7b32f0e0df5ce5440adbc6b7a23b76) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: the hench suite now fails, by name, any test file that leaves a run's events file or run log open, instead of failing an unrelated test at random on Node 26.

- [#1216](https://github.com/en-dash-consulting/n-dx/pull/1216) [`33b0f43`](https://github.com/en-dash-consulting/n-dx/commit/33b0f4344a038b1bd3700611a2e6490c1a12a750) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx config hench.skipFullTestGate true` now turns off the full test gate; before, the setting was saved to `.hench/config.json` and silently ignored.
  
  Action needed: if `.hench/config.json` already has `"skipFullTestGate": true`, runs now skip the gate. Remove the key (or set it to `false`) to keep the gate.
  
  The config schema did not declare `skipFullTestGate`, `planOnlyMaxRetries` or `selfHeal`, and loading `.hench/config.json` dropped every undeclared key. The same keys in `.n-dx.json` were already honored. A non-boolean `skipFullTestGate` in `.hench/config.json` is now refused like any other invalid field.

- [#1217](https://github.com/en-dash-consulting/n-dx/pull/1217) [`dc2b3b7`](https://github.com/en-dash-consulting/n-dx/commit/dc2b3b7449141135e52a658c10b3c8d6954e0cab) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: five hench agent tests now end the runs they start, so the suite no longer fails at random on Node 26 with a FileHandle garbage-collection error.

- [#1184](https://github.com/en-dash-consulting/n-dx/pull/1184) [`7c1ab4b`](https://github.com/en-dash-consulting/n-dx/commit/7c1ab4b6b2f1f108496c979f0224ad2d8a147947) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work` and `hench show` now show how Hench chose the test command, how long it waited and ran, and why a check failed.
  
  New run records keep the command source, exit result and a short failure reason when available. A test that could not start stays distinct from a failing suite.
  
  If the launcher reports excluded required tests, the gate fails even when the command exits successfully. The run lists the affected files and the reason. A partial retry cannot turn the omission into a pass.

- [#1258](https://github.com/en-dash-consulting/n-dx/pull/1258) [`cd0a6a8`](https://github.com/en-dash-consulting/n-dx/commit/cd0a6a8b0a909436308cd7ca664ebf0e03af84df) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: every package e2e test that starts an n-dx CLI now builds the child's environment with the hermetic test harness.
  
  The last files on the spawn policy's exemption list are converted and the list is gone, and llm-client's credential store test now starts the credentials CLI and its writer processes through the harness too. The policy test fails any package e2e file that starts one of our CLIs, by a path it recognizes, without `hermeticEnv` or `withHarnessEnv`; it now also recognizes a `"cli/<name>.js"` path joined onto a dist directory held in a variable.

- [#1257](https://github.com/en-dash-consulting/n-dx/pull/1257) [`1f60f98`](https://github.com/en-dash-consulting/n-dx/commit/1f60f9883ff5dad0d44d4664faad0fcd4046ba9a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Internal: the process-timeout tests no longer fail on a slow host when their helper program had not started before the timeout fired.
  
  An attempt whose helper never started is inconclusive and runs once more with a wider window; a helper that started and survived the kill still fails at once. The vendor-session identity test is split in three so each stays well inside its time limit.

- [#1184](https://github.com/en-dash-consulting/n-dx/pull/1184) [`770c274`](https://github.com/en-dash-consulting/n-dx/commit/770c274f51d2f982fc2efe0c8808ca2d2125d646) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work` can run validation checks that read tracked files and diffs in a linked Git worktree.
  
  Hench verifies the link in both directions before granting read access to selected Git metadata. The checks recognize the default merge drivers installed by `ndx init` and desktop worktree settings such as `core.untrackedCache`. When Git cannot read a refused worktree, Hench identifies the link, file or configuration line to inspect without printing private values. The validation process cannot write to the external Git directory.

- [#1184](https://github.com/en-dash-consulting/n-dx/pull/1184) [`b813197`](https://github.com/en-dash-consulting/n-dx/commit/b8131972b843b11e09f4779b5d58a5fd78cabd48) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work` now tells test launchers when a complete run is required.
  
  Hench sets `NDX_TEST_GATE_REQUIRED=1` for the mandatory command and its retry. A launcher can stop with a clear failure if a required test needs an unavailable local socket.

- [#1227](https://github.com/en-dash-consulting/n-dx/pull/1227) [`c1c977a`](https://github.com/en-dash-consulting/n-dx/commit/c1c977abd8469c93f910d7a46bf19401128e65c5) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Sandboxed agent commands (`ndx work`'s test gate, validation commands, typecheck and commit hooks) can now start and reach their own localhost servers, under the new default `sandbox.network: "loopback"`.
  
  Action needed: to keep denying loopback on macOS, set `sandbox.network` to `none` with `ndx config sandbox.network none .` (or `NDX_SANDBOX_NETWORK=none`; local or user config only).
  
  `loopback` allows binding, accepting and connecting on localhost and Unix sockets. Other hosts, DNS and the Docker and ssh-agent sockets stay denied. Before this, the default `none` also blocked localhost, so every test suite that starts a local server failed inside the sandbox.
  
  On macOS Seatbelt limits Unix sockets to the project and scratch directories. On Linux `loopback` is a private per-run network namespace (IP and abstract Unix sockets), so nothing on the host's loopback is reachable, and `none` is the same namespace there; pathname Unix sockets are limited only by what the sandbox's mounts make writable: the project, scratch and the host validation slot. On macOS Seatbelt can name an exact port but not a range or the run's own ephemeral listeners, so `loopback` reaches every listener on the machine's loopback, including other worktrees' dev servers and the hub. That is the accepted trade-off; set `none` to deny loopback on macOS.
  
  A repository still cannot set the value: a tracked `.n-dx.json` or a committed `.n-dx.local.json` is ignored. `ndx config sandbox.network` accepts `loopback`, and the run's posture line reads `tool network loopback` by default. The vendor CLI's network is unchanged.

- [#1110](https://github.com/en-dash-consulting/n-dx/pull/1110) [`b5d2a3a`](https://github.com/en-dash-consulting/n-dx/commit/b5d2a3aab73568ca335b54b3124b279672552cfb) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work` now names the sandbox when a confined Claude CLI cannot sign in, and leaves the task pending instead of deferred.
  
  A run whose CLI printed "Not logged in" or "Authentication failed … Invalid or expired credentials" used to end with "No recorded signal explains this run's failure." It now classifies as a vendor auth failure. When hench's sandbox confined the CLI, the verdict says the sandboxed CLI could not read its login and suggests `CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`, or `NDX_SANDBOX=off`; otherwise it still says to re-authenticate. The run record carries the new `vendorCliSandbox` field the verdict reads.

- [#1258](https://github.com/en-dash-consulting/n-dx/pull/1258) [`5feeb35`](https://github.com/en-dash-consulting/n-dx/commit/5feeb35c1cff3153cb5cae7d57170d419018e800) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: every test worker now gets its own throwaway `CLAUDE_CONFIG_DIR`, so n-dx's suites no longer read the developer's or runner's real `~/.claude.json` or `~/.claude/`.
  
  The hermetic harness used to clear the variable in the worker while keeping the real home, so in-process code resolved Claude Code's config through the home directory. The worker and the CLIs it spawns now share one directory under the worker's temp root. Tests that need the variable unset set it up themselves and restore it afterwards.

- [#1217](https://github.com/en-dash-consulting/n-dx/pull/1217) [`46011a2`](https://github.com/en-dash-consulting/n-dx/commit/46011a260ad91c033e22792aeb226a8cd0349607) Thanks [@ryrykeith](https://github.com/ryrykeith)! - When `ps` is refused, as inside a macOS sandbox, stopping a command now still finds and stops child processes that started a process group of their own.
  
  On Linux the process table is read from `/proc` first, with no subprocess, then `ps`. On macOS `ps` is tried first, then `/usr/sbin/lsof`, then `pgrep -P`. Under hench's own Seatbelt profile setuid `ps` cannot run and `pgrep` is refused too, because it needs the `com.apple.sysmond` service the profile does not grant. `lsof` works there. Windows is unchanged. A lookup that fails, prints nothing, or lists neither n-dx's own process nor the one being stopped counts as unread, never as "no children". `lsof` and `pgrep` report no process state, so a kill that used them is never reported as fully confirmed.

- [#1217](https://github.com/en-dash-consulting/n-dx/pull/1217) [`f29e08e`](https://github.com/en-dash-consulting/n-dx/commit/f29e08e855da027f36372bc00f6b70e4984e0918) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Internal: `terminateProcessTree` and `terminateOwnTree` now resolve a `TreeKillResult` saying whether the process table was read.
  
  A refused, failed, timed-out or empty `ps` used to read as "no children". The result now reports the table as unread and names the failed lookup. The kill still signals the process group and the direct child. `TreeKillResult` and `FailedProcessLookup` are exported from `@n-dx/llm-client`.

- [#1217](https://github.com/en-dash-consulting/n-dx/pull/1217) [`cc6f63f`](https://github.com/en-dash-consulting/n-dx/commit/cc6f63f42e4b716fb6adf86ff4dec3e2d3d2aaf4) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work` now warns when stopping a test gate or the agent could not read the process table, naming the refused command (for example `ps`), since child processes may still be running.
  
  The test gate's timeout message keeps its wording and adds the warning on a new line. An interrupt, timeout, turn-cap, plan-mode or livelock stop of the vendor CLI prints it through hench's output. A table read with process state prints nothing. `exec` results carry the tree kill's result as an optional `treeKill` field after a timeout or abort kill, and `describeIncompleteTreeKill` is exported from `@n-dx/llm-client`.

- [#1206](https://github.com/en-dash-consulting/n-dx/pull/1206) [`06960f9`](https://github.com/en-dash-consulting/n-dx/commit/06960f902349775b76f2279f94b0b5b703abd201) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A dashboard run is shown paused for an update only when it actually stopped for one, never because the agent's output contained the outcome text.
  
  A run that stops between tasks for the hub's update hold now records that in a file of its own, which only dashboard and epic-by-epic runs are given, instead of a line on stdout. Agent text and tool output go to stdout, so a line there could make a finished single run come back as a `--loop` after the update. A single run is never paused, and a run of a fixed count resumes with no more tasks than it asked for.

- [#1194](https://github.com/en-dash-consulting/n-dx/pull/1194) [`2761bb0`](https://github.com/en-dash-consulting/n-dx/commit/2761bb01d1f9944c7230310ae627f512796224f7) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `NDX_VALIDATION_SLOTS` lets the host validation slot (`hench.testGate.hostSlot`) admit several test runs at once on one machine, instead of queueing every worktree's gate behind one.
  
  Set it once per machine in your shell profile, a whole number from 1 to 64, for example `export NDX_VALIDATION_SLOTS=3` beside `export NDX_TEST_MAX_WORKERS=4` on a 10-core machine. Unset or empty keeps today's one run at a time. Any other value (`0`, `-1`, `2.5`, `abc`, `65`) prints a warning once and is read as 1. Hench passes the variable to the test commands it runs and to the vendor CLI session.
  
  Run 2 and up each hold a `lane-<k>/holder.json` under the slot directory; the first still holds the slot directory's own `holder.json`, so an older n-dx build on the same machine counts as one of the runs and never shares it. With more than one slot, a waiting run prints `Waiting for one of <N> validation slots, held by …` and lists every holder. `ndx config --help` documents the variable next to `hench.testGate.hostSlot`.

- [#1110](https://github.com/en-dash-consulting/n-dx/pull/1110) [`0111262`](https://github.com/en-dash-consulting/n-dx/commit/01112620f74f0b06bc05eee06beaa0655aec9ea9) Thanks [@ryrykeith](https://github.com/ryrykeith)! - On macOS, `ndx work` runs the Claude CLI inside its sandbox without failing with "Not logged in": the CLI can read its keychain login again.
  
  Every keychain lookup opens the Security framework's per-user MDS cache, `$(getconf DARWIN_USER_CACHE_DIR)mds`, read-write. The vendor-cli sandbox left it read-only, so the lookup failed with "A Module Directory Service error has occurred". That one folder is now writable to the Claude CLI only; the tool sandbox, the rest of `/private/var/folders` and `~/Library/Keychains` (still read-only) are unchanged. When `getconf` fails or the folder is missing, the sandbox is built as before.
  
  `@n-dx/llm-client`'s Seatbelt profile builder opens the folder itself for the vendor CLI.
- Updated dependencies [[`f8a66d9`](https://github.com/en-dash-consulting/n-dx/commit/f8a66d9af743e39b2c65c30ad5c09704a4a07593), [`f5391f2`](https://github.com/en-dash-consulting/n-dx/commit/f5391f22f29be1aa80e6793be5bb9b8e6060eca6), [`f8a66d9`](https://github.com/en-dash-consulting/n-dx/commit/f8a66d9af743e39b2c65c30ad5c09704a4a07593), [`3686383`](https://github.com/en-dash-consulting/n-dx/commit/368638327b006f10cf861e989ef72faa195eac58), [`99c684b`](https://github.com/en-dash-consulting/n-dx/commit/99c684bfbf42843446e95f593b5afbfac1772692), [`cd0a6a8`](https://github.com/en-dash-consulting/n-dx/commit/cd0a6a8b0a909436308cd7ca664ebf0e03af84df), [`1f60f98`](https://github.com/en-dash-consulting/n-dx/commit/1f60f9883ff5dad0d44d4664faad0fcd4046ba9a), [`4e97acc`](https://github.com/en-dash-consulting/n-dx/commit/4e97accb8248a3366eb826006b356940e9f08aca), [`74317ce`](https://github.com/en-dash-consulting/n-dx/commit/74317ce1f97742ee28f7d9cbd3ea64002a398d2a), [`79fd4d6`](https://github.com/en-dash-consulting/n-dx/commit/79fd4d6a6db38e9bc572dcd5a3317ebcc41e32d6), [`de685bc`](https://github.com/en-dash-consulting/n-dx/commit/de685bc5ed685b2c78c01d4431d31eefeaea0a9d), [`b202d98`](https://github.com/en-dash-consulting/n-dx/commit/b202d9860b29ebac578209df35cb1bde5e6893d9), [`e1a3bcb`](https://github.com/en-dash-consulting/n-dx/commit/e1a3bcbd2b44fb713b2f92390587e54a580d4813), [`c1c977a`](https://github.com/en-dash-consulting/n-dx/commit/c1c977abd8469c93f910d7a46bf19401128e65c5), [`09a2cd9`](https://github.com/en-dash-consulting/n-dx/commit/09a2cd9a3a152698add4eb1ce65353340def55c8), [`442dd78`](https://github.com/en-dash-consulting/n-dx/commit/442dd788d6f385d01abafd185a5ccb5d6212c024), [`442dd78`](https://github.com/en-dash-consulting/n-dx/commit/442dd788d6f385d01abafd185a5ccb5d6212c024), [`7b933fe`](https://github.com/en-dash-consulting/n-dx/commit/7b933fe3c469f9eae1fe0cbf6dd4a753f040baba), [`bd9f90c`](https://github.com/en-dash-consulting/n-dx/commit/bd9f90c6099e58c758721daf2872870a6c3d9b7b), [`46011a2`](https://github.com/en-dash-consulting/n-dx/commit/46011a260ad91c033e22792aeb226a8cd0349607), [`f29e08e`](https://github.com/en-dash-consulting/n-dx/commit/f29e08e855da027f36372bc00f6b70e4984e0918), [`cc6f63f`](https://github.com/en-dash-consulting/n-dx/commit/cc6f63f42e4b716fb6adf86ff4dec3e2d3d2aaf4), [`570aa35`](https://github.com/en-dash-consulting/n-dx/commit/570aa35355b0e501f92129f67e08573e8d446c1f), [`49c5845`](https://github.com/en-dash-consulting/n-dx/commit/49c58452575d704ea86631cd03be218025383b95), [`760f47e`](https://github.com/en-dash-consulting/n-dx/commit/760f47e53926ed85d5c196f49a87dd9fd35fc47f), [`ec0a723`](https://github.com/en-dash-consulting/n-dx/commit/ec0a7230cb50aa28db643e7226e892c38585f2c7), [`06960f9`](https://github.com/en-dash-consulting/n-dx/commit/06960f902349775b76f2279f94b0b5b703abd201), [`0111262`](https://github.com/en-dash-consulting/n-dx/commit/01112620f74f0b06bc05eee06beaa0655aec9ea9)]:
  - @n-dx/llm-client@1.0.2
  - @n-dx/rex@1.0.2

## 1.0.1

### Patch Changes

- [#1163](https://github.com/en-dash-consulting/n-dx/pull/1163) [`a3849df`](https://github.com/en-dash-consulting/n-dx/commit/a3849dffae087dffa48c9bf9d5683a1989aef9ad) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx work` runs on the Claude CLI can run Bash again when your Claude settings enable `sandbox`; before, every Bash call failed with `sandbox_apply: Operation not permitted`.
  
  hench confines the Claude CLI in its own Seatbelt or bubblewrap sandbox, and neither backend can nest. With `sandbox.enabled` set in the operator's Claude settings, the CLI tried to sandbox each Bash call inside hench's sandbox, macOS refused, and the CLI's retry outside the sandbox was denied in unattended runs, so tasks finished with code written but nothing tested, staged or committed. hench now starts a confined Claude CLI with `--settings '{"sandbox":{"enabled":false}}'`; hench's sandbox still bounds the CLI and every command it starts. Runs with `NDX_SANDBOX=off`, or on a host with no sandbox backend, are unchanged and keep the CLI's own sandbox.

- [#1167](https://github.com/en-dash-consulting/n-dx/pull/1167) [`2399f12`](https://github.com/en-dash-consulting/n-dx/commit/2399f12bfc37b4cfbcaeb3b413bb3d1685802f6a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Git commands inside an `ndx work` run on macOS now work when `~/.gitconfig` or files in `~/.config/git` are symlinks into a dotfiles folder.
  
  The sandbox matches the path a symlink resolves to, so a linked `config` or `ignore` was denied and git failed with "unable to access". The tool, Claude CLI and git-hook sandboxes now also grant read access to each linked file itself, never its folder. A link that is, or resolves to, a credential file (`credentials`, `.git-credentials`, `.netrc`, or anything under `~/.ssh` and the other denied home paths) stays blocked. Files named by `include.path` or `includeIf` inside the config are not followed yet.
- Updated dependencies [[`f346d41`](https://github.com/en-dash-consulting/n-dx/commit/f346d4148f52c71a701fe39a6721d75bd59202a2), [`7d05e61`](https://github.com/en-dash-consulting/n-dx/commit/7d05e616201b3b7809d5764980f8b310a63087b3), [`7d05e61`](https://github.com/en-dash-consulting/n-dx/commit/7d05e616201b3b7809d5764980f8b310a63087b3), [`2a707d3`](https://github.com/en-dash-consulting/n-dx/commit/2a707d3f55debe5522d4689474f6439175e2dee3)]:
  - @n-dx/rex@1.0.1
  - @n-dx/llm-client@1.0.1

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

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`e726a28`](https://github.com/en-dash-consulting/n-dx/commit/e726a28543dc7442118f7b9d79da80d0449afcc4) Thanks [@endash-shal](https://github.com/endash-shal)! - Claude CLI agent runs are now denied abbreviated keychain reads such as `security find-generic -w` and `security f -w`, not only the full `security find-generic-password`.
  
  `security` runs the first subcommand its word is a prefix of, so every prefix of `find-generic-password` reads the keychain. Each now gets its own deny rule. Claude's rules end at a word boundary, so `security find-certificate`, `find-key` and the other subcommands stay allowed. An option before the subcommand (`security -q …`) or an escaped spelling still gets past Claude's rules, so keep `security` out of `guard.allowedCommands` on Claude runs.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`16e897a`](https://github.com/en-dash-consulting/n-dx/commit/16e897aab167e3d303a73344aeeb77c95e365516) Thanks [@endash-shal](https://github.com/endash-shal)! - While `ndx work` runs, `ndx config` and `ndx init` now wait and write when the run ends, and a dashboard settings save, or `hench config apiKeyEnv|claudePath`, is refused with a message to save again after the run.
  
  Both used to write straight away, where the run reverted the save and failed. `ndx work` now keeps a hold on n-dx's own config (`.n-dx.json`, `.n-dx.local.json`, `.mcp.json`) for as long as a task runs. `ndx config` waits for the hold to go, says so on stderr and saves after it (Ctrl-C cancels). A dashboard save answers HTTP 409 naming the run (its pid, start time and hold file); the settings page shows that error and keeps the edit unsaved, and nothing is written or kept to apply later. A hold whose process has exited, or that its run has not touched for two minutes, is ignored and removed, so a hard-killed run whose pid was reused blocks saves for two minutes at most; the messages name the hold file to remove by hand. A run that exits without unwinding (a second Ctrl-C) removes its hold on the way out.
  
  The hold only decides whether to wait or refuse. Removing or faking it cannot get a write accepted: a save that lands during the run is still reverted.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`436d997`](https://github.com/en-dash-consulting/n-dx/commit/436d9977dbc9f7ab436132750593166fad02f20e) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx work` refuses to start when n-dx's own config changed after the last run ended and no n-dx command wrote it, naming each path and never its content.
  
  Action needed: after reviewing a hand edit to `.n-dx.json`, `.n-dx.local.json`, `.mcp.json`, `.claude/settings*.json` or `.codex/config.toml` made between runs, accept it once with `ndx config accept .` (no run is started) or `ndx work --accept-config-changes .`, or press Accept changes in the dashboard.
  
  `ndx config accept [dir]` (also `hench config accept [dir]`) takes the files as reviewed without starting a run, and is refused while a run holds the config. In the dashboard, a start refused this way is answered before anything spawns: the error lists the changed files and offers Accept changes, which performs the same accept for exactly those files (refused while a run is active, and refused with the new list when the files changed again since they were shown); press Start again afterwards. Ready to run's Start now offers it too. When a run the dashboard started is stopped the same way after it began (a later task of a loop), the job tray and the Runs page show the failure with the changed files and Accept changes. The refusal's hint names both the flag and the command, and it carries the error code `NDX_CLI_CONFIG_CHANGED_SINCE_RUN`.
  
  A process a run starts can outlive it and write those files after the run's config backstop last put them back; the next run used to take that write as its baseline and apply it unreviewed. A run now records the files as it leaves them, in the per-user ndx home (`~/.ndx/config-runs/`) where the agent's sandbox cannot write, and the next run compares; once a project has a record, a missing one refuses the run like a change. Saves through `ndx config`, `ndx init`, `hench config` and the dashboard's settings pages, and the pre-run prompt's stash or discard, move the record forward for what they write, so they are not flagged; a save on top of an unreviewed change leaves that change flagged. A file the backstop could not put back keeps the next run refused until it is accepted. Projects that have not run since this release are not checked until their first run ends.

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

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`1c7524a`](https://github.com/en-dash-consulting/n-dx/commit/1c7524af012a8ce6e75444aa3d8ced10ec239d32) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx work` with the Claude API provider now accepts a run that edited code and then ended with a text-only summary, instead of re-prompting it twice and failing it as "Plan-only completion".
  
  A stop counts as plan-only only when no turn of the run made a code-modifying tool call. A run that never modified code is still re-prompted and then failed.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`adafce2`](https://github.com/en-dash-consulting/n-dx/commit/adafce2abd6760e2ed0cd2948b852535c8ff3d90) Thanks [@endash-shal](https://github.com/endash-shal)! - Internal: `compressRunFile` and `archiveOldRuns` give each `.json.gz` the source run file's mtime and atime, and write nothing else beside it.
  
  This is library behaviour with no caller in n-dx yet: no command, scheduler or route runs archival, and retention deletes old run files without compressing them. A caller that does archive runs no longer makes an old run look like the newest file to a reader that keeps the newest run files by mtime. The archived bytes still decode to exactly the source's bytes.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`17d591f`](https://github.com/en-dash-consulting/n-dx/commit/17d591f7d9cfd69e3374c7507c3b132aa6da9452) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx work` now checks and tests a changed file whose name has accented or non-Latin characters, instead of quietly skipping it after the task.
  
  Changed-file discovery read `git diff --name-only` with git's default `core.quotepath`, which prints such a name as an escaped, quoted string that matches no file. It now passes `-c core.quotepath=false`.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`eeebb7d`](https://github.com/en-dash-consulting/n-dx/commit/eeebb7df167abd0a6215f5c4cfcf9ac341d9b544) Thanks [@endash-shal](https://github.com/endash-shal)! - `hench check-runs --worktree=<path>` accepts a differently cased or Windows 8.3 short path to a listed worktree instead of exiting with "No worktree of this repository contains".

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`6e6580b`](https://github.com/en-dash-consulting/n-dx/commit/6e6580b964a02ef775d00b538b9fcc21429c4b80) Thanks [@endash-shal](https://github.com/endash-shal)! - `hench config <key> <value>` and `hench config --interactive` now change only that key in `.hench/config.json`, no longer copying `.n-dx.json` or `.n-dx.local.json` `hench` overrides into it.
  
  The command used to save the merged configuration, so a project or machine-local override (for example `hench.guard`) landed in the repository's file, and deleting the override no longer undid it. When an override still sets the key you changed, the command now prints a note naming that file.
  
  Action needed: if an earlier `hench config` write already copied an override into `.hench/config.json`, remove that key from the file by hand.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`2d8f3be`](https://github.com/en-dash-consulting/n-dx/commit/2d8f3bed7091111f80d66504086bc41a380c7839) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx work` no longer erases a task's failure reason that a person or the agent wrote when a later run completes the task; it clears only a reason hench itself wrote.
  
  A completing run clears the failure reason when it matches an earlier run's verdict summary or the test-gate reason hench recorded. Run records now keep that gate reason as `gateFailureReason`. A gate reason recorded by an earlier release, whose run has no `gateFailureReason`, is recognised by its first line (that run's error) and is cleared too.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`697fe74`](https://github.com/en-dash-consulting/n-dx/commit/697fe749cf0e9dd5c79c697c24edf76c1f43c99f) Thanks [@endash-shal](https://github.com/endash-shal)! - `hench init` no longer counts a symlinked `composer.json` or `package.json` as a language marker, so it picks the same guard defaults repository trust expects.
  
  Before, `hench init` followed the link while repository trust did not, so a checkout whose `package.json` is a symlink beside a regular `composer.json` got the JavaScript guard and was then flagged by `ndx trust .` as a language mismatch.

- [#1094](https://github.com/en-dash-consulting/n-dx/pull/1094) [`3f1721d`](https://github.com/en-dash-consulting/n-dx/commit/3f1721dc7524d679a3a1056b93e15b17af90af0b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `hench.language: "php"` is now accepted by `hench config`, the dashboard's settings and the repository trust review.
  
  The trust review used to discard a tracked `php` value instead of reviewing it. hench's language list is now the one source for its schema, `hench config` and `hench init`; tests hold the trust review and the dashboard field to it.

- [#1094](https://github.com/en-dash-consulting/n-dx/pull/1094) [`76afcce`](https://github.com/en-dash-consulting/n-dx/commit/76afcce6734d4c240765114641925886cd106af4) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work` in a PHP project now reports skipped PHP guards as skipped, with the reasons, instead of as passed.
  
  When every PHP check was skipped, the gate event reads "PHP guards skipped" and lists why. When one check ran and passed and another was skipped, it reads "PHP guards passed — N check(s) skipped" with the reasons. Neither fails the run.
  
  Each changed path reaches `php -l` as `./<path>`, so a file named like an option (`-zx.php`) is linted, never read as one.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`c6d6e8a`](https://github.com/en-dash-consulting/n-dx/commit/c6d6e8a6d5b72a54051607a1c7dacccca156ad56) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx work` in a PHP project now runs `php -l` on each changed Drupal `.module` and `.install` file, so a syntax error in one fails the run.
  
  Before, only `.php`, `.phtml` and `.inc` files were linted, although analysis reads `.module` and `.install` as PHP in a PHP repository. The check still runs only in a project detected as PHP and only when `php` is on PATH.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`bcb13a8`](https://github.com/en-dash-consulting/n-dx/commit/bcb13a877992196930e46abfabea875552b92184) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx work` on a CLI vendor keeps accented and non-Latin characters intact in the run's summary and log when the vendor's output splits one across two reads.
  
  Each stdout and stderr stream now decodes through its own UTF-8 decoder, so a character cut at a pipe-chunk boundary no longer becomes replacement characters.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`7f5f726`](https://github.com/en-dash-consulting/n-dx/commit/7f5f72690837c4433877df36b165668bdb665aca) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx work` records oversized local-model briefs as failed runs and leaves their tasks ready to retry, instead of leaving them running.
  
  Failures during local-run setup now stop the heartbeat, remove the SIGINT handler, and finalize the run log and events before returning.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`ae552f7`](https://github.com/en-dash-consulting/n-dx/commit/ae552f7576e5ddf896adb17fca524f985cc82a42) Thanks [@endash-shal](https://github.com/endash-shal)! - On Windows, `ndx`, the dashboard and the agent no longer run a `git`, `gh` or other program committed in the project in place of the one on PATH.
  
  Action needed: on Windows, a project command run through `cmd.exe` that starts a script in the project root by bare name, such as `gradlew test` or `build.bat`, needs a `.\` prefix (`.\gradlew test`), as it already does in PowerShell.
  
  Windows looks in the working directory before PATH when it runs a bare command name. Every n-dx entry point (`ndx`, `hench`, `rex`, `sourcevision`, the dashboard server and `ndx graview`) now sets `NoDefaultCurrentDirectoryInExePath` when it starts, so that lookup is off in the process and in every program it starts. The git helpers that answer for a working directory (HEAD, branch, worktree list and root, common git directory, tracked-file checks) also run git by the absolute path PATH gives, so they are covered when another program calls them.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`59fccae`](https://github.com/en-dash-consulting/n-dx/commit/59fccae0ec65842af369807183cdd69811ddb277) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx work --plan-queue` gives each track after the first a command that adds its own worktree (or reuses one) and runs there, so tracks can start side by side.
  
  The command is `git -C "<this checkout>" worktree add -b ndx/track-<id> "<main>-worktrees/track-<id>"`, so it does the same whichever terminal it is pasted into, followed by the track's `ndx work` steps targeting that path; an existing `ndx/track-<id>` branch is checked out instead of created, and a worktree that already has it is reused with no add. This checkout is never reused, and neither is a track worktree deleted by hand: its command removes that one stale entry (`git worktree remove --force`), leaving any other worktree's entry alone, and adds it again. A worktree is named only when the change is committed at this checkout's HEAD and an existing track branch contains that HEAD, so the track never starts on a base missing its tasks; and while a run is live in a change's track worktree, the change is left out of the plan until that run ends. Outside a git repository no worktree can be named, nor at a path a quoted shell word would not keep intact (one holding `"`, `$`, a backtick, `%` or `!`), and such a track's command still targets `.`.
  
  Live's Ready next and the Sidecar run-plan card say which tracks create or reuse a worktree. Start track on such a track still starts nothing from a card: the agent is told to have the operator run the track's command, which it quotes whole.

- [#1101](https://github.com/en-dash-consulting/n-dx/pull/1101) [`b443577`](https://github.com/en-dash-consulting/n-dx/commit/b443577d69907a180f4625b2c2e3719cf95132cc) Thanks [@endash-shal](https://github.com/endash-shal)! - Saving the agent prompt no longer follows a broken symbolic link out of the project, and the run queue keeps blocked work and no longer loses concurrent changes.
  
  A prompt path that is a dangling link is judged by where it points, so a link to a missing file outside the project is refused instead of creating it. A queued task whose status is blocked or deferred keeps its place; only finished, cancelled or deleted work leaves the queue. `ndx work` and the dashboard take one lock, `run-queue.json.lock`, around every queue change, so neither overwrites the other; add `.hench/run-queue.json.lock` to your `.gitignore`, as the `ndx init` template now does. In Work › Now, a task running in another worktree opens in that worktree, where its log and Stop are.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`0302c34`](https://github.com/en-dash-consulting/n-dx/commit/0302c34e458c49163f1dee54fca9ed9040cea9ba) Thanks [@endash-shal](https://github.com/endash-shal)! - `rex`, `hench`, and `sv` report prototype names such as `toString` as unknown commands instead of suggesting invalid orchestrator commands.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`19db38a`](https://github.com/en-dash-consulting/n-dx/commit/19db38a8652f093a31bcf59440e47192f866c24e) Thanks [@endash-shal](https://github.com/endash-shal)! - When `ndx work` stops over leftover work that includes a renamed file, it now prints one commit naming both ends of the rename, and the other leftover paths keep their usual commands.
  
  Previously a single rename withheld every recovery command in the message. The printed `git commit -- <old path> <new path>` lands the rename together with any edit made after the move, and leaves other staged or unstaged changes alone; no `git stash` is offered for a rename. With fail-forward on (`features.git.failForward`), the loop now commits a leftover rename pair the same way instead of stopping over it.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`11560a4`](https://github.com/en-dash-consulting/n-dx/commit/11560a4e5e67c01730de16c3bb54466cfca3e10d) Thanks [@endash-shal](https://github.com/endash-shal)! - The rollback prompt after a failed `ndx work` run no longer lists or deletes a source file the agent moved into the PRD tree with plain `mv`; it is kept like a staged rename.
  
  A plain move shows up as a deleted path and an untracked one. Hench now asks git's rename detection to pair them (on a scratch copy of the index, so the real index is untouched), classifies the pair as the agent's work, and leaves both ends alone. The prompt now says that renames made with plain `mv` are preserved too, as long as git still pairs the moved file with its source; a file edited past recognition after the move is listed like a new one. The check works however many paths are dirty (no path goes on the command line, which Windows caps), and if git cannot be asked the prompt says the moves went unchecked instead of promising they are kept.

- [#1149](https://github.com/en-dash-consulting/n-dx/pull/1149) [`42e6fb4`](https://github.com/en-dash-consulting/n-dx/commit/42e6fb4f4329c023a753e6b7bad2656325acb4a6) Thanks [@endash-shal](https://github.com/endash-shal)! - The run queue's **Run** button on the dashboard's `Work` page now runs only what is queued, and `ndx work` gains `--queue-only`.
  
  The first task leaves the queue as it starts, so a finished task is no longer left at the head to be refused on the next Run. Later tasks come from the queue, and the run ends when nothing queued can run; it no longer falls back to the PRD's own next task. An item that cannot run yet (blocked, deferred, held by another worktree) keeps its place. When the first item is refused the button tries the next, and a refusal takes nothing off the queue. `POST /api/hench/execute` accepts `queueOnly: true`, which passes `--queue-only`; without it `ndx work` behaves as before.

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

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`1cf392f`](https://github.com/en-dash-consulting/n-dx/commit/1cf392f9e308690adcc1bc6f1a0e0151b4ab214a) Thanks [@endash-shal](https://github.com/endash-shal)! - An older `ndx work` build now waits on the host validation slot when a newer build holds it, instead of taking the slot and running its tests at the same time.
  
  A slot record this build cannot read in full (another protocol version, or a field it does not know) is judged by the holder pid, child pid and boot time it still carries: kept while either process runs, reclaimed once both are gone or the machine has rebooted. Only a record that names no holder pid is reclaimed outright. A nested validation also recognises such a holder's token. The repository's own test runner applies the same rule.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`72b5ba2`](https://github.com/en-dash-consulting/n-dx/commit/72b5ba26543e7763f872704e27e3dc45dfcc4afb) Thanks [@endash-shal](https://github.com/endash-shal)! - On Windows, `ndx work` now gives the host validation slot back even when a scanner or indexer briefly holds its record file open, so other worktrees stop waiting for a live process.
  
  Releasing the slot retries the removal of `holder.json` on `EPERM`, `EBUSY` or `EACCES` up to five times with a short backoff (about 0.2 s in all), as the record update already did. Each retry checks the record is still this lease's first, so a validation that takes the slot during the backoff keeps its record. A failure that persists past those retries is still reported, and the process reclaims its own leftover record at its next validation. The repository's own test runner applies the same retry.

- [#1101](https://github.com/en-dash-consulting/n-dx/pull/1101) [`1192fd1`](https://github.com/en-dash-consulting/n-dx/commit/1192fd16919f8dfa2a3ee6aabfe59def2c450206) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx work` now runs tasks from a planned run queue first, lined up from the dashboard's Run queue panel on Work › Now and Plan › Preparation.
  
  Add a ready task from the panel or from a Ready to run card's menu, reorder, or remove it. Plain autoselection (no `--task`, `--epic`, `--tags` or `--mine`) takes the queue's first item that can run before rex's own pick and takes it off; a finished or deleted item is dropped with a note, and one that is blocked, still in the Inbox or held by another worktree waits. A save from a window whose queue is out of date is refused and shows the queue as it stands. The queue is saved as `run-queue.json` in the hench directory; add `.hench/run-queue.json` to your `.gitignore`, as the `ndx init` template now does. Ready to run moved from Work › Now to the top of Work › Tune.
- Updated dependencies [[`6ab6798`](https://github.com/en-dash-consulting/n-dx/commit/6ab6798bb4d4e494ae64b4a55eb625b38353c04e), [`ceacb1c`](https://github.com/en-dash-consulting/n-dx/commit/ceacb1cddf5a97a7545cf9b272334267a413b5be), [`7fe98c9`](https://github.com/en-dash-consulting/n-dx/commit/7fe98c98da8d3ccd39f1401f964b2d9b43f6cb8c), [`16e897a`](https://github.com/en-dash-consulting/n-dx/commit/16e897aab167e3d303a73344aeeb77c95e365516), [`436d997`](https://github.com/en-dash-consulting/n-dx/commit/436d9977dbc9f7ab436132750593166fad02f20e), [`3c8cc24`](https://github.com/en-dash-consulting/n-dx/commit/3c8cc247f49175ae3e341da59bfd1c9e318f90ca), [`90a371a`](https://github.com/en-dash-consulting/n-dx/commit/90a371a9aab53857d5b595fd0ce789916f13f937), [`e1f0785`](https://github.com/en-dash-consulting/n-dx/commit/e1f07852c0f1e1dd8f43a267d4eab6489d4f505c), [`4a1547b`](https://github.com/en-dash-consulting/n-dx/commit/4a1547b24ef025184089d2b16a3369ca72661115), [`4e0ec4c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ec4cf2b1d84558ee4bac1602a324d262d3453), [`c97f235`](https://github.com/en-dash-consulting/n-dx/commit/c97f235e47ff719ecc7d0f7a59f9ff92502df2cc), [`4f16224`](https://github.com/en-dash-consulting/n-dx/commit/4f16224e9cd9e5353b20e7f0caa043e9fe0c3f92), [`3f1721d`](https://github.com/en-dash-consulting/n-dx/commit/3f1721dc7524d679a3a1056b93e15b17af90af0b), [`8fe4db4`](https://github.com/en-dash-consulting/n-dx/commit/8fe4db43877be96ddcd3cad7f23647050520242b), [`294707b`](https://github.com/en-dash-consulting/n-dx/commit/294707b0c566926f47916c4edef63d05473caa45), [`a7cb90d`](https://github.com/en-dash-consulting/n-dx/commit/a7cb90d31c11220f57687dfa24f9a344064f7617), [`ae552f7`](https://github.com/en-dash-consulting/n-dx/commit/ae552f7576e5ddf896adb17fca524f985cc82a42), [`b443577`](https://github.com/en-dash-consulting/n-dx/commit/b443577d69907a180f4625b2c2e3719cf95132cc), [`3506b0c`](https://github.com/en-dash-consulting/n-dx/commit/3506b0ca7df0aab3d8c7eb2ee51c89b23114f13a), [`0302c34`](https://github.com/en-dash-consulting/n-dx/commit/0302c34e458c49163f1dee54fca9ed9040cea9ba), [`f7d9145`](https://github.com/en-dash-consulting/n-dx/commit/f7d91459e19e7a869af31a4b991492fd6828149b), [`42411dd`](https://github.com/en-dash-consulting/n-dx/commit/42411dd71192597c6660f401417715e5d8d0549d), [`c186e03`](https://github.com/en-dash-consulting/n-dx/commit/c186e03f674c1bc27474f0633f5f65eb52465c3d), [`4f04ddc`](https://github.com/en-dash-consulting/n-dx/commit/4f04ddce7c213960d10c6ef4e835d7b23120afb0), [`d485985`](https://github.com/en-dash-consulting/n-dx/commit/d4859854c863e0425e3c677b622210d40685ba5b), [`ff2d75b`](https://github.com/en-dash-consulting/n-dx/commit/ff2d75b4f0b493f2e982df09c1755e204cd3fda4), [`0547855`](https://github.com/en-dash-consulting/n-dx/commit/0547855004726514aedc2d387b621a9189036779), [`d2a4928`](https://github.com/en-dash-consulting/n-dx/commit/d2a4928035d155e3c9b5b0fae5df8fe04b7d0c53), [`a2546f9`](https://github.com/en-dash-consulting/n-dx/commit/a2546f90cc6bffdfc97f52372af799cb1dac1314), [`f4fd62d`](https://github.com/en-dash-consulting/n-dx/commit/f4fd62d7b66ab6428cac244c17b855318ce201cc), [`f4fd62d`](https://github.com/en-dash-consulting/n-dx/commit/f4fd62d7b66ab6428cac244c17b855318ce201cc), [`f948b1f`](https://github.com/en-dash-consulting/n-dx/commit/f948b1fc305b36c884ffd44e1daae2e5ec654a0e), [`fe16f13`](https://github.com/en-dash-consulting/n-dx/commit/fe16f13c8a52c565c04323c7e308e759ef1df389), [`7bbe69f`](https://github.com/en-dash-consulting/n-dx/commit/7bbe69f7cd707d1a9cf36937dbc9379b5e12de81), [`fd6f706`](https://github.com/en-dash-consulting/n-dx/commit/fd6f706908b42dd5b57fc038cfe21fd3254b5274)]:
  - @n-dx/llm-client@1.0.0
  - @n-dx/rex@1.0.0

## 0.10.5

### Patch Changes

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`af36dc6`](https://github.com/en-dash-consulting/n-dx/commit/af36dc66cc229035cfff1814c38e06bba8e81eb3) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` retries OpenAI API runs through configured fallback models and Claude when `llm.autoFailover` is enabled.
  
  The run consumes at most three fallback selections, checks token and spend limits before each attempt, and keeps each provider's credentials and tool format separate. Usage is attributed to the effective model. Exhaustion restores the original selection and error; cancellation, refusals, malformed output and budget limits stop immediately. Authentication and unavailable-model failures may advance the chain. Failover remains off by default.
  
  Each attempt in the OpenAI-origin chain, including Claude fallbacks, gets two minutes plus `ceil(hench.maxTokens / 10)` seconds, clamped to 10–30 minutes. The deadline covers response bodies and primary retries/backoff; secondary clients do not retry. Caller abort takes precedence over timeout.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`1ef17b6`](https://github.com/en-dash-consulting/n-dx/commit/1ef17b65a5f40a669b55ff0e26b9a7f9048cd591) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` reuses Claude orientation sessions across unrelated child environment changes while preserving Codex execution identity checks.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`c0312ba`](https://github.com/en-dash-consulting/n-dx/commit/c0312ba073856eeda452d5b4fe969eb78fd6dc2e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx hench record` measures Codex assisted-skill usage from cumulative rollout counters and reports unavailable usage explicitly.
  
  Start with `n-dx hench usage mark --task=<id>`. Codex discovery uses `CODEX_THREAD_ID` and `CODEX_HOME`; explicit session and transcript flags support wrappers. Cached input is separated from fresh input, repeated counters are ignored, and nested records exclude previously attributed spans. Claude message accounting remains supported.
  
  Codex records retain their vendor when usage is unavailable, supplied explicitly, or disabled. A transcript from a different vendor cannot consume the selected session's marks or watermark.
  
  Action needed: use marks instead of `--since` for Codex rollouts. Missing counters, unsupported formats, and counter resets preserve the boundary for recovery and report unavailable diagnostics. Partial transcripts report partial diagnostics.
  
  Soft freeze: additive Codex transcript discovery and persisted diagnostics; existing Claude commands and record fields remain available.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`f2a6963`](https://github.com/en-dash-consulting/n-dx/commit/f2a6963b6fb79981bf884dedc55e971b520489b5) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work --resolve` and the dashboard preparation dialog now identify command, Git-subcommand and blocked-path controls that Codex CLI does not enforce.
  
  The same notice appears in run output and saved diagnostics. No vendor or provider is switched automatically. Direct OpenAI API runs retain Hench's tool guards.
  
  The hub `Sidecar` separately admits audited macOS Codex CLI 0.167.0-alpha.3.2 (experimental, off by default; enable with `web.sidecar`). Its confined profile does not add command, Git-subcommand, blocked-path or general read-path guards to native Hench runs. Other hub platforms, versions and unavailable executables are refused.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`6e42626`](https://github.com/en-dash-consulting/n-dx/commit/6e426266b307a8dc162326bfc48a6b5ead707500) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` counts resumed Codex usage once and skips assisted bookkeeping inside managed execution and review.
  
  Cumulative session counters are converted to fresh-input, cache and output deltas before run and review accounting. Missing boundaries, resets and identity mismatches retain measurement diagnostics; usage rollups preserve partial or unavailable provenance. Standalone assisted marks and nested records keep their existing behavior. Historical run records are unchanged.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`72ff8ef`](https://github.com/en-dash-consulting/n-dx/commit/72ff8efe0997769ddca7ac02a0e3f98f0e70667d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: Verify literal Codex model pins through Windows command wrapping while preserving rejection and migration-guidance checks.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`35c3d57`](https://github.com/en-dash-consulting/n-dx/commit/35c3d574f49f8e6bcbf8b6d3ad409e04a134d6e0) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` reports unsupported Codex command and path guards when Codex reviews a Claude executor's work in pair mode.
  
  The warning appears in resolution, dashboard preparation, live output and saved run diagnostics. Non-Codex reviewers, disabled review and API execution do not acquire this warning.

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

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`8386e6c`](https://github.com/en-dash-consulting/n-dx/commit/8386e6c5c4c9a8b3eaaa8a3ea2cda26a9c3eb2ea) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` continues unfinished Codex sessions once and refuses reviewed completion when the reviewer produces no usable report.
  
  Action needed: If review stops without a valid report, fix the reported reviewer problem and rerun the task. Use `--review-optional` only when best-effort review is intended.
  
  Continuation uses the original session only while its execution identity remains valid, reapplies policy, and preserves cancellation and validation gates. Shell ampersands do not trigger recovery.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`5424d95`](https://github.com/en-dash-consulting/n-dx/commit/5424d95cff4272c252493733ced790cd198e822c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx` uses Luna, Sol 6.1 and Astra for unpinned Codex light, standard and heavy work, with matching init choices and dashboard defaults.
  
  Action needed: To retain a previous standard execution default, set `n-dx config llm.codex.model <model-id> .`. This pins standard work only. Preserve heavy work with `n-dx config llm.tiers.codex.heavy <model-id> .` and light work with `n-dx config llm.tiers.codex.light <model-id> .` (or `n-dx config llm.codex.lightModel <model-id> .`). To retain a reviewer, set `n-dx config llm.codex.reviewModel <model-id> .`. Use the previous model ID for each slot you want to keep.
  
  Routine review uses Sol 6.1; a saved heavy review tier uses Astra. Existing execution, tier, Hench, task and reviewer pins are preserved without rewriting saved settings. GPT-5.5 remains selectable with an API-key-only label reflecting its ChatGPT sign-in retirement.
  
  The heavy tier pin also retains the model for saved `run.reviewTier: heavy` reviews. Such a saved tier takes precedence over `llm.codex.reviewModel`; explicit task reviewer models and CLI reviewer overrides still win.
  
  These are workload recommendations, not n-dx benchmarks or proof of account access. Codex effort remains at client defaults pending separate effort support.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`6a6bb33`](https://github.com/en-dash-consulting/n-dx/commit/6a6bb3331547997eee9519a3ae5770cf9c0ad374) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` preserves Codex JSON-summary and text usage reporting while counting resumed session counters only once.
  
  Session protocol events retain cumulative accounting and reject unbounded resumed summaries. Partial observations preserve measured output deltas and recover missing input and cache counts from the session rollout when available. Historical records remain unchanged.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`c225ddf`](https://github.com/en-dash-consulting/n-dx/commit/c225ddfcbca6a9ae128dbf93d86dc2dc58c33af3) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` supports warm-parent forks with capability-gated Codex binaries and falls back to cold sessions when the selected binary lacks support.
  
  Action needed: To retain per-task cold starts on supported Codex versions, set `hench.sessionStrategy` to `cold`.
  
  Each task forks the orientation parent, reapplies sandbox, approvals, model and credential hiding, and must report a distinct child session ID. Parent reuse checks checkout, execution policy, binary version and credential/config identity. Opaque keychain identity uses cold starts. Custom-provider fork requests fall back to cold. Batch and explicit cold strategies retain their behavior.
  
  The initial conservative version floor is Codex CLI 0.167, with an additional command-surface probe.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`f3d4e26`](https://github.com/en-dash-consulting/n-dx/commit/f3d4e269d52e036f1312b0734744bfb923896384) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: Verify Codex API task execution with either registry setting, auth and model refusals before task mutation, and dashboard admission while retaining unsupported CLI-provider refusals.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`7c6aac8`](https://github.com/en-dash-consulting/n-dx/commit/7c6aac87a4e0b9d4d246862b477b44f4d66a1b01) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: Align saved-task provider routing and dashboard regression fixtures with direct OpenAI API execution, retaining unsupported-provider fallback and settings save-order coverage.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`1ef17b6`](https://github.com/en-dash-consulting/n-dx/commit/1ef17b65a5f40a669b55ff0e26b9a7f9048cd591) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx config --help` and run diagnostics explain capability-gated Codex forks and identity fallbacks without denying session resume support.

- [#1030](https://github.com/en-dash-consulting/n-dx/pull/1030) [`9593571`](https://github.com/en-dash-consulting/n-dx/commit/959357134677d6d2faddd95653eb856b9112cf7d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `hench.testGate.hostSlot` makes hench run one managed test execution at a time per OS user on the host, across worktrees, and records queue time apart from run time.
  
  It is off by default, which changes nothing. Set it with `ndx config hench.testGate.hostSlot true .`. The slot covers the test gate and its re-run, the post-task tests and the completion test run; it does not cover an agent's own shell commands, which only `hench.testGate.maxWorkers` bounds. A waiting run prints the holder. Run records and `hench show` gain `queueMs` and `executionMs`. The slot lives under `<ndx home>/validation-slot/`, and a stale holder record is reclaimed automatically. The holder record names the running test command (its process group on POSIX), so a hench process that crashes or is killed mid-run keeps the slot held until its tests have exited.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`12f8590`](https://github.com/en-dash-consulting/n-dx/commit/12f85901302afb7e5aa9455cc7e2ed233681d5d4) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work` in a PHP project now runs `php -l` on each changed PHP file and, when Composer files changed, `composer validate`; the test gate runs the project's own `vendor/bin/phpunit`.
  
  Action needed: a PHP checkout (as detected below) is now judged against the PHP guard baseline (`php`, `composer`, `phpunit`, `git`). If its `.hench/config.json` was written with the JavaScript defaults, `ndx trust .` reports the extra commands; run `ndx trust accept .` to keep them, or replace the guard with the PHP defaults.
  
  A project with a root `composer.json` is detected as PHP by `hench init` and by repository trust. When a root `package.json` sits beside it, the project is PHP only if it has more PHP files than JavaScript/TypeScript files, so a JavaScript app with a little PHP keeps its npm tools while a Laravel app stays PHP. A PHP project gets the PHP guard defaults and the new `php-project` template. Each check runs only when its prerequisite exists: `php -l` and `composer validate` need the tool on PATH, `composer validate` runs only when the change touched `composer.json` or `composer.lock`, and PHPUnit needs `phpunit.xml` or `phpunit.xml.dist` plus an installed `vendor/bin/phpunit`. n-dx installs nothing; a missing tool skips its check. A failing `php -l` or `composer validate` fails the run, so the task is not marked done. These checks run even with `--skip-test-gate`.

- [#1030](https://github.com/en-dash-consulting/n-dx/pull/1030) [`e0d1d99`](https://github.com/en-dash-consulting/n-dx/commit/e0d1d99e274dae23cdbb98728b161383066490ab) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A test run killed inside hench's Linux sandbox no longer leaves later sandboxed test runs waiting on the validation slot until they time out.
  
  Under bubblewrap each confined command gets its own PID namespace, and a confined runner cannot tell whether a holder in another sandbox is still alive. Hench runs on the host, where it can, so it now clears a stale holder record before each confined spawn (`run_command`, `git`, the vendor CLI) and before each of its own validation commands. This runs whether or not `hench.testGate.hostSlot` is on, never waits, and never stops the spawn.

- [#1030](https://github.com/en-dash-consulting/n-dx/pull/1030) [`506c354`](https://github.com/en-dash-consulting/n-dx/commit/506c354e5469d1fdef19fca2306f82f0fb298922) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A failing machine-id lookup no longer delays each sandboxed command, or fails a test run started inside another run's validation slot.
  
  Hench now reads the slot directory on the host and passes it as `NDX_VALIDATION_SLOT_DIR` (the directory only, no token) to every command it confines: `run_command`, `git`, its own validation commands and the vendor CLI session. An absolute `NDX_VALIDATION_SLOT_DIR` is the slot directory for hench and for `scripts/run-all-tests.mjs`, with or without a token, so a run handed one does no lookup of its own. A transient lookup failure is remembered for 60 s instead of being retried by every caller, and the stale-holder check before each confined spawn never waits on a lookup: until the host's identity is known, it skips that spawn's check.
  
  The vendor CLI session, Codex's included, waits for the lookup when it is still running, up to the 10 s lookup limit, and Ctrl-C stops the wait, so a session started early no longer runs without the directory for its whole life. If the lookup fails, the session starts without it and one warning says so.

- [#1030](https://github.com/en-dash-consulting/n-dx/pull/1030) [`f07f977`](https://github.com/en-dash-consulting/n-dx/commit/f07f9776a0de58b274ba0c0748e975352a14caf6) Thanks [@ryrykeith](https://github.com/ryrykeith)! - With `hench.testGate.hostSlot` on, a network change that renames the host (macOS `ryans-mbp.local` → `ryans-mbp.lan`) no longer lets two test runs on one machine run at once.
  
  The slot directory is now named after a hash of the machine id (Linux `/etc/machine-id`, macOS `IOPlatformUUID`, Windows `MachineGuid`), falling back to a hash of the hostname when none can be read; no raw id is written to disk. The command hench runs inside the slot also gets the slot's directory as `NDX_VALIDATION_SLOT_DIR` beside its token, so a slot acquire it starts nests in its parent's slot even if its own lookup would differ.

- [#1030](https://github.com/en-dash-consulting/n-dx/pull/1030) [`4e8c9c3`](https://github.com/en-dash-consulting/n-dx/commit/4e8c9c3c92cc5113ae46fb0cae8d2186b5d891e7) Thanks [@ryrykeith](https://github.com/ryrykeith)! - With `hench.testGate.hostSlot` on, the validation slot is now per host: it lives in `<ndx home>/validation-slot/<host>/`, one directory per machine.
  
  Hosts that share one ndx home over a network filesystem no longer clear each other's slot and run their tests at the same time. A rare race between two waiters clearing a crashed holder could also let both run at once; a waiter now removes only its own reclaim lock.

- [#1030](https://github.com/en-dash-consulting/n-dx/pull/1030) [`cf31738`](https://github.com/en-dash-consulting/n-dx/commit/cf317382fb3db5b07ff855223eb505d8e676cd93) Thanks [@ryrykeith](https://github.com/ryrykeith)! - With `hench.testGate.hostSlot` on, a restarted hench no longer waits forever on a slot record left under its own process id, and the wait message names the record to delete.
  
  When hench dies without giving the slot back, the operating system can give its process id to another process. Windows does this within moments. A hench process now treats a `holder.json` or `reclaim.lock` that names its own process id, but a token it does not hold, as left by a dead process and reclaims it at once, unless the record's test command is still running. Another hench process cannot tell whether that process id has been reused, so it keeps waiting. The wait line now ends with the full `holder.json` path: confirm no ndx test run is active, then delete that file. Only an interrupt (Ctrl-C, SIGTERM) stops a wait; there is no maximum wait.

- [#1030](https://github.com/en-dash-consulting/n-dx/pull/1030) [`2be1521`](https://github.com/en-dash-consulting/n-dx/commit/2be15210f623e6d606e5ebdc718bf71e7161421a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - With `hench.testGate.hostSlot` on, a validation slot that cannot be taken no longer lets a run finish without running its tests.
  
  If the slot directory cannot be written (no permission, a read-only or full disk, a filesystem without hard links), the test gate, its re-run, the post-task tests and the completion check now run their command without the slot and report its real result. A warning says the slot was skipped, why, and names the slot directory. Before, the gate was reported as not run and the task was completed and committed untested. Interrupting a wait (Ctrl-C, SIGTERM) still stops without running the tests.

- [#1030](https://github.com/en-dash-consulting/n-dx/pull/1030) [`2292ea5`](https://github.com/en-dash-consulting/n-dx/commit/2292ea556159b9fa13cf4a2dc9073f26b96a792f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `hench.testGate.maxWorkers` caps the test workers of every test command a run starts, passed as `NDX_TEST_MAX_WORKERS`.
  
  It reaches the test gate and its re-run, the post-task tests, the completion test run and the agent's shell. It is unset by default, which changes nothing. A lower `NDX_TEST_MAX_WORKERS` already in the environment wins, so the setting can lower a cap you exported but never raise it. Set it with `ndx config hench.testGate.maxWorkers 2 .`; it only takes effect in a project whose vitest configs read `NDX_TEST_MAX_WORKERS`. An invalid value is refused.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`796e7f7`](https://github.com/en-dash-consulting/n-dx/commit/796e7f7277a95c20bf9baabc6a83ec47b172da9f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` preserves earlier context in summaries when OpenAI API runs use the default model tiers.
  
  Compaction uses Chat Completions for the default Luna summary and keeps the Responses endpoint for existing Sol and Astra agent-model pins. Summary requests honor explicit tier, route, and effort settings. Billed tokens from a truncated or filtered Chat Completions summary count toward the run even when its text is discarded.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`ebcfab1`](https://github.com/en-dash-consulting/n-dx/commit/ebcfab1180b813b0482ba72b0c01ecda3485dfea) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work --provider=api` runs Codex tasks and sequential loops through OpenAI Responses, with guarded tools, budgets, cancellation and completion checks.
  
  Select a supported model (`gpt-6.1-sol` or `gpt-6-astra`) and configure OpenAI API authentication. CLI execution with API-key authentication remains a separate supported option. Direct runs support diff approval; CLI self/pair review remains unavailable on API execution. OpenAI API failover is opt-in through `llm.autoFailover`: Codex light, Claude standard, then Claude light, at most once per selection per run. Claude uses its own API credentials; unsupported OpenAI fallback models are skipped.
  
  The dashboard offers both Codex providers and checks API readiness from the selected authentication mode. API model discovery no longer requires a Codex CLI install.

- [#1096](https://github.com/en-dash-consulting/n-dx/pull/1096) [`f5b87db`](https://github.com/en-dash-consulting/n-dx/commit/f5b87db435673ff2b7cd145a5b97bd436d081a95) Thanks [@endash-shal](https://github.com/endash-shal)! - Test-only: every package suite can measure line, branch and function coverage with per-line hit counts, and fails below its recorded coverage floor.
  
  `pnpm test:coverage` runs each package's new `test:coverage` script, which writes HTML, lcov and JSON reports to `packages/<pkg>/coverage/`. `pnpm coverage:lines <pkg>` prints how many times the suite executed each line. Shared settings live in `tests/vitest-coverage.mjs`; see TESTING.md, "Code Coverage".

- [#1085](https://github.com/en-dash-consulting/n-dx/pull/1085) [`6d42dbc`](https://github.com/en-dash-consulting/n-dx/commit/6d42dbce2a9121f03a6c4e7a4d23b2b490e5aaa1) Thanks [@endash-shal](https://github.com/endash-shal)! - The dashboard's add-change box shows a `+` for attaching images when the model `ndx work` runs takes images, with thumbnails below the box until you add.
  
  Pick images with `+` or paste one into the box. PNG, JPEG, GIF and WebP up to 5 MB each are accepted, at most eight per change. Add creates the change first, then stores each image beside its `index.md` in the change's folder under `changes/`. The image moves with the change when it is placed or reparented. If an image cannot be stored, the change is still added and the box says which image failed.
  
  `ndx work` lists a change's images in the agent's brief, under Attached Images, with their paths, so the agent opens them before starting. The `+` is offered for Claude, Codex and Gemini models. For a local model it is offered only when the model's name marks it as a vision model (for example `llava` or `qwen2.5vl`). It is offered only on v2 PRDs.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`d5e1f90`](https://github.com/en-dash-consulting/n-dx/commit/d5e1f90f795c8e042c56e003dfad9fd6e1a51198) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx` preserves explicit Codex model pins across configuration, task execution and review, including older IDs supported by API-key authentication.
  
  Action needed: If Codex rejects a pinned model with ChatGPT authentication, explicitly select an available model in the originating setting, or configure an API key with `n-dx config credentials.codex` and select `n-dx config llm.codex.auth api` if your API project supports that model.
  
  Model defaults no longer replace older pins. Authentication-specific model rejections explain the choice without changing settings or retrying with another model. Older IDs missing from the pricing table are reported as unknown instead of using a replacement model's rates as known prices.
  
  Long, repetitive provider errors no longer stall Codex model-rejection guidance.

- [#1096](https://github.com/en-dash-consulting/n-dx/pull/1096) [`624a286`](https://github.com/en-dash-consulting/n-dx/commit/624a2866587ec56dcb72b05163566b9780cfa835) Thanks [@endash-shal](https://github.com/endash-shal)! - Internal: remove dead code without changing behaviour: empty placeholder modules, unused re-export barrels and shims, unexported helpers and exports nothing imported, and unused locals in the dashboard.
  
  Removed `hench/src/tools/pr-status-trailers.ts`, `hench/src/process/exec-shell.ts`, `hench/src/types/index.ts`, `rex/src/core/compact-single-children.ts` and `sourcevision/src/analyzers/index.ts`; none had an importer. The `./dist/*` subpaths of those files no longer exist; that export is an internal escape hatch with no stability guarantee.

- [#1030](https://github.com/en-dash-consulting/n-dx/pull/1030) [`196c89c`](https://github.com/en-dash-consulting/n-dx/commit/196c89c94357fe21bb71f97081e60799c33eb9c1) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The OS sandbox lets confined test gates and agent shells use the host validation slot in `<ndx home>/validation-slot/`, so the slot works with `NDX_SANDBOX` on.
  
  Before this, a confined command that took the slot (the repository's own test runner, or a gate with `hench.testGate.hostSlot` on) failed with `EPERM` before any test ran, because the sandbox denies the ndx home. Tool children and the vendor CLI now get read and write access to that one directory, which holds only pids, tokens, timestamps and project paths. The dashboard token, the credential store and the rest of the ndx home stay denied, and git hooks get no access. The directory is created before the spawn. A nested acquire now reads the holder record before it creates or writes anything, so it needs read access only.

- [#1030](https://github.com/en-dash-consulting/n-dx/pull/1030) [`c38983e`](https://github.com/en-dash-consulting/n-dx/commit/c38983e92756424a1126f8b553268b07cdcff9fc) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Under bubblewrap on Linux, a confined test runner now nests inside its gate's validation slot and waits for a live holder instead of taking the slot from it.
  
  bubblewrap gives the confined command its own PID namespace, where the holder's pid outside it looked dead. A gate's runner then queued behind its own gate, and an agent shell with no token removed a live holder's record and ran beside it. Each slot record now names the PID namespace it was written in, and the sandbox tells the confined command which namespaces enclose it. A holder outside the reader's namespace, or in a sibling sandbox, is never judged dead. One inside it is judged by its pid there. Seatbelt on macOS, and records written by earlier versions, keep the plain pid check.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`0248eed`](https://github.com/en-dash-consulting/n-dx/commit/0248eed741f3e48ef39b986dc88e6a7a7fb65ab4) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work --provider=api` continues OpenAI reasoning and token-limited turns safely, identifies Claude refusals correctly, and returns cancelled tasks to pending.
  
  Stateless Responses requests ask for encrypted reasoning. JSON and streaming output-token exhaustion retain measured usage and prompt continuation, including reasoning-only responses. Calls and opaque reasoning from truncated turns are discarded; other incomplete or malformed responses fail safely, and truncated context summaries remain rejected.
  
  Opt-in `llm.autoFailover` consumes Codex light, Claude standard and Claude light at most once each per run, with separate credentials and usage attribution. Refusals, malformed output, budget limits and caller aborts do not switch providers. Cancelled OpenAI and Claude API tasks emit `task_cancelled`.
  
  Healthy reasoning/output turns can exceed one minute. Each attempt in this OpenAI-origin chain, including Claude fallbacks, gets two minutes plus `ceil(hench.maxTokens / 10)` seconds, clamped to 10–30 minutes. The deadline covers body reads and primary retries/backoff; secondary calls do not retry. Caller abort wins over timeout. Failover stays off by default.

- [#1065](https://github.com/en-dash-consulting/n-dx/pull/1065) [`5d4fad4`](https://github.com/en-dash-consulting/n-dx/commit/5d4fad41c207e4086726d6ae571a226b69b5f997) Thanks [@endash-shal](https://github.com/endash-shal)! - Internal: refactor hench without changing behaviour: the three API loops share their scaffolding, the pre-run commit gate moves out of shared.ts, and run-record caps and local endpoint defaults are named once.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`57ce619`](https://github.com/en-dash-consulting/n-dx/commit/57ce61952f5ed1cae0e4fb5c1c64ad4aec61a783) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` reports failed Codex continuations with the actual attempt count and describes truncated sessions as unfinished.
  
  Failed continuations stop without claiming the configured retry budget was exhausted. Cancellation, timeout and other run bounds retain their existing outcomes.

- [#1030](https://github.com/en-dash-consulting/n-dx/pull/1030) [`1799c93`](https://github.com/en-dash-consulting/n-dx/commit/1799c934c784eae570c14d5471432baf579fbe73) Thanks [@ryrykeith](https://github.com/ryrykeith)! - On Linux, the host validation slot is now reclaimed after a sandboxed holder exits, so later test gates no longer wait forever behind a slot nobody holds.
  
  Before, hench treated some of your own processes that Linux will not let it inspect as possibly the gone holder. It now skips processes that cannot be inside a sandbox.
- Updated dependencies [[`3c39a05`](https://github.com/en-dash-consulting/n-dx/commit/3c39a05a8bffb6bd6bbaa8c87a03a5bd83270fdd), [`0915a65`](https://github.com/en-dash-consulting/n-dx/commit/0915a6527b22ed5bada412d6ef89d0dfbef30a07), [`6e42626`](https://github.com/en-dash-consulting/n-dx/commit/6e426266b307a8dc162326bfc48a6b5ead707500), [`72ff8ef`](https://github.com/en-dash-consulting/n-dx/commit/72ff8efe0997769ddca7ac02a0e3f98f0e70667d), [`388ea30`](https://github.com/en-dash-consulting/n-dx/commit/388ea30de298e7db30f01f9aaf9aba2813d5dabc), [`35c3d57`](https://github.com/en-dash-consulting/n-dx/commit/35c3d574f49f8e6bcbf8b6d3ad409e04a134d6e0), [`5a62b27`](https://github.com/en-dash-consulting/n-dx/commit/5a62b2765a585347ad9e91187623817f2617c090), [`5a62b27`](https://github.com/en-dash-consulting/n-dx/commit/5a62b2765a585347ad9e91187623817f2617c090), [`1d98c43`](https://github.com/en-dash-consulting/n-dx/commit/1d98c439e2ca62fa47a5dfe27894f32a1b91b39f), [`66d672d`](https://github.com/en-dash-consulting/n-dx/commit/66d672d8eda9875885ff6cd48c5503f350d89edb), [`231b98e`](https://github.com/en-dash-consulting/n-dx/commit/231b98e2aab4c0c40dad63618137d9b5a0a1b177), [`5424d95`](https://github.com/en-dash-consulting/n-dx/commit/5424d95cff4272c252493733ced790cd198e822c), [`c225ddf`](https://github.com/en-dash-consulting/n-dx/commit/c225ddfcbca6a9ae128dbf93d86dc2dc58c33af3), [`f2a6963`](https://github.com/en-dash-consulting/n-dx/commit/f2a6963b6fb79981bf884dedc55e971b520489b5), [`59b22c4`](https://github.com/en-dash-consulting/n-dx/commit/59b22c401d4bcc421af760f0f22f7f884a53a995), [`12f8590`](https://github.com/en-dash-consulting/n-dx/commit/12f85901302afb7e5aa9455cc7e2ed233681d5d4), [`a1cf1a2`](https://github.com/en-dash-consulting/n-dx/commit/a1cf1a29169fb953a90353e0fefc23025e5592a1), [`0b2cff4`](https://github.com/en-dash-consulting/n-dx/commit/0b2cff4f72112b52261b2bb41eeaba48ff86d4e2), [`966bfdc`](https://github.com/en-dash-consulting/n-dx/commit/966bfdc0227f593b9040408ed048af28a3e7c14f), [`796e7f7`](https://github.com/en-dash-consulting/n-dx/commit/796e7f7277a95c20bf9baabc6a83ec47b172da9f), [`ebcfab1`](https://github.com/en-dash-consulting/n-dx/commit/ebcfab1180b813b0482ba72b0c01ecda3485dfea), [`be3ca15`](https://github.com/en-dash-consulting/n-dx/commit/be3ca157bec442233a17495296baa6b8dd20eae1), [`144a340`](https://github.com/en-dash-consulting/n-dx/commit/144a3402adafdef7674df3f7611ea5c026eefc2b), [`f5b87db`](https://github.com/en-dash-consulting/n-dx/commit/f5b87db435673ff2b7cd145a5b97bd436d081a95), [`6d42dbc`](https://github.com/en-dash-consulting/n-dx/commit/6d42dbce2a9121f03a6c4e7a4d23b2b490e5aaa1), [`d5e1f90`](https://github.com/en-dash-consulting/n-dx/commit/d5e1f90f795c8e042c56e003dfad9fd6e1a51198), [`a1cf1a2`](https://github.com/en-dash-consulting/n-dx/commit/a1cf1a29169fb953a90353e0fefc23025e5592a1), [`624a286`](https://github.com/en-dash-consulting/n-dx/commit/624a2866587ec56dcb72b05163566b9780cfa835), [`a1cf1a2`](https://github.com/en-dash-consulting/n-dx/commit/a1cf1a29169fb953a90353e0fefc23025e5592a1), [`56bf63e`](https://github.com/en-dash-consulting/n-dx/commit/56bf63e9000ff4142c2c1da33f35b110f54e9691), [`196c89c`](https://github.com/en-dash-consulting/n-dx/commit/196c89c94357fe21bb71f97081e60799c33eb9c1), [`c38983e`](https://github.com/en-dash-consulting/n-dx/commit/c38983e92756424a1126f8b553268b07cdcff9fc), [`0248eed`](https://github.com/en-dash-consulting/n-dx/commit/0248eed741f3e48ef39b986dc88e6a7a7fb65ab4), [`1dc0110`](https://github.com/en-dash-consulting/n-dx/commit/1dc01107170e5152c4874798bacd765fa490b8f8), [`7cafacd`](https://github.com/en-dash-consulting/n-dx/commit/7cafacd93a2369e4d6375b4e1a0815b13f9f345e), [`2f58d1c`](https://github.com/en-dash-consulting/n-dx/commit/2f58d1c309c8ee327a9209f8bff28c67bead098f)]:
  - @n-dx/llm-client@0.10.5
  - @n-dx/rex@0.10.5

## 0.10.4

### Patch Changes

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`ca40bbe`](https://github.com/en-dash-consulting/n-dx/commit/ca40bbef422a85a327a4fdefbeadfdeffe2f1fd0) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` preserves staged renames across PRD boundaries, including subsequent edits, when you accept an interactive failure rollback.
  
  Rollback touches only the classified PRD paths offered by the prompt. The prompt describes restoration to HEAD and preservation of pre-existing untracked files. Noninteractive and autonomous runs continue to leave changes in place.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`756264a`](https://github.com/en-dash-consulting/n-dx/commit/756264a4072bc66cf817f6e158d2789e2aa90d1c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` removes newly emptied PRD folders after a confirmed rollback, preserving folders that existed before the run, including empty ones.
  
  The pre-run directory scan is limited to PRD trees and their ancestors. Ignored and unrelated subtrees remain unread and their directories are conservatively preserved during rollback.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`eb59a53`](https://github.com/en-dash-consulting/n-dx/commit/eb59a5322c32639fdc5b9c11f964d004592d5461) Thanks [@ryrykeith](https://github.com/ryrykeith)! - On a v2 tree, `n-dx work` names runnable changes as changes and tasks as tasks.
  
  Hench prints "Change: <title> (runs as one task)" for a task-less change and "Task: <title> (in change <title>)" for a task. The adversarial reviewer says a capture lands as an Inbox change. `n-dx work` help says `--task` takes a task or a change that runs as one task and lists `--mine` and `--tags`; `rex next` help says task or change, and its empty-tree hint on v2 is `rex add --title=...`. A v1 tree keeps its words.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`627f8f4`](https://github.com/en-dash-consulting/n-dx/commit/627f8f4b3158facdd176cae7d562eab8bcd9f776) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A resumed Codex run (the batch session chain) re-applies the run's sandbox and approval policy with `-c sandbox_mode=` and `-c approval_policy=` overrides, instead of falling back to the user's `~/.codex/config.toml`.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`3871254`](https://github.com/en-dash-consulting/n-dx/commit/38712542caf94c4099e9370f01f2569b9679b546) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The leftover-work checks discount a copy into `.rex/` by its target again, since a copy leaves its source in place; only a rename must match on both sides. A refused rename whose source contains ` -> ` is now named in full.

- [#1020](https://github.com/en-dash-consulting/n-dx/pull/1020) [`9222084`](https://github.com/en-dash-consulting/n-dx/commit/9222084daa1d528329c786071b5e15afef6bb7ea) Thanks [@endash-shal](https://github.com/endash-shal)! - New `hench.projectSkills` setting names project skills that `ndx work` agents read before the work each one covers (opt-in, default none).
  
  Each name is a directory under `.claude/skills/` or `.agents/skills/`. Every run's system prompt lists the named skills by path and description and tells the agent to read the file first, because a run cannot invoke a skill by name: hench does not grant Claude's `Skill` tool, whose `allowed-tools` frontmatter could widen the run's command policy. A name with no `SKILL.md` is skipped with a warning. The setting is opt-in because the same directories hold operator workflows such as `ndx-work` that a running agent must not follow. Set it with `ndx config hench.projectSkills '["<name>"]' .`; the dashboard lists it under execution settings.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`32e7a80`](https://github.com/en-dash-consulting/n-dx/commit/32e7a80b1d99b7a265b39f1a65d1850aa5275773) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `hench run --epic-by-epic --epic=<id>` now reports the flag conflict even when the project has no PRD folder. Flag-only refusals run before the config and PRD-folder checks.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`f81f106`](https://github.com/en-dash-consulting/n-dx/commit/f81f106bec5e70bcbfe8fc4386f4883863769065) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Leftover-work checks preserve quoted rename and copy paths.
  
  The checks split each line using git's quoting, so a source or target containing ` -> ` is read whole instead of being cut at the wrong arrow.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`85945fa`](https://github.com/en-dash-consulting/n-dx/commit/85945fa14d4b2d0ff0a835cb8c48998a7d5e328d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The `Sidecar` transcript (experimental, off by default; enable with `web.sidecar`) preserves tool-result vendor semantics when output begins with `[error]`.
  
  Canonical Claude successes without an error flag remain successful. Unflagged Codex output retains unknown status and is not marked failed from its text alone. Archived Claude results keep their prefix fallback, and explicit error flags retain precedence.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`f0c285a`](https://github.com/en-dash-consulting/n-dx/commit/f0c285a84daa26e100cf6e1886d29e40acac8101) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The leftover-work checks no longer discount a rename into `.rex/` from a non-planning path by its target alone; the source must match too, and the refusal names it.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`17ab435`](https://github.com/en-dash-consulting/n-dx/commit/17ab435c842b4832a8a1fea46fe8ba79c73a23c8) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Run controls say "Start" and the Live view "Live run". On a v2 tree, Live's running and Up next rows, the Sidecar work card and the run-plan card's track rows read "<task> · in <change>", or "<change> · runs as one task" for a change with no tasks. The queue plan JSON gains an additive `changeTitle` per lane.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`913d868`](https://github.com/en-dash-consulting/n-dx/commit/913d86826ac5929e9dbcb40173f93fc42510b37b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - (experimental, off by default; enable with `web.sidecar`) Sidecar uses the trusted vendor CLI path for fresh and resumed sessions and explains missing binaries.
  
  Local overrides and PATH discovery remain supported. Missing-binary errors identify the setting to repair.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`4f85124`](https://github.com/en-dash-consulting/n-dx/commit/4f851249de2b55320a54b0f1b90952d5ba1f4c0c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The Sidecar's change set card reads `PRD edits`, and the plan queue's lanes read `track`.
  
  The track label appears in the run-plan card, Live's Ready next, `n-dx work --plan-queue` output and help, the Ready next setting and the Sidecar lens instructions. JSON keys and the plan-queue schema are unchanged.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`ac36982`](https://github.com/en-dash-consulting/n-dx/commit/ac36982d0dfcaa6c9ef1a4c92845464ac47e4fa8) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` limits its PRD rollback prompt's rename protection promise to staged cross-boundary renames and explicitly excludes unstaged moves made with plain `mv`.
  
  Message text only; rollback behavior is unchanged.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`4ef69b4`](https://github.com/en-dash-consulting/n-dx/commit/4ef69b473d9c11a3fcf2fe5a934cf02a0eeb6681) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx work` recovery messages retain both rename endpoints and explain when automatic recovery commands are unavailable.
  
  Action needed: Inspect both endpoints with `git status --short` and recover each rename together before rerunning `n-dx work`.
  
  Rename groups require manual recovery of both endpoints together, preserving unrelated staged and working-tree changes. Completion and loop refusals no longer suggest source-only deletion commits or partial removal and stash commands. Ordinary file recovery keeps its existing scoped commands and pathspec files.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`c32fbda`](https://github.com/en-dash-consulting/n-dx/commit/c32fbdaa97af98358f522adff484d6b73fd525e4) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Run records keep a tool result's `isError` flag. Frames written before the flag existed still validate.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`fa4b56e`](https://github.com/en-dash-consulting/n-dx/commit/fa4b56e2c7eb7df0e8d12e3a735f690d68c7746e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: Rename recovery fixtures resolve equivalent Windows short and canonical directory paths consistently while retaining worktree and Git-directory isolation checks.
- Updated dependencies [[`eb59a53`](https://github.com/en-dash-consulting/n-dx/commit/eb59a5322c32639fdc5b9c11f964d004592d5461), [`ab81666`](https://github.com/en-dash-consulting/n-dx/commit/ab81666a7198577f0d7ad48ac08986d7ef49a850), [`ae73cd2`](https://github.com/en-dash-consulting/n-dx/commit/ae73cd212bcb64ab4667f2702fbf3446348a9ba9), [`6bd923f`](https://github.com/en-dash-consulting/n-dx/commit/6bd923f35c889904e6a5caac4258857490d2f3db), [`d6b1896`](https://github.com/en-dash-consulting/n-dx/commit/d6b1896792ae0aa5af95c1d940debbf084b5fbc3), [`627f8f4`](https://github.com/en-dash-consulting/n-dx/commit/627f8f4b3158facdd176cae7d562eab8bcd9f776), [`5e1246b`](https://github.com/en-dash-consulting/n-dx/commit/5e1246b96ba207d5b1626b001524f393d7a64411), [`499490c`](https://github.com/en-dash-consulting/n-dx/commit/499490c85cb9ac06f319eb688049f7c4a97ee487), [`a6de03b`](https://github.com/en-dash-consulting/n-dx/commit/a6de03b2be31b0f40f1f15e78ce9d6f72107258d), [`994117a`](https://github.com/en-dash-consulting/n-dx/commit/994117acc6ae59d1aabb6d6349770fce25f6a39f), [`85945fa`](https://github.com/en-dash-consulting/n-dx/commit/85945fa14d4b2d0ff0a835cb8c48998a7d5e328d), [`d007823`](https://github.com/en-dash-consulting/n-dx/commit/d0078230c7ada1b710f97e4cf8b7620ce5888a11), [`913d868`](https://github.com/en-dash-consulting/n-dx/commit/913d86826ac5929e9dbcb40173f93fc42510b37b), [`1b209fd`](https://github.com/en-dash-consulting/n-dx/commit/1b209fde13acc9eea834973fecff9e53f00d84bb), [`f3ac44f`](https://github.com/en-dash-consulting/n-dx/commit/f3ac44f519f4c8f490dfad94a99a0b03e8f72392), [`62ec0da`](https://github.com/en-dash-consulting/n-dx/commit/62ec0dab7a8cb18fa8306412dbb4a7b07c49e890), [`c32fbda`](https://github.com/en-dash-consulting/n-dx/commit/c32fbdaa97af98358f522adff484d6b73fd525e4), [`9bde7d5`](https://github.com/en-dash-consulting/n-dx/commit/9bde7d58dfe64816d4407fb8f809b7be23b59114)]:
  - @n-dx/rex@0.10.4
  - @n-dx/llm-client@0.10.4

## 0.10.3

### Patch Changes

- [#942](https://github.com/en-dash-consulting/n-dx/pull/942) [`8d4d83b`](https://github.com/en-dash-consulting/n-dx/commit/8d4d83bb232632fe1dcd91184a3baff44816b922) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Agents cannot read or edit the per-user credential store. Claude CLI runs pass `Read(//<store>)` and `Edit(//<store>)` deny rules resolved from the ndx home at spawn, and hench's guard refuses the store (and its lock and temp files) when the ndx home sits inside the project. The Codex CLI sandbox can still read the store.

- [#942](https://github.com/en-dash-consulting/n-dx/pull/942) [`cfdc67c`](https://github.com/en-dash-consulting/n-dx/commit/cfdc67c6c577a9543d3aebee17ebb36b5d544fc9) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Auth and key messages put the vendor CLI login first, point at `ndx config credentials.<vendor>` for a key, never suggest a key as a command-line value, and say that storing a key does not switch modes. A refused interpreter `--helper` prints one line.
  
  Soft freeze: message text only. No key, flag, exit code or MCP tool changes.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`7c74c0a`](https://github.com/en-dash-consulting/n-dx/commit/7c74c0a4ae2177c037764e88250d7da8314cceca) Thanks [@ryrykeith](https://github.com/ryrykeith)! - When the Claude subprocess scrub is on, a credential-shaped variable that `hench.guard.env.allow` lets through (such as `DB_PASSWORD`) is now named in the run log, value never shown, because the agent's own commands will not see it while hench's test gate still does.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`487b1f3`](https://github.com/en-dash-consulting/n-dx/commit/487b1f3110e6d483aa954d321ad7e2620f4cc0f5) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Every `codex exec` n-dx spawns (agent runs, resumed runs, the cross-vendor reviewer and the auth check) now passes `-c shell_environment_policy.set.<NAME>=''` for `OPENAI_API_KEY`, `CODEX_API_KEY` and `CODEX_ACCESS_TOKEN`, so the commands the Codex agent runs see those names empty whatever `~/.codex/config.toml` sets. Codex still authenticates with the key.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`9819d06`](https://github.com/en-dash-consulting/n-dx/commit/9819d060a940af8643aca5a75d56e8f33c282df8) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The default provider registry picks codex's API or CLI from `llm.codex.auth`, not from whether a key resolves. A codex key held only in the credential store with auth unset, or any key under `auth cli`, now gives the codex CLI instead of throwing, and no stored helper runs to decide. Google auth-mode detection goes through the same decision.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Integrate agent containment with tracked-local configuration checks, protected-config restoration and extension sidecars. Endpoint changes in committed local config invalidate trust; extension sidecars never receive hub browser-session credentials.

- [#942](https://github.com/en-dash-consulting/n-dx/pull/942) [`00aab92`](https://github.com/en-dash-consulting/n-dx/commit/00aab92e5851881e9a1cc41c9a9da64cc8561b7b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A stored credential can be a password-manager command instead of a value: `ndx config credentials.<name> --helper "op read op://vault/item/field"`. The command is split with shell-style quoting and no expansion; `|`, `;`, `&`, `>`, `<`, `$(` and backticks are refused. When the key is needed, n-dx runs it without a shell, with stdin closed and a 10 s timeout. Its one line of output is the value, kept for the process. A failing helper counts as no key and is run again after 60 s, so a long-running hub picks the key up once the password manager is unlocked; one warning per failure streak names the command and never its output. `ndx config credentials` names each helper without running it; `--check` runs them. hench's guard refuses `security find-generic-password` and every configured helper's command even when `guard.allowedCommands` lists them, and Claude CLI runs deny them as `Bash(<command>:*)` rules, plus the double- and single-quoted spellings when a path in the command holds a space. For an interpreter helper (`node get-key.mjs`) the denied prefix runs through the script, so agents may still run `node` itself; an interpreter with inline code or no script (`bash -c`, `node -e`) is refused at `--helper` time. An allowed interpreter such as `node -e` can still read the store or run a helper.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`663017e`](https://github.com/en-dash-consulting/n-dx/commit/663017eaa1836f7fe5a61b18d24993e43f632240) Thanks [@ryrykeith](https://github.com/ryrykeith)! - hench's guard refuses a denied credential command spelled with an unquoted brace or glob (`security {find-generic-password,-s} -w`, `security fin[d]-generic-password -w`, `node /x/get-key.m?s`) when sh's expansion could name the denied subcommand or helper script. Quoted characters and commands that are not denied still pass.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`ebdf148`](https://github.com/en-dash-consulting/n-dx/commit/ebdf148946e26e1f73ecfeb61e3a3bd85182a36d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - hench's guard refuses `security find-generic-password` behind a global option (`security -q find-generic-password`) or a shell escape (`find\-generic-password`), even with `security` in `guard.allowedCommands`. Other `security` subcommands still pass. The Claude CLI's prefix deny rules cannot match those spellings; the configuration guide names the gap.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`663f720`](https://github.com/en-dash-consulting/n-dx/commit/663f720592394e96ce01d1271f18377e07004fba) Thanks [@endash-shal](https://github.com/endash-shal)! - Close gaps in agent containment found in review:
  
  - The path guard follows a dangling symbolic link to its target instead of treating it as a missing file, so a committed `notes.md -> ~/Library/LaunchAgents/x.plist` or `x -> .git/hooks/pre-commit` is refused. `write_file` and `edit_file` open with `O_NOFOLLOW` (an `lstat` refusal on Windows, which has no such flag), so a link that appears after the check is not written through.
  - The commands hench starts from the repository after the agent's turn — the test gate, the post-task tests, the completion check's test command, a requirement's validation command and a cleanup batch's typecheck — run inside the same OS sandbox as `run_command`. `npm audit` and `npm outdated` stay unconfined: they need the registry and run no project code.
  - The sandboxed Claude CLI gets `~/Library/Keychains` read-only rather than read-write. `securityd` still answers it and its Bash children, so a keychain item whose access list trusts `/usr/bin/security` remains readable; SECURITY.md says so.
  - `hench.maxCostUsdPerRun` and `hench.maxCostUsdPerDay` are checked before every model request in the API, Gemini and local loops as well as before every CLI vendor spawn.
  - A saved review setting can raise the review, never lower it: a saved `review` or `reviewMode` is honoured only when it reviews at least as hard as `hench.review.mode` (off < self < pair) and is otherwise ignored with a `saved-setting-widens` warning, and a saved `reviewOptional: true` relaxes only a review the task's own saved mode turned on.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Let the sandboxed Claude CLI read its login from the macOS login keychain, so a sandboxed session is no longer reported as not logged in.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Point the Claude CLI's temp root (`CLAUDE_CODE_TMPDIR`) at the sandbox's private scratch directory, so a sandboxed session no longer fails opening `/tmp/claude-<uid>`.

- [#953](https://github.com/en-dash-consulting/n-dx/pull/953) [`3192fad`](https://github.com/en-dash-consulting/n-dx/commit/3192fad33eaf8d44285eaa3234f10f826a1fbfc9) Thanks [@endash-shal](https://github.com/endash-shal)! - A failing file watch no longer kills `ndx work` before the agent starts. The commit-message watcher now falls back to its poll when `fs.watch` throws or emits an error (such as EMFILE), instead of letting Node rethrow the unhandled `'error'` event. With `hench.commitMsgTimeoutMs` at its default of 0 the watcher opens no watch at all, since it could never act.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Repository git hooks run again for every commit hench makes — the agent's `git` tool and hench's own lifecycle commits, staging and stashes — as they would for a human commit. They are confined rather than skipped: the `git` tool already runs inside the OS sandbox, so hooks it triggers inherit it; for lifecycle commands, each hook git starts is re-executed inside the sandbox through a generated wrapper (`core.hooksPath`), with read-write access to the project and git directory, read-only access to hench's own state and the operator's local config, and the tool network setting. A hook that needs the network requires `sandbox.network: "allow"`. With the sandbox off or unavailable, hooks run unconfined.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Raise the default `hench.maxTurns` from 50 to 200. The cap now also bounds Claude CLI sessions, where 50 cut off ordinary tasks; the named templates keep their own values.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - The hench path guard resolves symbolic links before deciding whether a path lies inside the project and before matching blocked patterns, and returns the real path so the file, search and shell tools operate on the location that was checked. A path that does not exist yet is checked at the location its nearest existing ancestor resolves to.

- [#907](https://github.com/en-dash-consulting/n-dx/pull/907) [`6bc4351`](https://github.com/en-dash-consulting/n-dx/commit/6bc43510c7b90d8dc082ee5a699c4431c6dd2a7d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - New `ndx work --plan-queue [--format=json]` suggests which ready tasks of a v2 PRD can run side by side, using fixed rules and no model call. It groups up to 3 light- or standard-tier tasks of one change into a lane, in dependency order, and prints the command that runs the lane. Every command targets the current checkout, so lane 1 runs here and each later lane must run in its own worktree (lane 1 too, while a run is live in this worktree): the summary and each such lane say so, and the JSON marks those lanes `ownWorktree: true`. Lanes offered together come from changes whose `touches` do not overlap, and a change with no `touches` runs alone. Tasks tagged `review-critical`, `migration` or `cross-package` are left out. The plan never offers more lanes than `guard.maxConcurrentProcesses` minus the runs active now, counted in every worktree of the repository. Every ready task is listed once, in a lane or left out, with a one-line reason. The command only prints: it starts no run, claims no task and writes no file.
  
  A new experimental toggle, `hench.readyNext` (off by default), replaces the Up next list on Live with Ready next, which shows each lane's command, the own-worktree note on every lane after the first, and the reasons for every task in or out. Each task title opens the task, as Up next items do.

- [#961](https://github.com/en-dash-consulting/n-dx/pull/961) [`39b24ad`](https://github.com/en-dash-consulting/n-dx/commit/39b24ad6f363c7b0384e5072501b7e3ee6ede6eb) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The pre-run planning commit now commits a staged rename of planning files whole (source deletion included) and commits a staged planning deletion instead of refusing the run.

- [#961](https://github.com/en-dash-consulting/n-dx/pull/961) [`72dccbd`](https://github.com/en-dash-consulting/n-dx/commit/72dccbdd72ac68287087aa6b639b87c03b7ba027) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The pre-run planning commit's `N-DX-Item` trailer now names the canonical id of the task `--task` runs. On a v2 PRD, `--task` given as a display id (`CH-12`), an alias or a change id is resolved to that change's task first. A ref that resolves to no item leaves the trailer out instead of writing it as typed.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Redact run event summaries and details, and adversarial review reports, through the shared credential redactor before they reach disk.

- [#961](https://github.com/en-dash-consulting/n-dx/pull/961) [`d7654a1`](https://github.com/en-dash-consulting/n-dx/commit/d7654a1ce10076b5a9043f50e86e1874be0b3366) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The pre-run gate's dirty-tree refusal, and `ndx work --resolve`'s, now show a rename or copy as `old -> new`. A file moved out of a non-planning path into `.rex/` names its source instead of only the planning-looking target.

- [#907](https://github.com/en-dash-consulting/n-dx/pull/907) [`97d5819`](https://github.com/en-dash-consulting/n-dx/commit/97d5819da0c7183ebef1019c82437077cf8ffb82) Thanks [@ryrykeith](https://github.com/ryrykeith)! - New `ndx work --task=<id> --require-unblocked` refuses to start the task, and exits non-zero, while any task it is blocked by is not completed. An explicit `--task` otherwise ignores blockers. `ndx work --plan-queue` lane commands now pass it on each blocked step, so a lane stops instead of running a task on top of a blocker whose run exited 0 without completing it. `ndx work --task=<id> --require-unblocked --resolve` reports the same refusal as `blocked`, naming each open blocker, and keeps the flag in its printed command.

- [#961](https://github.com/en-dash-consulting/n-dx/pull/961) [`d2b79c3`](https://github.com/en-dash-consulting/n-dx/commit/d2b79c3a83eaeb73f4b46486f0ced7f2f385b7ae) Thanks [@ryrykeith](https://github.com/ryrykeith)! - hench finds the PRD on a project moved to the `.ndx/` layout when its config still holds the legacy default `rexDir: ".rex"`: `ndx work --task`, `--resolve` and `--plan-queue` follow the layout's rex dir, while a deliberate value still wins. `ndx migrate-layout` rewrites a legacy-default `rexDir` and verifies it; the dashboard shows the layout's rex dir as the field's default.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Create `.hench/runs`, `.hench/reviews` and `.run-logs` owner-only (0700), and the run records, event files and logs inside them at 0600.

- [#907](https://github.com/en-dash-consulting/n-dx/pull/907) [`8bff582`](https://github.com/en-dash-consulting/n-dx/commit/8bff582e801e99c91823a6077927309125e8d19b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - New `hench runs diagnose <run-id> [--format=json]` explains why a run did not complete, using fixed rules and no model call. It names the class (test-gate-new, test-gate-preexisting, completion-held, review-blocked, claim-lost, budget-timeout, vendor-transient, no-changes or unclassified), the evidence behind it, the ranked next actions, and the attempt number out of 2. A run counts as completion-held when its completion was not applied (a completion that was applied or bypassed is not a hold), when it was a gate-only retry, or when the completion gate refused on uncommitted work. That refusal outranks every rule but a lost claim, and its first action is to commit or discard the uncommitted paths, then verify. claim-lost covers only a claim taken by another worktree. A read-only refusal (the forked attempt made no edits and the task re-ran cold) never sets the class; it is one evidence line on the class the retry's own record gives. test-gate-preexisting means the gate failed only in files the run did not change: with no baseline run, it says the failure is in tests the run did not edit and was not checked on main, never that it predates the run, and its only action is to run the failing tests on main. An absolute path in the test gate's failure digest is read relative to the run's worktree, so it matches the file the run changed. A file the digest names both package-relative and repo-relative is listed once in the summary and evidence, by its repo-relative path. On the second failed attempt it no longer suggests a re-run. Runs that end in any status other than completed store this verdict as `diagnosis` on the run record. The verdict's one-line summary becomes the task's `failureReason` when it has none, or when its current one is an earlier run's verdict, so the next brief names the latest cause; a reason a person or the agent wrote is kept.
  
  A new experimental toggle, `hench.runVerdict` (off by default), adds a verdict banner at the top of a task's detail panel, above the description, when its latest run did not complete. The banner shows the class as a readable label (for example "Failure in tests the run did not edit"), the summary, the first next action and the attempt number.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - A task's saved `run` block can only tighten a run: `permissionMode`, `skipTestGate`, `maxTurns` and `tokenBudget` are honoured when they are stricter than the operator's flags and config and ignored with a `saved-setting-widens` warning otherwise, so `ndx work --resolve` reports the key that really won. An absent or empty `guard.allowedGitSubcommands` grants the language baseline to the Claude CLI, never a blanket `Bash(git:*)`, and the policy fingerprint hashes it the same way. While a repository is not trusted, `applyRepoTrust` also drops `guard.env.allow` and reverts a tracked `claudePath` and `apiKeyEnv` unless `.n-dx.local.json` sets them.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Bound vendor CLI sessions. The Claude CLI now receives `--max-turns` from the resolved turn cap; Codex, which has no turn flag, is capped by counting agent steps from its event stream. A new `guard.sessionTimeout` (default two hours, 0 disables) stops a session's process tree and ends the run with status `timeout`. New `hench.maxCostUsdPerRun` and `hench.maxCostUsdPerDay` caps (off by default) are checked before every vendor spawn against the run ledger, and a run that has reached one stops with `budget_exceeded`; a task's saved `run` block cannot raise them. SIGINT and SIGTERM now stop the vendor CLI in flight and record the run as cancelled, and a second signal terminates it before exiting. Claude tool results are recorded on the run's tool calls, and API-provider runs keep the guard's audit summary and session counters on the run record.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Run the agent's `run_command` and `git` children inside an OS sandbox (Seatbelt on macOS, bubblewrap on Linux): read-write to the project and a private scratch directory, read-only to the toolchain, no access to credential directories or hench's own state, and no network unless allowed. On by default; switched off only from the environment (`NDX_SANDBOX=off`), `.n-dx.local.json` or the user config, never from a tracked file. An autonomous run refuses to start when no backend is usable, unless the operator opted out. Each run prints the posture it runs under.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Run the Claude CLI that `ndx work` drives inside the same OS sandbox as the agent's tool commands: the project read-write except hench's own config, the CLI's own config and login, the n-dx install its MCP servers start from, and no access to the operator's other credential directories. On macOS its network is TCP 443 to any host, the system resolver, loopback (every local TCP port) and Unix sockets inside the project and scratch directories; on Linux bubblewrap cannot filter the network, so the CLI shares the host network unrestricted. Codex keeps its own `--sandbox workspace-write` confinement. Autonomous Claude runs refuse to start unconfined unless the operator opted out.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - `list_directory` and `search_files` now run every entry they visit through the guard's path check, so blocked directories and files are left out of listings and search results rather than only being refused as the top-level argument. The guard baseline's secret-path patterns gain `.n-dx.local.json`, the machine-local override file that holds API keys.

- [#961](https://github.com/en-dash-consulting/n-dx/pull/961) [`38283ac`](https://github.com/en-dash-consulting/n-dx/commit/38283ac4b6acc20e7609d4211c90d4fdbb4bcf99) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work`, `--resolve` and `--plan-queue` report a missing PRD folder as missing, naming the folder they looked in and where the layout expects it, instead of calling the project v1.

- [#961](https://github.com/en-dash-consulting/n-dx/pull/961) [`17cef29`](https://github.com/en-dash-consulting/n-dx/commit/17cef29c97c2b3018af0e5af931d8ba1ce459a05) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Before a run, n-dx commits its own pending planning files — the PRD folders and the project config, in either layout — as a commit of their own (`chore(prd): commit planning changes before run`, with the `--task` item's `N-DX-Item` trailer), then starts. Any other uncommitted file still refuses, and the refusal now lists only those files. `--resolve` reports the files it would commit as `workspace.planningCommit` and a `planning-commit` warning, which the dashboard and Sidecar show before a start. `--allow-dirty` still leaves the tree alone.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`b662b3a`](https://github.com/en-dash-consulting/n-dx/commit/b662b3a19989f9d16d7d3827fb452da57ef04dd5) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx work --task=<change> --reset-deferred --resolve` reads the change's tasks as the reset would leave them (the operator's own under `--mine`), so a change whose only open task is deferred reports that task instead of a not-actionable refusal: the preview now matches the run.

- [#961](https://github.com/en-dash-consulting/n-dx/pull/961) [`f6c12eb`](https://github.com/en-dash-consulting/n-dx/commit/f6c12ebcb425c16368e54f763dfab6cc024b0ef7) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `hench run --mine --epic-by-epic` now reports the flag conflict before checking for a PRD folder.

- [#907](https://github.com/en-dash-consulting/n-dx/pull/907) [`91d5b85`](https://github.com/en-dash-consulting/n-dx/commit/91d5b857fd888e1fbf76a6f995aba0662be65493) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The run verdict now reads a vendor failure from the run's error as well as from failure events, so `vendor-transient` fires on default config (the event pipeline is off by default). An auth, rate-limit or transient error counts; an auth failure's action is to re-authenticate the vendor CLI and re-run, not to retry later. `no-changes` now needs the agent to have made a tool call, so a run that dies on its first turn from a vendor or CLI error is no longer told to tighten its done-when. `classifyVendorError` classes a CLI "session limit" message as `rate_limit`.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`c772b48`](https://github.com/en-dash-consulting/n-dx/commit/c772b48ded3518371cf488f2f2c2806ba4bd0c59) Thanks [@endash-shal](https://github.com/endash-shal)! - Strip additional credential variable names from child environments, including PAT, key, password, JWT, DSN, session, webhook and database URL names. Named directory and desktop session plumbing still passes. Tools that require a newly filtered variable must list it in a trusted `hench.guard.env.allow` policy. An exact user deny now takes precedence over plumbing exceptions.
  
  Keep valid user environment denies when a repository policy field is malformed. Refuse credential writes to tracked or unclassifiable local config, warn for other local writes, classify CI's local-config checks through the existing trust classifier, and explain skipped Claude settings when git cannot answer without printing the configured binary.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Document `hench.maxCostUsdPerRun`, `hench.maxCostUsdPerDay` and `hench.guard.sessionTimeout` in `ndx config` help and `hench config`, and expose them in the dashboard's hench settings.

- [#930](https://github.com/en-dash-consulting/n-dx/pull/930) [`daf18c9`](https://github.com/en-dash-consulting/n-dx/commit/daf18c9a70db2e72281c09c0af58bc5f0fca264a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Sidecar's Diagnose run lens reads the task's newest run in any worktree of the repository and names the worktree it came from. A run still recorded as running whose process is gone is no longer told to the model as still running: it is classified, and the packet says that ending it from Live records the end. `hench runs diagnose` classifies such an orphaned run the way ending it would record it, without saving anything.

- [#901](https://github.com/en-dash-consulting/n-dx/pull/901) [`6ade936`](https://github.com/en-dash-consulting/n-dx/commit/6ade93699652bcd8b969df739b5cfd290a60dc0e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add the Sidecar drawer behind `web.sidecar`, which stays off by default. With it on, a top-nav Sidecar button (⌘J) docks a resizable drawer beside every page: a transcript that resumes from its cursor after a reload, a composer with Stop, an agent picker fed by `/api/llm/catalog`, and tool calls that expand to their raw input and result.
  
  - Permission cards are decided in order, oldest first, with an orange paused bar while the agent waits, ⌘↵ / ⌘⌫, a deny note sent to the agent, "Always allow" only where a call can be allow-listed, and a command card's effects from the command manifest with layout paths expanded. Ending a session withdraws its waiting cards, drawn as denied with "session ended". A top-nav badge counts waiting cards.
  - The drawer names a missing vendor CLI with its install command, and a signed-out one with its login command, which survives a reload.
  - Sessions take a target and can be renamed or re-lensed through `PATCH /api/sidecar/sessions/:id`; the lens packet now opens a session's first turn as well as a refreshed one. `GET /api/sidecar/lenses` lists each lens and whether it is available.
  - A sessions list shows each session's branch, lens, model, turns, cost and waiting cards, with Resume, Rename and End, for this worktree or all of them.
  - The drawer attaches the current page's item, including a task picked in the Tasks tree, and picks its lens; a lens that is not built yet shows "not available yet" and the session runs General.
  - Each finished turn writes a `sidecar` line, with its lens, to the dashboard usage ledger, and LLM Utilization shows Sidecar spend as its own bucket.
  
  Outside the flag: Claude tool results now reach hench runs as well as the Sidecar. The session driver turns each `tool_result` block on a Claude stream-json `user` line into its own event carrying the call's id, and hench records each result on the call it names without changing turns, completion or token totals. The dashboard's status dock drops the worktrees pill, and the uncommitted-files warning becomes an orange "N uncommitted" chip in the bottom bar that opens the same commit panel.

- [#930](https://github.com/en-dash-consulting/n-dx/pull/930) [`b29c7b1`](https://github.com/en-dash-consulting/n-dx/commit/b29c7b111fa12a8ef8caad43a3805e7f0a0b30bb) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `requireUnblocked` is a run option: `ndx work --resolve` lists `--require-unblocked` and reports it under `resolved`, and the dashboard's execute route passes it and refuses, naming the open blockers, a task whose blockers are not completed. A Sidecar run-plan lane step with `--require-unblocked` now starts from a work card carrying that option, and the work card preview lists the task's unfinished blockers.

- [#901](https://github.com/en-dash-consulting/n-dx/pull/901) [`f1b41dc`](https://github.com/en-dash-consulting/n-dx/commit/f1b41dc389d50716424882a1c4a034375806ed87) Thanks [@ryrykeith](https://github.com/ryrykeith)! - llm-client gains resumable multi-turn vendor CLI sessions (`startVendorSession`, `resumeVendorSession`: start, sendTurn, interrupt, end and resume on the Claude and Codex CLIs, each turn emitting RuntimeEvents with token usage). The per-vendor resume and fork argv, output parsers and session-id capture moved out of hench's CLI adapters into llm-client's session drivers, which the adapters and the fork strategy now build on; hench's behaviour is unchanged.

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
- Updated dependencies [[`8ecedbe`](https://github.com/en-dash-consulting/n-dx/commit/8ecedbe58e29f3b776fd2abf78ad36a72fdc4d41), [`4406726`](https://github.com/en-dash-consulting/n-dx/commit/44067261f2bbedd0aaf89485ea24c0376bf686ff), [`dc7c024`](https://github.com/en-dash-consulting/n-dx/commit/dc7c0248f9989e63e7eacafb621445e2f99aab30), [`cfdc67c`](https://github.com/en-dash-consulting/n-dx/commit/cfdc67c6c577a9543d3aebee17ebb36b5d544fc9), [`ad6d15d`](https://github.com/en-dash-consulting/n-dx/commit/ad6d15d964cd561a8d5c97125bccd13da76c8282), [`7c74c0a`](https://github.com/en-dash-consulting/n-dx/commit/7c74c0a4ae2177c037764e88250d7da8314cceca), [`1d9d42e`](https://github.com/en-dash-consulting/n-dx/commit/1d9d42eb9e68c697b185755779f1514ce123957c), [`d273ed6`](https://github.com/en-dash-consulting/n-dx/commit/d273ed6b775380b42f73fe33461ec1bb7f1e6478), [`487b1f3`](https://github.com/en-dash-consulting/n-dx/commit/487b1f3110e6d483aa954d321ad7e2620f4cc0f5), [`9819d06`](https://github.com/en-dash-consulting/n-dx/commit/9819d060a940af8643aca5a75d56e8f33c282df8), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`00aab92`](https://github.com/en-dash-consulting/n-dx/commit/00aab92e5851881e9a1cc41c9a9da64cc8561b7b), [`a1f8c38`](https://github.com/en-dash-consulting/n-dx/commit/a1f8c38c9cb36811b1ddf1bc59bb1ad90b328d6a), [`0e1a76c`](https://github.com/en-dash-consulting/n-dx/commit/0e1a76cec65ce9dc65ec3631ff8a2e5357ac6e30), [`18f73d1`](https://github.com/en-dash-consulting/n-dx/commit/18f73d1adc74e9270393af01bd8bc08a00d58f31), [`aa24773`](https://github.com/en-dash-consulting/n-dx/commit/aa24773abcc085275cf75aee2969695500b437cf), [`c5c0b9c`](https://github.com/en-dash-consulting/n-dx/commit/c5c0b9cff96aa682dda19250eb1f9a65385ea1e0), [`4e5e18d`](https://github.com/en-dash-consulting/n-dx/commit/4e5e18d93dd694139980d4b3fc0b40c14bd4e014), [`56a78de`](https://github.com/en-dash-consulting/n-dx/commit/56a78de119d40fa2086328b0d9f05009799dd450), [`d84dbea`](https://github.com/en-dash-consulting/n-dx/commit/d84dbea303b556aaf934404bf144e0d28fc062f1), [`c01c1cf`](https://github.com/en-dash-consulting/n-dx/commit/c01c1cfdd02e8140e19816cdc7532a14536b691d), [`1e15277`](https://github.com/en-dash-consulting/n-dx/commit/1e1527735f30c89049e26dffcc3eefc30e713019), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`55a18e2`](https://github.com/en-dash-consulting/n-dx/commit/55a18e2b1656c6740d9b95545fb8c7fcce2c34c0), [`2947bf6`](https://github.com/en-dash-consulting/n-dx/commit/2947bf691d9891c3bd7e2f2a2e7098f6fd2681f2), [`d64421e`](https://github.com/en-dash-consulting/n-dx/commit/d64421ee2a37c0a5102d62e36c60f944b118b57a), [`aa502f6`](https://github.com/en-dash-consulting/n-dx/commit/aa502f6a067ba2cb77c8922f875ba01b235e526c), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`a3c5b79`](https://github.com/en-dash-consulting/n-dx/commit/a3c5b794609a0801e17abc192c1531399a1bc3dd), [`db72033`](https://github.com/en-dash-consulting/n-dx/commit/db72033f058aac14532464b04e01bc80c07fdc15), [`dde29c1`](https://github.com/en-dash-consulting/n-dx/commit/dde29c1a66fe3bce7df4c005aed56337c46e0df0), [`307ee83`](https://github.com/en-dash-consulting/n-dx/commit/307ee835e5fb504360140fc9b61ac83b513bad38), [`934527f`](https://github.com/en-dash-consulting/n-dx/commit/934527f210f57710738080c3ed3f6b337c8f901e), [`52d8828`](https://github.com/en-dash-consulting/n-dx/commit/52d8828fb29763f8796e006685332bc88bd8ae8a), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`3f117d9`](https://github.com/en-dash-consulting/n-dx/commit/3f117d98366e4ece1bcf0ecc2d24008050b9c347), [`b69d079`](https://github.com/en-dash-consulting/n-dx/commit/b69d079f2af71df65b3e00a5ff18a6db0dec7b6c), [`a18de95`](https://github.com/en-dash-consulting/n-dx/commit/a18de952f314153ab4a04eb353ab4b60eb702f66), [`43ae12a`](https://github.com/en-dash-consulting/n-dx/commit/43ae12ac004803765dd6a4871f81d80805367a52), [`7b964d4`](https://github.com/en-dash-consulting/n-dx/commit/7b964d4c4aaeea78589bfe4ce63d0e1989bc7f27), [`79ad886`](https://github.com/en-dash-consulting/n-dx/commit/79ad88697a378d559e39fa4768ebcb14bf9553d8), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`406be68`](https://github.com/en-dash-consulting/n-dx/commit/406be68f562d7bbbd85eb7a5e910acf2fdef1885), [`91d5b85`](https://github.com/en-dash-consulting/n-dx/commit/91d5b857fd888e1fbf76a6f995aba0662be65493), [`c772b48`](https://github.com/en-dash-consulting/n-dx/commit/c772b48ded3518371cf488f2f2c2806ba4bd0c59), [`59f8bb5`](https://github.com/en-dash-consulting/n-dx/commit/59f8bb54a2b22d65f854d3fe517969497e74aa50), [`6ade936`](https://github.com/en-dash-consulting/n-dx/commit/6ade93699652bcd8b969df739b5cfd290a60dc0e), [`a6ef368`](https://github.com/en-dash-consulting/n-dx/commit/a6ef3687b5d9c644c5d102e27da1e1440edde6bc), [`e8abbbd`](https://github.com/en-dash-consulting/n-dx/commit/e8abbbd2175c9bdceb9ca71a5021724a5c6b4093), [`fe857f1`](https://github.com/en-dash-consulting/n-dx/commit/fe857f1c07d21df8676b894960256e59aef881a5), [`953ec71`](https://github.com/en-dash-consulting/n-dx/commit/953ec71697c023f82e8625120094788ac1d9c1d0), [`a545c96`](https://github.com/en-dash-consulting/n-dx/commit/a545c96e51ff6dd0200744f45c9ba787f8582d6f), [`f1b41dc`](https://github.com/en-dash-consulting/n-dx/commit/f1b41dc389d50716424882a1c4a034375806ed87), [`3ef2ef4`](https://github.com/en-dash-consulting/n-dx/commit/3ef2ef4b41a95aa4e92df368a2ecd9cc040f2eaa), [`3ed8c4d`](https://github.com/en-dash-consulting/n-dx/commit/3ed8c4d08b3a76724ccc8a5aabfddd35fd68715e), [`b640e8c`](https://github.com/en-dash-consulting/n-dx/commit/b640e8c1a54a04101455b9fedec4dd9665294c25), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`83e32ac`](https://github.com/en-dash-consulting/n-dx/commit/83e32ace9dd3a612243015dfc1085b5b20ec0368), [`674186a`](https://github.com/en-dash-consulting/n-dx/commit/674186a290c5d6ff3068a6ba59e06ef18dac769e), [`e4f700c`](https://github.com/en-dash-consulting/n-dx/commit/e4f700cbf516f7c44724f8d0fda59e026bfac7b6), [`a41a7a2`](https://github.com/en-dash-consulting/n-dx/commit/a41a7a21a5f2d39b08e5b163bd47d2bfb859284b), [`401166b`](https://github.com/en-dash-consulting/n-dx/commit/401166bce49465f4de5e7a9f9049a4f553b68b5f), [`fc0e78c`](https://github.com/en-dash-consulting/n-dx/commit/fc0e78cdb4fb656a4c4aa493b38a224447ebb807), [`f8c74bd`](https://github.com/en-dash-consulting/n-dx/commit/f8c74bd22fe4a0ffcd6e662ae9c969f289576267)]:
  - @n-dx/rex@0.10.3
  - @n-dx/llm-client@0.10.3

## 0.10.2

### Patch Changes

- [#878](https://github.com/en-dash-consulting/n-dx/pull/878) [`e288e41`](https://github.com/en-dash-consulting/n-dx/commit/e288e419d950d53f3e8266c3a4b6b2e0a94e854e) Thanks [@endash-shal](https://github.com/endash-shal)! - Pin the existing CLI invocation log discount at the completion gate and full
  run finalizer, including the rotated log and the case where genuine agent
  work remains uncommitted beside it. Reconcile the original PRD item with
  the runtime fix already on main.

- [#931](https://github.com/en-dash-consulting/n-dx/pull/931) [`0e063a2`](https://github.com/en-dash-consulting/n-dx/commit/0e063a218622a3aa856c3d854fbbcc2552459b81) Thanks [@endash-shal](https://github.com/endash-shal)! - Escalate a task that keeps failing to a stronger vendor or model before it is
  skipped as stuck. New settings, off by default: `hench.escalation.enabled`
  (false), `hench.escalation.after` (2 consecutive failures), `hench.escalation.vendor`,
  an optional `hench.escalation.model`, and `hench.escalation.maxAttempts` (1).
  When a task reaches `after` failures (or `hench.maxFailedAttempts`, if lower),
  its next attempt runs on the escalation vendor and model through the per-task
  settings resolution, on that vendor's CLI when it has one; an explicit
  `--model` flag and a task's saved `run` block keep their precedence. Hench
  logs one line per escalated attempt, records `escalation` on the run record,
  and `ndx work --resolve` reports it. Only when the escalated attempts also
  fail is the task skipped as stuck. `ndx config`, `hench config` and the
  dashboard offer the new keys.
  
  Stuck and forced-advancement exclusions now also apply when selecting from a
  v1 PRD, where they had stopped taking effect.

- [#931](https://github.com/en-dash-consulting/n-dx/pull/931) [`75005d4`](https://github.com/en-dash-consulting/n-dx/commit/75005d43e70d932c1e298906604aba6979fd81bd) Thanks [@endash-shal](https://github.com/endash-shal)! - A test-gate failure now tells the next attempt what failed. When the full test
  gate fails a run, hench records a short `failureReason` on the task: the
  failing tests (vitest, jest and node:test output) with the first assertion or
  error line of each, or the last 20 lines of gate output when none can be read,
  capped and redacted like the run log. A failing test in a file the run itself
  added or changed carries a hint that the test may be wrong and should be fixed
  rather than the code. The next brief shows it under "Previous attempt failed",
  and a run that completes the task clears it. Works for every vendor.

- [#931](https://github.com/en-dash-consulting/n-dx/pull/931) [`e147a8f`](https://github.com/en-dash-consulting/n-dx/commit/e147a8fd658bb12dd687592b9d983a88697ebdfc) Thanks [@endash-shal](https://github.com/endash-shal)! - API and local agents edit files without rewriting them whole. hench's tool set for the API, local and Gemini loops gains `edit_file` (replace an exact `old_string` with `new_string`; it must match once unless `replace_all` is set, the error names the count, and CRLF files keep their line endings), and the system prompt tells those agents to use it for existing files. `write_file` now refuses to replace an existing file larger than `hench.guard.writeShrinkMinBytes` (default 1024) with content under `hench.guard.writeShrinkRatio` of its size (default 0.5, 0 disables) unless the call passes `rewrite: true`, and points the model at `edit_file`. Livelock, plan-only and completion checks, run summaries and run events count `edit_file` as a file change. Both keys are documented in `ndx config --help`, offered by `hench config` and the dashboard, and checked by the repository trust review.

- [#931](https://github.com/en-dash-consulting/n-dx/pull/931) [`c5a6067`](https://github.com/en-dash-consulting/n-dx/commit/c5a6067cfe5db0239e428ecb218a0dc8f92c3a98) Thanks [@endash-shal](https://github.com/endash-shal)! - Local-model runs survive a dropped LM Studio connection. A refused or dropped connection to the local server (`fetch failed`, `ECONNREFUSED`, `ECONNRESET`, `UND_ERR_SOCKET`, …) is retried with capped exponential backoff on the provider's blocking and streaming paths and in hench's local tool loop, configured by the new `llm.local.maxRetries` (default 6), `llm.local.retryBaseDelayMs` (default 2000) and `llm.local.retryMaxDelayMs` (default 60000) — about two minutes, long enough for a model reload. When those run out the error is a retryable `ClaudeClientError` with the new reason `"network"`, naming the server, the attempts made and the settings to raise, and hench's local loop retries the turn again on `hench.retry.*` before failing the task. A request that hits `llm.local.timeoutMs` still fails without a retry. The settings are listed and validated by `ndx config`.

- [#931](https://github.com/en-dash-consulting/n-dx/pull/931) [`95875df`](https://github.com/en-dash-consulting/n-dx/commit/95875df8e3ddd5fb6a931df791fa6891c1c0fc07) Thanks [@endash-shal](https://github.com/endash-shal)! - Local-model runs no longer die on a slow turn or a malformed reply. Node's fetch waits at most 300 s for response headers, and LM Studio sends none for a non-streamed completion until generation finishes, so a slow model's turn failed with `UND_ERR_HEADERS_TIMEOUT` whatever `llm.local.timeoutMs` said — and the connection retries then resent the same slow request. Local completions (the provider's blocking path, and hench's local tool loop, context summarizer and verifier) are now requested with `stream: true` and `stream_options.include_usage`, so the headers arrive at once, and the server-sent chunks are assembled back into the non-streamed response — content and reasoning concatenated, tool calls merged by index, the finish reason and the usage chunk — so tool-call parsing and token accounting read the same shape as before. `llm.local.timeoutMs` still bounds the whole request (0 = no limit), and a connection dropped mid-stream is retried like a refused one. No new dependency. A 400/500 from the local server saying the model produced malformed output (LM Studio: "The model produced output that does not match the expected … format", and similar) — or the same error arriving inside the stream as an error event — is now resent up to the new `llm.local.maxFormatRetries` times (default 3; 0 disables), one log line per resend; ordinary 400s such as a context-length error, streamed or not, are not resent. When the resends run out the error says what happened and names the setting. `parseLmStudioError` reads LM Studio's string-valued `error`. `ndx config` validates and documents `llm.local.maxFormatRetries`, and the dashboard's Local server settings gain a Retries row for it and the three connection-retry settings.
- Updated dependencies [[`e147a8f`](https://github.com/en-dash-consulting/n-dx/commit/e147a8fd658bb12dd687592b9d983a88697ebdfc), [`c5a6067`](https://github.com/en-dash-consulting/n-dx/commit/c5a6067cfe5db0239e428ecb218a0dc8f92c3a98), [`95875df`](https://github.com/en-dash-consulting/n-dx/commit/95875df8e3ddd5fb6a931df791fa6891c1c0fc07), [`2f058c3`](https://github.com/en-dash-consulting/n-dx/commit/2f058c31d7d95ff2703709872cb7ec2d83757685)]:
  - @n-dx/llm-client@0.10.2
  - @n-dx/rex@0.10.2

## 0.10.1

### Patch Changes

- [#867](https://github.com/en-dash-consulting/n-dx/pull/867) [`de8bc93`](https://github.com/en-dash-consulting/n-dx/commit/de8bc939849ed25a4376dca29ec18646cc906954) Thanks [@dependabot](https://github.com/apps/dependabot)! - Dependency updates: `@anthropic-ai/sdk` ^0.133.0 → ^0.137.0 (llm-client, hench), `web-tree-sitter` 0.27.0 → 0.27.1 (lang-runtime), and `react` / `react-dom` ^19.3.0 → ^19.3.1 (core, graview-face).

- [#892](https://github.com/en-dash-consulting/n-dx/pull/892) [`e8d2ad2`](https://github.com/en-dash-consulting/n-dx/commit/e8d2ad2ce54a19505dccf38a8b8f33d1a40cc4e4) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `rex change place --propose` and the `place_change` `propose` option record a new capability or constraint for a change when nothing on the placement shortlist fits; rex exports placement and `recordProposal` from its public entry point, and hench's Inbox refusal names the dashboard Plan page and `--propose`. The guides document both.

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
- Updated dependencies [[`3668341`](https://github.com/en-dash-consulting/n-dx/commit/3668341ec83e50ded68f9697fb5880833235d8fc), [`fd0913b`](https://github.com/en-dash-consulting/n-dx/commit/fd0913b4cae9d925f39ed90b9479bdf99b974e1e), [`de8bc93`](https://github.com/en-dash-consulting/n-dx/commit/de8bc939849ed25a4376dca29ec18646cc906954), [`e8d2ad2`](https://github.com/en-dash-consulting/n-dx/commit/e8d2ad2ce54a19505dccf38a8b8f33d1a40cc4e4), [`8ad160a`](https://github.com/en-dash-consulting/n-dx/commit/8ad160a1c836062a06ad70eeb3fbf726f9081942), [`5b22c31`](https://github.com/en-dash-consulting/n-dx/commit/5b22c3129a3bb1d5e17efb16e0ba0a44301567ce), [`c101993`](https://github.com/en-dash-consulting/n-dx/commit/c101993d87650ef58470c03e85584a0ecc3a4481), [`916ed4e`](https://github.com/en-dash-consulting/n-dx/commit/916ed4e7925e23a5f0bd2c059340f733f0a975ab), [`1df7e27`](https://github.com/en-dash-consulting/n-dx/commit/1df7e2744f2424cef8293290bcc04a901b138d41)]:
  - @n-dx/llm-client@0.10.1
  - @n-dx/rex@0.10.1

## 0.10.0

### Patch Changes

- [#846](https://github.com/en-dash-consulting/n-dx/pull/846) [`aa7886f`](https://github.com/en-dash-consulting/n-dx/commit/aa7886f0b4069fb6a06a0043d94f1b79b3afa709) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx config <pkg>.<key> <value>` refuses a key with a `__proto__`, `constructor` or `prototype` segment. `ndx config llm.__proto__.polluted x` followed `configs.llm["__proto__"]` onto `Object.prototype` and assigned there, in the CLI's own process; the write was never persisted, but the command now exits non-zero naming the segment and leaves every config file untouched. hench's `setConfigValue` applies the same guard behind its `CONFIG_FIELDS` allowlist.
  
  The `ndx work` command that `ndx work --resolve` prints is now correct on Windows for a path that ends in a backslash or contains a quote: backslashes before a `"` or the closing quote are doubled, as the argv rules every Node program decodes with require, so `C:\My Repo\` prints as `"C:\My Repo\\"` rather than `"C:\My Repo\"`.
  
  Four regular expressions that were quadratic on hostile input scan linearly: the `icacls` ACE parser behind owner-only config files (the same result on every icacls line; it now rejects a line with a `(` inside a flag group or a `:(` inside an identity, which icacls never prints), the trailing-separator trim in the MCP shim's workspace key, and the project-id slug in `ndx start` and its twin in the hub's new-project page (the same result on every input). `ndx ci`'s data-layer check now escapes every regex metacharacter in a layout directory name rather than only the dot.

- [#835](https://github.com/en-dash-consulting/n-dx/pull/835) [`96bc0a4`](https://github.com/en-dash-consulting/n-dx/commit/96bc0a4bddc1d5c6446e094d29a1b081801b257a) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx work` now completes a parent whose children are all completed, and commits the completed status. rex offers such a parent as the next task, but its work landed with its children, so a run on it changes no code. The completion gate refused every one of those runs ("No changes detected in git diff") and put the parent back to pending. The next run picked it again, and each refused run left its status writes uncommitted in `.rex/prd_tree/`. The gate now accepts an empty diff for a finalize-ready parent, using rex's own `allChildrenSuccessful` (now exported), and the completion commit carries it.
  
  The commit that lands a completed status now always has an `N-DX-Status: <id> in_progress → completed` trailer. On the commit-prompt path it never did: hench writes `completed` before the prompt runs, so the prompt read the item as already completed and left the trailer off. The completion-record commit had no status trailer at all.

- [#839](https://github.com/en-dash-consulting/n-dx/pull/839) [`2022063`](https://github.com/en-dash-consulting/n-dx/commit/2022063541e100ab26bf82d122eee011216b686d) Thanks [@endash-shal](https://github.com/endash-shal)! - A completed task now lands as one commit: its work, then its completion. Two
  things split them. The agent commits during its session, before hench's gates
  mark the task, so the completion followed in a `chore(prd)` record commit. And
  where the commit prompt did stage the status with the code, hench then wrote
  that commit's SHA onto the PRD item — a write that can only land after the
  commit — so every completed run still ended in a trailing `chore(prd)` commit.
  
  The SHA write is gone: a commit is tied to its item by the `N-DX-Item` trailer,
  as rex already attributes it. When the agent committed for itself, hench folds
  the completion into the run's last commit, adding `N-DX-Status` and, if it was
  missing, `N-DX-Item`. The fold only amends a commit this run made that is not
  a merge, not on any remote, not for another item, with no git operation in
  progress; otherwise the completion gets its own record commit and hench prints
  why. A gate-only retry folds into the earlier attempt's work commit.

- [#749](https://github.com/en-dash-consulting/n-dx/pull/749) [`a5c696f`](https://github.com/en-dash-consulting/n-dx/commit/a5c696f3acc9e63a7f5228bc499e64b5c95bd0eb) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `rex init` (and so `ndx init`) gives a project with no PRD an empty v2 tree, `product/index.md` stamped `rex/v2`, and no `prd_tree/`, so a new project no longer prints the v1 deprecation notice. A project that already has a PRD keeps its layout; moving a v1 PRD stays `ndx migrate`'s job. The next steps init prints use the v2 verb (`rex add --title=…`) whenever the tree is v2, fresh or migrated.
  
  Changes what a CLI command creates under the soft freeze: `rex init` / `ndx init` on a project with no PRD now writes the v2 layout instead of v1. No flag or MCP tool changes shape.
  
  On a v2 PRD whose product layer has no capability and no constraint, such as a fresh project, a change in the Inbox is no longer stuck: there is nowhere to place it, so `rex next`, `get_next_task` and `ndx work` select it and its tasks, `ndx work --task` runs it, and it completes when its last task does. With no target it stays unapplied in the Inbox until placed. Once the product layer has a capability or constraint, Inbox changes are held from selection and closing as before, and `change-placed-at-close` reports any that closed unplaced. rex exports `awaitsPlacement`, the one predicate all of these use.
  
  Changes a v2 selection and completion rule under the soft freeze: an Inbox change is held for placement only while the product layer has a capability or constraint to place it on. rex's public API gains `awaitsPlacement`; no MCP tool or CLI flag changes shape.

- [#839](https://github.com/en-dash-consulting/n-dx/pull/839) [`0e03074`](https://github.com/en-dash-consulting/n-dx/commit/0e0307419bbbf9a6a8a0222908f523ebdfac06ea) Thanks [@endash-shal](https://github.com/endash-shal)! - Windows: no more console windows from n-dx's child processes. `exec()` and `spawnCli` in llm-client gain a `windowsHide` option that defaults to true, and every other production spawn in the monorepo passes it; a new root policy test (`windows-hide-policy`) fails any spawn that does not. The vendor-CLI log `claude_commands.log` is now gitignored by `ndx init` and discounted by hench's uncommitted-work gate, so a fresh project's first agent run no longer refuses completion over it. The Overview page's isometric hero shows its Options button again.
- Updated dependencies [[`27b5833`](https://github.com/en-dash-consulting/n-dx/commit/27b583370e486993ec1760d169db8f4461e0f9ef), [`96bc0a4`](https://github.com/en-dash-consulting/n-dx/commit/96bc0a4bddc1d5c6446e094d29a1b081801b257a), [`a5c696f`](https://github.com/en-dash-consulting/n-dx/commit/a5c696f3acc9e63a7f5228bc499e64b5c95bd0eb), [`6144a9c`](https://github.com/en-dash-consulting/n-dx/commit/6144a9cd36eb62a872b0578dda68016c01f314e9), [`4443ec0`](https://github.com/en-dash-consulting/n-dx/commit/4443ec08e1432dd0648c5e1c8f972408d3bff5c9), [`166e33f`](https://github.com/en-dash-consulting/n-dx/commit/166e33fc06eee3b00482fa5283eb0e3731af6efe), [`a827aaa`](https://github.com/en-dash-consulting/n-dx/commit/a827aaa8d854d328271ff4411ba0fe6158c3195d), [`be77a84`](https://github.com/en-dash-consulting/n-dx/commit/be77a847e3b0805b8e76c0d0ea89bcc0e099d538), [`2b00932`](https://github.com/en-dash-consulting/n-dx/commit/2b00932c9219ba7eb18f446493e2549170aafe48), [`240579c`](https://github.com/en-dash-consulting/n-dx/commit/240579c9200b144629a6069cf9a752d4eaaa1492), [`9e18581`](https://github.com/en-dash-consulting/n-dx/commit/9e185812cb4ec52603e67d6c295568ea5334b4ec), [`4ce8d35`](https://github.com/en-dash-consulting/n-dx/commit/4ce8d35c2939007e44995d3fc0334863965a0b4c), [`60c910a`](https://github.com/en-dash-consulting/n-dx/commit/60c910a463e935bf6af6715f31a416e2ba1d7050), [`7c12c18`](https://github.com/en-dash-consulting/n-dx/commit/7c12c182e92139a5201affc48343ce00eb442f55), [`c92eb9c`](https://github.com/en-dash-consulting/n-dx/commit/c92eb9ca7114170beda601782aecae71992d40da), [`582752e`](https://github.com/en-dash-consulting/n-dx/commit/582752ec5bda44987ab8d9614ec19620e84f3140), [`6957df6`](https://github.com/en-dash-consulting/n-dx/commit/6957df6c10ddb5a49cc74d82a452470fc4b492f8), [`7fa688f`](https://github.com/en-dash-consulting/n-dx/commit/7fa688f0127249893d469e67716780ab8c1bb15d), [`dd7c1ed`](https://github.com/en-dash-consulting/n-dx/commit/dd7c1ed4fd2f34039b3b11b3416a34fc57d5a82f), [`2471bd7`](https://github.com/en-dash-consulting/n-dx/commit/2471bd7263746886671f0c29cb8abe94bf28b8c1), [`0e03074`](https://github.com/en-dash-consulting/n-dx/commit/0e0307419bbbf9a6a8a0222908f523ebdfac06ea)]:
  - @n-dx/rex@0.10.0
  - @n-dx/llm-client@0.10.0

## 0.9.1

### Patch Changes

- [#715](https://github.com/en-dash-consulting/n-dx/pull/715) [`550c099`](https://github.com/en-dash-consulting/n-dx/commit/550c099f0e81cb18b20d3fecd619d549bf4d2f61) Thanks [@endash-shal](https://github.com/endash-shal)! - The base workflow now tells an agent when to use the two v2 tools its run is
  granted, and a task-less change is covered end to end as a unit of work.
  
  `get_capability` and `place_change` are in the rex MCP tools a run may call,
  but no prompt asked for either, and the rule behind that list is that a tool
  no prompt asks for does not belong in it. The base workflow
  (`.rex/n-dx_workflow.md`, rewritten by `ndx init`) now says: on a v2 PRD, read
  a capability with `get_capability` when the brief's trimmed entry cannot tell
  you whether the change is finished (step 2); and place a follow-up captured
  with `add_item` using `place_change`, because an untargeted change lands in
  the Inbox carrying `needsPlacement` and is never selected autonomously from
  there (step 9). The autonomous adversarial-review pass says the same of the
  findings it captures. A test now checks that every granted tool is named in
  the base workflow, and that `apply_change` — the one PRD write the completion
  hold cannot withdraw — stays operator-only; the allowlist's own comment
  carries that rationale.
  
  A hench integration test runs a task-less change through a real v2 tree: the
  store `resolveStore` returns is the change layer, selection picks the change
  itself and claims it, picks a task over its change where one exists, refuses
  rather than falling back to the v1 selector when v2's rules leave nothing to
  run, and a completion held on the claim is written to the change's
  `state.yaml` once the test gate passes.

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

- [#675](https://github.com/en-dash-consulting/n-dx/pull/675) [`6f66b58`](https://github.com/en-dash-consulting/n-dx/commit/6f66b588046a3c844351ab6eba1879bb4b3dffbf) Thanks [@endash-shal](https://github.com/endash-shal)! - `contextWriteFloor` no longer returns 0 for a project whose prompt-cached runs
  have all failed, so the tuners' token-budget clamps hold in the situation they
  were built for.
  
  The floor counted only runs that both completed and wrote cache. A run set
  with no completed run therefore measured 0, however much cache its runs wrote
  — and every clamp built on it (`Math.max(proposed, floor)` in `adaptive.ts`
  twice and `workflow.ts` once) degenerated to a no-op, on a project that was
  already failing every run. It now falls back to the cheapest
  `cacheCreationInput` among the cache-writing runs — the cache-write component
  rather than the run's total, because a failed run's total also carries whatever
  work it managed before failing.
  
  That fallback is an *upper* estimate of arrival cost, not a lower bound:
  `cacheCreationInput` sums a run's cache writes over every turn, not the arrival
  write alone. So it is applied only where a budget is being raised. The
  high-usage cap in `workflow.ts` exists to curb waste, and flooring it with the
  fallback would lift it to the cheapest runaway's whole cache-write total — on a
  set of 3M-cache failures it proposed 3M instead of the intended reduction. That
  cap now clamps only to a floor measured from a run that completed, and
  `contextWriteFloorFromCompletedRun` says which kind of floor is in hand.
  
  The workflow tuner's high-usage threshold asked the same function a different
  question — "is this project prompt-cached?" — by testing `floor > 0`. Those
  are not the same question: whether totals carry cache writes is a property of
  how the runs were made, while the floor needs a run that survived. A new
  `hasCacheWrites` answers the first from any cache-writing run whatever its
  status, and `WorkflowStats` carries it as `promptCached`. An all-failed
  prompt-cached set no longer reads as uncached, so its 12x-inflated average is
  compared against the 1.2M cached threshold instead of the 100K uncached one
  and stops firing a suggestion the rescale exists to silence.
  
  Test hardening from the same review: both threshold tests now pin
  `successRate < 0.5` so neither can pass because the suggestion's other half
  stopped holding; the adaptive floor test is named for what it guards; and
  there is a case at the shipped 600,000 template budget that states which
  branch fires rather than looping over a possibly-empty list.

- [#675](https://github.com/en-dash-consulting/n-dx/pull/675) [`f049fd4`](https://github.com/en-dash-consulting/n-dx/commit/f049fd445d2a22ceff1bce210e4be43a54ec8579) Thanks [@endash-shal](https://github.com/endash-shal)! - The dashboard's Adaptive and Workflow tuners now propose token budgets in the
  units the budget is enforced in, and never below the cost a run pays to
  arrive.
  
  `routes-adaptive.ts` and `routes-workflow.ts` each carried a self-contained
  copy of hench's tuners, with the defect hench's own copy had already fixed:
  `totalTokens` was `input + output`, which on a prompt-cached run is roughly a
  twelfth of what `checkTokenBudget` enforces; the high-consumption threshold
  was a fixed 100,000 in those smaller units; and no proposal was clamped to the
  measured arrival cost. Unlike hench's tuners these routes are wired into the
  dashboard, so an operator could press Apply on a budget below the context
  write every run pays — and every run afterwards would fail before doing any
  work.
  
  The counting rule, the arrival-cost floor and the two thresholds now live in
  `packages/web/src/server/token-cost.ts`, a deliberate port of hench's module
  shared by both routes. Web does not depend on hench and adding a gateway to
  reach three pure functions would be an architecture change made in passing, so
  the port stays — and `tests/e2e/token-cost-parity.test.js` drives both
  implementations over the same fixtures and fails when they disagree. hench's
  two threshold constants moved into its own `token-cost.ts` and are exported,
  so the parity test compares real values rather than a third copy of the
  literals.
  
  Adjustments are also no longer labelled "auto-applied". Nothing in the server
  writes the config — the Apply button posts `automatic: false` — but the
  notification type was `auto-applied` whenever adaptive mode was enabled, which
  is the default, presenting an unapplied number as already in force.

- [#809](https://github.com/en-dash-consulting/n-dx/pull/809) [`cb236e9`](https://github.com/en-dash-consulting/n-dx/commit/cb236e93e169b0f10301f47ffa26e0bf681c9259) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Update `@anthropic-ai/sdk` to 0.133 (hench, llm-client) and `zod` to 4.6.7 (hench, rex, sourcevision, web). Both are additive releases with no change to n-dx behaviour.

- [#627](https://github.com/en-dash-consulting/n-dx/pull/627) [`8507518`](https://github.com/en-dash-consulting/n-dx/commit/8507518864af56e93cf8a6c2aad6c3bb9a9236a1) Thanks [@dependabot](https://github.com/apps/dependabot)! - Dev dependencies bumped, including vitest 5. No runtime change: the published packages ship the same code, and the one test that vitest 5 rejected (a `vi.mock` written inside a test body) now declares its mock at module scope.

- [#694](https://github.com/en-dash-consulting/n-dx/pull/694) [`c750769`](https://github.com/en-dash-consulting/n-dx/commit/c7507690569c629694c704b358a10bb38925bf80) Thanks [@endash-shal](https://github.com/endash-shal)! - A Codex or Gemini project with `llm.effort` set no longer warns on every run
  that its model "does not accept an effort setting".
  
  `llm.effort` is a Claude setting. Resolving it for a CLI spawn ran the
  allowlist check whatever the vendor, and that check does more than drop the
  value — it warns, which reads as a misconfiguration. Before hench's CLI loop
  resolved effort at all, nothing was sent and nothing was printed. A non-Claude
  model now returns before the check. A *Claude* model that cannot take effort
  still warns, which is the case the warning is for.

- [#787](https://github.com/en-dash-consulting/n-dx/pull/787) [`d7c49c3`](https://github.com/en-dash-consulting/n-dx/commit/d7c49c3927f08f5743f43274034dee29f6843ecb) Thanks [@endash-shal](https://github.com/endash-shal)! - Fail-forward mode: a settings toggle that commits work as it happens instead of letting it pile up uncommitted.
  
  With it on, an autonomous loop that finds work left in the tree after an iteration commits it and carries on, rather than refusing to continue — so an interrupted loop still leaves each finished iteration committed. Settings changes commit too, including ones made from the pre-run menu, which writes the same file through the same handler as the settings page. `--allow-dirty` suppresses it: the operator asked for their tree to be left alone.
  
  Every commit it makes is scoped to the paths that step touched and uses a constant message for its kind. Work that belongs to the operator is refused outright rather than committed: anything already staged (including a `git add -p` hunk selection), and anything at all while a merge, rebase, cherry-pick or revert is in progress — `git add` on a conflicted path marks it resolved, and mid-rebase the commit then succeeds with the conflict markers in it. A failed commit unstages whatever it had staged, so it leaves the index as it found it. It also refuses to commit a config that carries a credential. Commits carry the usual `N-DX` trailers. Nothing is ever pushed. Off by default, and with it off behaviour is unchanged.
  
  The toggle is read through `isFailForwardEnabled` in `@n-dx/llm-client` rather than from the dashboard's feature registry, because `ndx work` and the hench run loop are separate processes that never reach the web server — two readers of one toggle would have drifted. The value is re-read at each decision point, so turning it off mid-run is obeyed at the next boundary rather than after a restart.
  
  The toggle also carries an info control on the settings page explaining what is committed and when; `FeatureDefinition` gains an optional `details` field for toggles whose effects reach outside the dashboard.

- [#726](https://github.com/en-dash-consulting/n-dx/pull/726) [`87a04a7`](https://github.com/en-dash-consulting/n-dx/commit/87a04a75471bdc7ad07464d596e6d584f46dc2e6) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop a usage mark taken inside another mark's window from double-counting the overlap.
  
  `/ndx-work` marks a task and records it at the end; an `/ndx-adversarial-review`
  run inside that window marks and records too. The inner record was consumed
  first, so the task's window still contained it and claimed those tokens a second
  time — `ndx usage` and `get_token_usage` both over-reported.
  
  Every record now charges the span it claimed to the marks still outstanding that
  enclose it, and a mark's window is read less whatever was charged to it. The
  nested records sum to the outer window instead of overlapping, and the task keeps
  its own work from before and after the inner one.

- [#647](https://github.com/en-dash-consulting/n-dx/pull/647) [`a4af06e`](https://github.com/en-dash-consulting/n-dx/commit/a4af06ec00bfd0fd8ed37bed21cf04885a99dc62) Thanks [@dnaniel](https://github.com/dnaniel)! - The v1-to-v2 migration plan marks a capability or constraint `met` when its v1 item completed, and the plan's data stage stamps `metAt` with the drafted spec's hash, as `appliedAt` already stamps a completed change: without it every migrated capability read proposed forever. `specHash` and `nodeSpec` join rex's public API. The Graview projection's proposed product layer stamps the same, so a completed feature's capability reads met, one with an open amending change reads changing, and the capability declaration drops its `metAt` datetime (rex's `metAt` is a spec hash, said through `intentStatus`).
  
  A run record's commits carry how each was tied to the run (`attribution`: `start-head` on the live path), and `hench backfill-commits [dir]` fills `commits` on every record written without `startHead`, from the main branch's history: a subject naming the run id, then an `N-DX-Item` trailer naming the run's task, then the run's time window when no other run's holds the commit (the window proper before the `--pad`, and never a window longer than `--max-window`, so a run an audit ended weeks later claims nothing). Merge and `chore(prd)` commits are never attributed; a record that has commits is left alone, so the command is idempotent; `--dry-run` reports without writing. On n-dx's own history it ties 638 commits to 569 of 673 runs.
  
  The projection reads that evidence: every commit a run record names is a `commit` node that `landedFor` the run's task, carrying the record's `attribution` (a trailer commit says `trailer`), with author and date from git. A capability is `realizedIn` the zones of the files changed by every commit that landed for a change placed on it, `amends` or `touches`, or for the work under that change, from trailers and run records alike; `loadCommitFiles` joins rex's public API for the file scan. The face's capability page, zone page and coverage picture fill in accordingly.

- [#623](https://github.com/en-dash-consulting/n-dx/pull/623) [`090e111`](https://github.com/en-dash-consulting/n-dx/commit/090e111efc45edac8a0bcdf420fd55b2baabc117) Thanks [@mikemikimike](https://github.com/mikemikimike)! - Filter credential-shaped environment variables before launching vendor CLIs,
  including retries and cross-vendor reviewers, while retaining the active
  vendor's authentication, including Claude's active Bedrock and Vertex modes.
  An explicit `hench.guard.env.allow` entry permits the matching variables to
  reach hench runs and the cross-vendor reviewer; projects that need additional
  credentials for tests or MCP servers must opt in there. One-shot completions
  from rex, sourcevision and the dashboard always use the default filter.

- [#694](https://github.com/en-dash-consulting/n-dx/pull/694) [`15f6a6a`](https://github.com/en-dash-consulting/n-dx/commit/15f6a6ad3e2ecbc8f26cf361971dc2cd657dbc96) Thanks [@endash-shal](https://github.com/endash-shal)! - A rex lock held while a run ends no longer counts as the run's own work.
  
  The blanket `.rex/` prefix that the bookkeeping list replaced covered
  `prd.lock`, `prd.json.lock`, `reshape.lock` and `.backups/`. The list did not,
  and `rex init` does not gitignore them either — it appends only
  `n-dx_workflow.md`, `execution-log*.jsonl` and the derived cache. The lock and
  backup patterns live in the `ndx.gitignore` block an operator pastes by hand,
  so on a project that skipped that paste they are untracked and reach
  `git status --porcelain --untracked-files=all`. A lock held while the
  end-of-run snapshot was taken — the dashboard refreshing, an MCP write — read
  as changed work and fired the full-suite gate on a run that had produced none.
  
  `prd_tree/`, `.cache/` and `tree-meta.json` are no longer spelled by hand in
  that list either: the rex gateway already re-exports all three, and a rename on
  rex's side the list did not follow would have silently stopped discounting what
  it names.

- [#675](https://github.com/en-dash-consulting/n-dx/pull/675) [`e542de9`](https://github.com/en-dash-consulting/n-dx/commit/e542de9907b31ff7d67d0f6283a9256686375a14) Thanks [@endash-shal](https://github.com/endash-shal)! - A task whose only change is `.rex/workflow.md` or `.rex/config.json` can
  complete through `ndx work` again.
  
  Before the test gate, hench asks whether a run changed anything. That question
  was answered by three directory prefixes — `.rex/`, `.hench/` and `.ndx/` —
  and everything beneath one of them was bookkeeping. But not everything under
  `.rex/` is: `workflow.md` goes into every agent brief and `config.json` is
  project configuration. A run that edited only those read as "no changes", so
  the gate never ran and the completion check rejected the claim — permanently,
  since nothing the agent could do would produce a change the gate could see
  ([#539](https://github.com/en-dash-consulting/n-dx/issues/539)). The `.ndx/` entry had the same effect on the container layout.
  
  The blanket prefixes are now an explicit list: all of hench's own state, plus
  rex's own records — `prd_tree/`, `.cache/`, `execution-log.jsonl` and its
  rotation, `tree-meta.json`, `archive.json`, `pending-proposals.json` and
  `acknowledged-findings.json`. Everything else under `.rex/` or the container
  counts as the run's work. The list is spelled for both layouts through the
  layout resolver, and the changed-file gate, the reviewer's repaired-files
  filter and the completion diff summary are all built from it, so the three
  cannot disagree about what counts as work.
  
  One behaviour follows from the narrowing rather than being aimed at: analysis
  output under `.ndx/sourcevision/` now counts as a change, as `.sourcevision/`
  always did on the legacy layout. The two layouts had disagreed about an
  otherwise identical run.

- [#662](https://github.com/en-dash-consulting/n-dx/pull/662) [`3f50210`](https://github.com/en-dash-consulting/n-dx/commit/3f50210529ca205d7791cb798ade0162faf8debc) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Review is now a project setting: `hench.review.mode` (`off`, `self`, `pair`;
  default `off`), `hench.review.vendor` (`claude` or `codex`; unset means the
  other one) and `hench.review.rounds` (1-3, default 2). `self` runs the review
  pass exactly as `--review` does; `--review`, `--no-review` and a task's saved
  `run.review` still win. `pair` is recognised but pair review is not built yet,
  so it runs no review and says so — it never falls back to self review. Pair
  mode is refused when the reviewer is the executor's own vendor, the executor is
  not claude or codex, or the provider is `api`. `ndx config` rejects values
  outside those sets, and `ndx work --resolve` reports the three settings under
  `review`, each with the key that supplied it.

- [#738](https://github.com/en-dash-consulting/n-dx/pull/738) [`a7f9a21`](https://github.com/en-dash-consulting/n-dx/commit/a7f9a218efa35fa898643a3eeec51a331c8a003b) Thanks [@endash-shal](https://github.com/endash-shal)! - Hench's rolling output window is off by default under vitest, so agent output reaches a test runner through `console.log` rather than raw `process.stdout` writes it cannot attribute to a test. A test that needs the window opts in with `_overrideTTY`.

- [#715](https://github.com/en-dash-consulting/n-dx/pull/715) [`0aa9b18`](https://github.com/en-dash-consulting/n-dx/commit/0aa9b184322e43d971c3725bca3b3d0bfec7ecd9) Thanks [@endash-shal](https://github.com/endash-shal)! - hench runs work on a v2 tree. v1 is unchanged.
  
  - **Selection.** `ndx work` selects with rex's v2 selection (the unit `get_next_task` returns) instead of the v1 selector over the projected change layer, so Inbox changes and gated changes are no longer picked. `--task` accepts an id or a display id, and `--resolve` reports the unit by its real id and checks its claim on that id. `--loop` moves through v2 units until none are left. `--epic-by-epic` and `--epic` are refused because a v2 tree has no epic level.
  - **Brief.** The agent brief is rex's change brief: the task, its change, and the capabilities and constraints the change touches or amends. Commit trailers and session filters still follow the task, and workflow.md is always carried, rendered outside rex's brief budget as on v1.
  - **Completion.** hench completes a task through rex's v2 runtime (`completeV2Work`), as `update_task_status` does: completing a change's last task completes the change and applies its amendments per `rex.applyOn`. Before, the v1 ancestor cascade completed the change without applying it.
  - **Bookkeeping.** A v2 tree's `product/` and `changes/` folders (`state.yaml` included, in both the `.rex` and `.ndx/rex` layouts) count as PRD bookkeeping: a completion's writes there no longer trigger the full-suite gate, read as reviewer repairs, or show up in the completion diff. The completion commit stages only the files rex's save report names, never `product/` or `changes/` whole, so an operator's edit in flight there stays out of it; with no report it stages nothing there (v1 still falls back to `prd_tree/` whole). A reported `state.yaml` also stages the untracked intent files of the nodes it holds rows for, so completing a follow-up placed through MCP after an earlier commit lands its `index.md` with its state instead of leaving a state row for a node git does not have; an operator's untracked draft in that folder has no row and stays out. When such a node's change was placed out of a committed Inbox (`place_change`), the whole move is staged: every committed Inbox file of that change and the untracked file now holding the same node, with their folders' `state.yaml`, so HEAD neither holds the change in two folders nor splits it between them. The review pass checks `changes/` and `changes/inbox/`, where unplaced changes wait, for an existing item before filing a duplicate.
  - **Agent tools.** The agent's rex allowlist adds `get_capability` and `place_change`; `apply_change` stays operator-only.
  - **Kept completion.** A failure after a completion applied its change (a rejected commit, review-repair staging or commit, or a bypassed completion followed by a failed test gate) no longer reopens the change, which used to leave the change pending with `appliedAt` set and the amendment in the product layer. hench keeps that completion and fails the run, listing every uncommitted path with the commands to commit them under the task's `N-DX-Item` trailer. A completion that applied nothing is still withdrawn as before.
  - **Enclosing claims.** `ndx work --task=<id>` is refused when another worktree claims a change enclosing the task, naming the change and its holder, instead of working the task alongside it; `--resolve` reports the same refusal (`claimed-elsewhere`). Selection and `--resolve` share one `TaskClaims.heldByEnclosingChange` check.
  - **Inbox.** `ndx work --task=<id>` is refused up front for an Inbox change (`needsPlacement`) or a task inside one, naming `rex change place` / `place_change`; `--resolve` reports the same refusal (`not-actionable`). Before, the run worked the change and ended completed with the item still open, because rex refuses to close an unplaced change.

- [#741](https://github.com/en-dash-consulting/n-dx/pull/741) [`f0148e7`](https://github.com/en-dash-consulting/n-dx/commit/f0148e7462961b31a962677bc6310adec66438b1) Thanks [@endash-shal](https://github.com/endash-shal)! - Report a run's loop position and the hub's queued requests on `GET /api/live`
  
  The Live overview could list a `--loop` run but not say where in the chain it
  was, and it counted the execute requests the hub had queued without naming any
  of them.
  
  Hench now records the position on the run record at run start
  (`RunRecord.loop`: the mode, the 1-based iteration and, for `--iterations=N`
  alone, the planned total), so a run reports its place while it is still going
  rather than only once it ends. A run started on its own carries no loop block —
  "1 of 1" would be a loop that does not exist. `GET /api/live` exposes it as
  `runs[].loop`.
  
  The queued requests reach the project server through the admission header the
  hub's proxy already sets on every `/api/live`, narrowed to the project being
  proxied the same way `GET /api/hub/queue` narrows under `/p/<id>/`. They are
  laid over the cached snapshot as `queue.queued`, named from the PRD index the
  answer already holds, so the request does no extra I/O and stays as fast as its
  cache makes it. The counts beside the list stay machine-wide, so a project
  waiting behind another project's run still sees why.

- [#662](https://github.com/en-dash-consulting/n-dx/pull/662) [`a19f176`](https://github.com/en-dash-consulting/n-dx/commit/a19f1763d2d609be1957a1562f7083ef785a62bc) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Pair review now runs end to end. With `hench.review.mode: "pair"`, the other
  vendor's CLI reviews the diff and reports; must-fix findings resume the
  executor's session to fix them, up to `hench.review.rounds`, and lesser findings
  are captured to the PRD. `GET /api/llm/config` reports `review.pairSupported:
  true`, so Robot Wrangler enables the Pair card. The review modes are documented
  in the configuration guide.

- [#662](https://github.com/en-dash-consulting/n-dx/pull/662) [`323ceca`](https://github.com/en-dash-consulting/n-dx/commit/323ceca26bf13747a83dfc71007e6c013fc91191) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `hench.review.mode: "pair"` now reviews. After a task validates, the other
  vendor's CLI starts a fresh session, reads the task, the changed files and the
  diff, edits nothing, and writes the findings report. The review runs on
  `llm.<reviewer>.reviewModel`, then `llm.reviewModel`, then the vendor default,
  and the run record carries `mode: "pair"`, the reviewer vendor and model. Until
  the fix loop lands, every finding, must-fix included, is captured or queued and
  the commit is not blocked. A reviewer CLI that is missing or signed out skips
  the review with a warning under `--review-optional`, as before.

- [#627](https://github.com/en-dash-consulting/n-dx/pull/627) [`00e7462`](https://github.com/en-dash-consulting/n-dx/commit/00e74627b65fe3bcc453d4330ef5d9969b82d177) Thanks [@dependabot](https://github.com/apps/dependabot)! - Production dependencies bumped: zod 4, ink 8, react 19.3, @anthropic-ai/sdk 0.131, @modelcontextprotocol/sdk 1.32.1 and pdfkit 0.20. TypeScript stays on 6.x because sourcevision parses source with its compiler API, which TypeScript 7 does not ship, and preact stays on 10.x until its web test and leave-guard changes are worked through. Schemas move to zod 4's two-argument `z.record`; reserved and loosely-typed state keys are declared optional, since zod 4 no longer treats a missing `z.unknown()` key as optional; and the SDLC evidence list keeps its at-least-one rule as a tuple so it still infers the non-empty type.

- [#727](https://github.com/en-dash-consulting/n-dx/pull/727) [`1fef845`](https://github.com/en-dash-consulting/n-dx/commit/1fef84561e11c69328222c0cd87008db78e56a65) Thanks [@endash-shal](https://github.com/endash-shal)! - The prune defaults stay at 20 trigger-pairs and 10 retained. No behaviour
  changes on upgrade; this records why they stand and pins them against a silent
  future edit.
  
  They were carried over when 0.7.1 made them configurable, and the comment on
  `DEFAULT_PRUNE_CONFIG` claimed they sat "where they were measured". They did
  not. The 0.7.1 post-release measurement batch (rex task d08b0479) was the
  measurement that was supposed to settle them, against the 10-run, $247.53
  pre-optimization baseline — and it cannot bear on them at all, for a reason
  that is structural rather than a gap in the data:
  `DEFAULT_HENCH_CONFIG` sets `provider: "cli"`, and only the API loops prune.
  `agent/lifecycle/cli-loop.ts` hands the conversation window to the vendor
  binary and never constructs a `ConversationPruner`, so a batch of
  default-config `ndx work` runs fires no prune whatever its cost totals say.
  Its figures are evidence about prompt caching and the primer, not about these
  two numbers. The batch's own deliverable,
  `docs/analysis/prompt-token-batch-2-results.md`, was never written.
  
  What the pair does rest on is arithmetic, and that is now stated where the
  values are: the gap between them is twenty messages, so each prune is followed
  by ten turns of pure append — the growth shape the prompt cache rewards — and
  the trigger is peak context. Moving either number trades a known cadence for
  an unmeasured one.
  
  Two tests in `context-prune.test.ts` back this. One pins the three shipped
  values as literals: the rest of that file is written against the exported
  symbols, so before this nothing asserted the values themselves, and a
  coordinated edit of the incidental `22`s elsewhere would have changed every
  project's prune cadence on upgrade with the suite green. The other asserts the
  gap property the defaults are chosen for — ten turns append after a prune
  without one firing, and the next turn crosses the trigger.
  
  Settling the numbers on evidence still needs a batch run against an API-loop
  provider; that is filed separately rather than left implied here.

- [#694](https://github.com/en-dash-consulting/n-dx/pull/694) [`32e9aea`](https://github.com/en-dash-consulting/n-dx/commit/32e9aea4d296c7c799e880adfccfeaf055a97d2d) Thanks [@endash-shal](https://github.com/endash-shal)! - `hench show <run> --repoint` now resolves a commit whose object is gone, and
  `get_token_usage` reports what a task actually cost.
  
  **Re-pointing from recorded facts.** A run record stores each commit's subject
  and author date so a rewritten SHA can be matched to its twin. Those facts were
  never read: rex answers "not in this repository" before any twin rule runs, and
  its twin key is author *email* + author date + subject, which the record did
  not carry. So the feature failed in precisely the case it was built for — a
  pruned branch, a fresh clone, `git gc` after a squash merge. Run records now
  carry `authorEmail`, and `repointCommits` takes an optional per-SHA `facts` map
  it falls back on when git cannot resolve the SHA. The author-date-subject and
  trailer-subject rules run from those facts; patch-id cannot, because it needs
  the object itself. An unmatched SHA is still reported, never dropped.
  
  **Cost in the rollup.** `costUsd` was `0` on every tuple and nothing ever set
  it, so `get_token_usage` reported zero cost for every PRD item. Each run is now
  priced at the model it recorded, before the rollup sums — a task's Haiku and
  Opus runs bill an order of magnitude apart, so one blended rate over the total
  would be wrong for every item that mixed them. A run with no model, or one the
  pricing table does not know, prices at the fallback rate, the same rate
  `rex usage` quotes for it.

- [#675](https://github.com/en-dash-consulting/n-dx/pull/675) [`8dc95b8`](https://github.com/en-dash-consulting/n-dx/commit/8dc95b816b1b257f2ced1d8d27ba7e27c2c01bbd) Thanks [@endash-shal](https://github.com/endash-shal)! - `hench review pending <run>` finds its report after the project has moved on
  disk.
  
  It preferred the absolute `reportPath` stored on the run record, on the
  reasoning that a stored path protects a moved project. It does the opposite: a
  move is precisely when that path is stale, so the command failed with "Could
  not read the review report" for a report sitting in the project's own
  `.hench/reviews/` under its run id. Reports are keyed by run id in a fixed
  subdirectory, so the canonical location is derivable wherever the project now
  lives; it is tried first, and the recorded path is kept as a fallback for a
  report that is genuinely somewhere else.

- [#675](https://github.com/en-dash-consulting/n-dx/pull/675) [`57b79b5`](https://github.com/en-dash-consulting/n-dx/commit/57b79b5facab35ec2d0529b3f5a598d8321d086d) Thanks [@endash-shal](https://github.com/endash-shal)! - Run records keep each commit's author date, and `hench show <run> --repoint`
  finds where a run's commits went after a rebase.
  
  A run record names commits — `startHead`, everything the run committed, and
  the reviewer's `repairCommit` — and a stack rebase or squash merge rewrites
  all of them at once. On 2026-10-07 every commit cited in the PR 27/8 and
  [#548](https://github.com/en-dash-consulting/n-dx/issues/548)/[#549](https://github.com/en-dash-consulting/n-dx/issues/549) run records stopped being on main, and the record had nothing left
  to find them by.
  
  Each commit a run produces now stores its author date beside its SHA and
  subject, and the baseline gets the same treatment in a new `startHeadCommit`.
  A rebase preserves author email, author date and subject, so those three are
  what identify the twin.
  
  `hench show <run-id> --repoint` reports what moved, what was already on the
  ref, and what could not be matched and why; `--write` applies it. The matching
  rules come from rex's `repointCommits`, now part of its public API — a
  hench-local copy would be a second definition of commit identity across a
  rewrite, free to disagree with rex's about the same pair of SHAs. An
  unmatched SHA is always reported and never dropped from the record.
  
  Records written before this change are still readable, and still re-point: the
  rules read the old SHA's facts from git, so the stored copy is an aid rather
  than a requirement.

- [#662](https://github.com/en-dash-consulting/n-dx/pull/662) [`2f124e3`](https://github.com/en-dash-consulting/n-dx/commit/2f124e378f0e63471d5d44e1cd5f241e25698dfe) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The run block gains reviewMode and reviewVendor; add_item and edit_item accept them. A task can now be pair-reviewed by a chosen vendor whatever the project default is. `ndx work` takes `--review-mode=<off|self|pair>` and `--reviewer=<claude|codex>`, and applies them as flag, then the task's `run`, then `hench.review.*`, then the default. A saved value the run cannot honour (a reviewer equal to the executor, or pair on an executor with no CLI counterpart) is skipped with a warning and never stops a loop. `ndx work --resolve` reports `reviewMode` and `reviewVendor` under `resolved`, each with its source, and `review` now holds only `rounds`.

- [#694](https://github.com/en-dash-consulting/n-dx/pull/694) [`d0398e5`](https://github.com/en-dash-consulting/n-dx/commit/d0398e50aa2749b6384d3e5e9f4b5a602b80d73d) Thanks [@endash-shal](https://github.com/endash-shal)! - Test-only: fixture git repositories take their identity, line-ending and signing config from one gitconfig that the shared vitest setup writes and points `GIT_CONFIG_GLOBAL` at, instead of two to five `git config` spawns per repository. hench's `initGitFixtureRepo` is now a bare `git init`. No production code changed.

- [#694](https://github.com/en-dash-consulting/n-dx/pull/694) [`7be556b`](https://github.com/en-dash-consulting/n-dx/commit/7be556b29f11a83557c1a704240f6e2838a8072e) Thanks [@endash-shal](https://github.com/endash-shal)! - Test-only: the slowest e2e and integration files build their fixture once and copy it per test, or run the CLI once per fixture state and assert many times, instead of spawning the CLI or git per test. Same tests, a third to a half of the wall time. No production code changed.

- [#694](https://github.com/en-dash-consulting/n-dx/pull/694) [`8228a7e`](https://github.com/en-dash-consulting/n-dx/commit/8228a7eb48c34ea6eb394a1b56d2736c7e759553) Thanks [@endash-shal](https://github.com/endash-shal)! - Test-only: each package's vitest config splits its files into a shared-worker project and an isolated one for files that mock modules or globals, through `tests/vitest-isolation.mjs`. Same tests, less per-file worker and module-graph cost. No production code changed.

- [#694](https://github.com/en-dash-consulting/n-dx/pull/694) [`173f13e`](https://github.com/en-dash-consulting/n-dx/commit/173f13e17743c32f839c1619fc221e7d8c584148) Thanks [@endash-shal](https://github.com/endash-shal)! - Test-only: vitest keeps console output for failing tests and drops it for passing ones (`silent: "passed-only"`). A green run of the monorepo no longer prints thousands of lines of task briefs, init summaries and fixture warnings. No production code changed.

- [#675](https://github.com/en-dash-consulting/n-dx/pull/675) [`7a6eeab`](https://github.com/en-dash-consulting/n-dx/commit/7a6eeabfe2a97d511ebbc980f0e1155134e88d48) Thanks [@endash-shal](https://github.com/endash-shal)! - Count each assistant message's tokens once, and price a task's runs in the dashboard.
  
  Claude's `--output-format stream-json` emits one `assistant` line per *content block*, not per message, and every line repeats the finished message in full — `usage` included. A turn that writes a sentence and calls three tools arrives as four lines carrying one turn's tokens four times. Claude Code's session transcripts have the same shape. Both of hench's live ingestion paths summed line by line, so every run's totals were multiplied by the turn's average block count: on a measured session, 234 usage-bearing lines carrying 57 distinct messages, a 4.27x over-count that recorded 23.5M cache-read tokens against the 5.5M actually read.
  
  `UsageMessageFilter` in `@n-dx/llm-client` holds the identity rule — the first sighting of a `message.id` counts, later ones do not. It is applied in `cli-loop`'s token extraction (both the event-pipeline and legacy paths) and in the transcript reader behind `hench record`. Repeats are flagged rather than dropped in the transcript, because cursors and marks address positions by the per-line uuid; removing lines would move every boundary and invalidate every cursor file on disk. Usage carrying no message id is still counted — a vendor that stamps none would otherwise lose its tokens entirely.
  
  The dashboard then had a second problem: it led with a single token total that counted cache reads alongside everything else. Cache reads bill at roughly a tenth of the input rate and outnumber the other three classes by an order of magnitude, so the figure read as tens of millions for work that cost a few dollars. The per-task aggregator now keeps the four billed classes apart instead of collapsing them to one number, and prices each run at the model that run recorded — one task's Haiku and Opus runs are no longer billed at a single blended rate. Cost rolls up through the PRD tree alongside tokens, and the tree's usage column leads with it; the token accounting moves to the cell tooltip, which reports newly-processed tokens and cache reads separately so the price and the token count can be reconciled.
  
  Two errors in the price table itself turned up on the way. `claude-sonnet-5` was priced at $3/$15 — the rates of the Sonnet 4.6 it replaced — overstating every Sonnet 5 figure by 50%; it is the toolkit's standard tier *and* the fallback every unrecognised model is priced at, so the error reached far more surfaces than the runs that named it. And `claude-fable-5-1` was absent, so a Fable 5.1 run silently priced at the Sonnet fallback; its cache-read rate is $0.25/MTok rather than the 0.1x the other Claude rows follow.
  
  Runs already recorded keep the totals they were written with — the run files do not retain message ids, so the over-count cannot be undone after the fact. Runs recorded from here on are correct.

- [#747](https://github.com/en-dash-consulting/n-dx/pull/747) [`af89c92`](https://github.com/en-dash-consulting/n-dx/commit/af89c92e0b643d37b1380bd4eb4c383a32168c67) Thanks [@ryrykeith](https://github.com/ryrykeith)! - v2 completion and selection hold up.
  
  - A v2 change can no longer get stuck after being applied while in progress. `rex change apply` and MCP `apply_change` now refuse a change whose live tasks or nested changes are not all completed, naming them, and write nothing. Completing a change that was already applied (`rex update --status=completed`, `update_task_status`) closes it with `completedAt` and does not apply its amendments again.
  - `ndx work --task=<change>` on a v2 tree no longer runs a change that still has open tasks. It runs and claims the change's next actionable task, skipping tasks another worktree has claimed, and never claims the change itself; `--resolve` reports that task. If every open task is claimed elsewhere, blocked or not actionable, the run is refused and names each task with the reason. A change with no tasks still runs as one unit. rex: `resolveWorkById` resolves such a change to its next runnable task (new `excludeIds` option), and `openChangeTasks` lists a change's open tasks.
  - A kept v2 completion's run error no longer puts files that were already dirty before the run into its `git add` / `git commit` commands. It lists them apart, as dirty before the run and not part of the task.
  - hench's `task-lookup.ts` imports rex through `src/prd/rex-gateway.ts`, and the domain-isolation policy now also fails on a dynamic `import("@n-dx/rex")` in hench outside the gateway.

- [#747](https://github.com/en-dash-consulting/n-dx/pull/747) [`20c1d2b`](https://github.com/en-dash-consulting/n-dx/commit/20c1d2be598d61a4cb1b055d8abd28b8127618a8) Thanks [@ryrykeith](https://github.com/ryrykeith)! - v2 MCP tools take display ids and report v2 health.
  
  - On a v2 tree, the MCP tools `update_task_status`, `edit_item`, `move_item` (the item and the new parent), `merge_items`, `claim_task` and `release_task`, and the `rex update` command, accept a change's display id (`CH-1`) or alias as `get_item` does, instead of refusing it as "not found". The tools' inputs are wider; no output changes.
  - On a v2 tree, the MCP `health` tool adds a `v2` field to its response: the tree rules, reader warnings and landing check that `rex health` shows. Every existing field is unchanged, and v1 responses are identical. A v2 project with no `.rex/config.json` gets its score and the v2 report on default thresholds.
  - `rex health` and MCP `health` on a v2 tree no longer fail when `package.json` is not valid JSON; the title release-token rule skips and the rest of the report is returned.
  - hench: `ndx work --resolve` reports a subtask or a container change with the run's own message ("is a subtask … Run the task instead", "holds other changes") rather than `task-not-found`.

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
- Updated dependencies [[`02aa8af`](https://github.com/en-dash-consulting/n-dx/commit/02aa8afe08842e6d56b65f52d3364007485b72c2), [`550c099`](https://github.com/en-dash-consulting/n-dx/commit/550c099f0e81cb18b20d3fecd619d549bf4d2f61), [`3049ac5`](https://github.com/en-dash-consulting/n-dx/commit/3049ac5ae0199c06b262d0bec554d0c6931db497), [`26d68a9`](https://github.com/en-dash-consulting/n-dx/commit/26d68a9c6bdbe1de498b43a777d517e75e1caecf), [`0fa0251`](https://github.com/en-dash-consulting/n-dx/commit/0fa0251bb16de71d69aabbe9243a86bf2325dadb), [`f0ca395`](https://github.com/en-dash-consulting/n-dx/commit/f0ca3954254f56bd20611e14459f607dc6181ff9), [`02eed9a`](https://github.com/en-dash-consulting/n-dx/commit/02eed9a6fa283936ae81862c213be3d4ee323b0a), [`1923d4d`](https://github.com/en-dash-consulting/n-dx/commit/1923d4d06a947f1d6b296acbf7418e694c304cad), [`1abeb88`](https://github.com/en-dash-consulting/n-dx/commit/1abeb885cd14a6a61222aa5073e2700fa78ae260), [`cb236e9`](https://github.com/en-dash-consulting/n-dx/commit/cb236e93e169b0f10301f47ffa26e0bf681c9259), [`8507518`](https://github.com/en-dash-consulting/n-dx/commit/8507518864af56e93cf8a6c2aad6c3bb9a9236a1), [`d7c49c3`](https://github.com/en-dash-consulting/n-dx/commit/d7c49c3927f08f5743f43274034dee29f6843ecb), [`0a08ba6`](https://github.com/en-dash-consulting/n-dx/commit/0a08ba6ac46544418a8666bcd971de1c9450374f), [`2cd2e40`](https://github.com/en-dash-consulting/n-dx/commit/2cd2e40b5927eb23a9633aaddc37bbce559c3101), [`a4af06e`](https://github.com/en-dash-consulting/n-dx/commit/a4af06ec00bfd0fd8ed37bed21cf04885a99dc62), [`090e111`](https://github.com/en-dash-consulting/n-dx/commit/090e111efc45edac8a0bcdf420fd55b2baabc117), [`5ef4660`](https://github.com/en-dash-consulting/n-dx/commit/5ef4660a3d53c49946aa396c54c2dee20af7d920), [`17257ac`](https://github.com/en-dash-consulting/n-dx/commit/17257acdcd976fae362ee09488bc2ddebebe2992), [`4aae21c`](https://github.com/en-dash-consulting/n-dx/commit/4aae21c613d532b56a3b62fce0f362075110e4fa), [`ffe0774`](https://github.com/en-dash-consulting/n-dx/commit/ffe0774afe9ca7e2344624d9516a4cdb70536899), [`06082f8`](https://github.com/en-dash-consulting/n-dx/commit/06082f8eb52ff8efcd03fa00f95aa098028a5a62), [`0562de4`](https://github.com/en-dash-consulting/n-dx/commit/0562de42cb52dda567b9b1358d987e380519b51a), [`ec4cd53`](https://github.com/en-dash-consulting/n-dx/commit/ec4cd5313e430f27b93b38ca5ad643577d3852bc), [`3e6c353`](https://github.com/en-dash-consulting/n-dx/commit/3e6c353d31a11130b1bef37419b45c6458080e76), [`ee868a7`](https://github.com/en-dash-consulting/n-dx/commit/ee868a76f8d4b3f84183267b56d2c32fe959c66e), [`dc0ba79`](https://github.com/en-dash-consulting/n-dx/commit/dc0ba79f4e48dae6b7d803d201bdcb69602f2023), [`7964dc2`](https://github.com/en-dash-consulting/n-dx/commit/7964dc2f3c762f6f4aa77fc548f94bef3653ed3d), [`00ba308`](https://github.com/en-dash-consulting/n-dx/commit/00ba308ecb4ae783cdf4837686f3f8338ede1c0e), [`3b4978e`](https://github.com/en-dash-consulting/n-dx/commit/3b4978ec0d50d08b56b93996a565f7cc148efd43), [`df54b01`](https://github.com/en-dash-consulting/n-dx/commit/df54b0162a38250827499fd1f545dd4689dc2505), [`5032a7c`](https://github.com/en-dash-consulting/n-dx/commit/5032a7c9ff4346c62fc8898a32d7183d8cdc3f6d), [`5292bdb`](https://github.com/en-dash-consulting/n-dx/commit/5292bdb577c696e8ed05a9a2de2cf42b9d3b13fb), [`65731af`](https://github.com/en-dash-consulting/n-dx/commit/65731afcf429ea011d2bb1ee4e5f537a6739b0e4), [`8c6112e`](https://github.com/en-dash-consulting/n-dx/commit/8c6112e3182b7d624b8fc2ee6dbb84b411e203f7), [`e5b9066`](https://github.com/en-dash-consulting/n-dx/commit/e5b90660d44136bc568935a636703065933c7b04), [`91d20ad`](https://github.com/en-dash-consulting/n-dx/commit/91d20ad509f252d9d17f8128f1f2e5b8f3543609), [`1ffe0ca`](https://github.com/en-dash-consulting/n-dx/commit/1ffe0cae40b67858122ab14d26cdcb8b934afb22), [`fa4d7e9`](https://github.com/en-dash-consulting/n-dx/commit/fa4d7e903e9a59a3549f98678483b49dceeb6c45), [`00e7462`](https://github.com/en-dash-consulting/n-dx/commit/00e74627b65fe3bcc453d4330ef5d9969b82d177), [`70f49fa`](https://github.com/en-dash-consulting/n-dx/commit/70f49fa920586f70243c1089d33c5394e33f9f6e), [`085b63d`](https://github.com/en-dash-consulting/n-dx/commit/085b63d208f9622328efd5ac6f2af18ca07c2846), [`32e9aea`](https://github.com/en-dash-consulting/n-dx/commit/32e9aea4d296c7c799e880adfccfeaf055a97d2d), [`039ee0c`](https://github.com/en-dash-consulting/n-dx/commit/039ee0c79a06fb4786790f233b79a1a53628ef4b), [`9b5f740`](https://github.com/en-dash-consulting/n-dx/commit/9b5f7404da93f402fb75bae6b0da0556909e63a5), [`f0a4b80`](https://github.com/en-dash-consulting/n-dx/commit/f0a4b802eb0e435afea4466de0e5af56cf7b73c3), [`6e87f37`](https://github.com/en-dash-consulting/n-dx/commit/6e87f37a3943094dcf596e268b28c553be04cf1a), [`4ffc297`](https://github.com/en-dash-consulting/n-dx/commit/4ffc29701453ef5e59ffa7d81d42c8be744b37f6), [`b05a659`](https://github.com/en-dash-consulting/n-dx/commit/b05a6599554b5d7893b6735f16c01636c573f04d), [`5dbf308`](https://github.com/en-dash-consulting/n-dx/commit/5dbf3086350e1530202ba7ea565400a5f5384290), [`4670da7`](https://github.com/en-dash-consulting/n-dx/commit/4670da73c3a43fb2616b0ed5f5d477373fff81e6), [`61954d9`](https://github.com/en-dash-consulting/n-dx/commit/61954d9dcdbf09d5d9f1899e4059ef22e0f657f1), [`0316a48`](https://github.com/en-dash-consulting/n-dx/commit/0316a48dc8cead39507ed79811a0a0fcba6a2775), [`23cb6f3`](https://github.com/en-dash-consulting/n-dx/commit/23cb6f36f4c3dcd33713c4201e58a8d5daa15291), [`4448fe4`](https://github.com/en-dash-consulting/n-dx/commit/4448fe4bfd8822e722e4548f66e947a3fb91d306), [`0c0c861`](https://github.com/en-dash-consulting/n-dx/commit/0c0c861564998e76cc0b51a602cd95956a6fb4db), [`e0ba4ae`](https://github.com/en-dash-consulting/n-dx/commit/e0ba4aeac84bb4ac6f6ec33334f469ba50c85c5b), [`27babd6`](https://github.com/en-dash-consulting/n-dx/commit/27babd637fe4677309053a15db9efc7b16743bce), [`57b79b5`](https://github.com/en-dash-consulting/n-dx/commit/57b79b5facab35ec2d0529b3f5a598d8321d086d), [`c8c81b2`](https://github.com/en-dash-consulting/n-dx/commit/c8c81b2d3741448f67bafb995134c2706dbd6aab), [`a23735c`](https://github.com/en-dash-consulting/n-dx/commit/a23735ccadf4deade1eb3280be4da2c9aa8f58e3), [`e605e9f`](https://github.com/en-dash-consulting/n-dx/commit/e605e9f3bf02b0d724ea72b7818d2f4533b195bb), [`2f124e3`](https://github.com/en-dash-consulting/n-dx/commit/2f124e378f0e63471d5d44e1cd5f241e25698dfe), [`d0398e5`](https://github.com/en-dash-consulting/n-dx/commit/d0398e50aa2749b6384d3e5e9f4b5a602b80d73d), [`7be556b`](https://github.com/en-dash-consulting/n-dx/commit/7be556b29f11a83557c1a704240f6e2838a8072e), [`8228a7e`](https://github.com/en-dash-consulting/n-dx/commit/8228a7eb48c34ea6eb394a1b56d2736c7e759553), [`173f13e`](https://github.com/en-dash-consulting/n-dx/commit/173f13e17743c32f839c1619fc221e7d8c584148), [`bf98c36`](https://github.com/en-dash-consulting/n-dx/commit/bf98c36b8d80364c2a745ff3d2594349be9fa7ae), [`7a6eeab`](https://github.com/en-dash-consulting/n-dx/commit/7a6eeabfe2a97d511ebbc980f0e1155134e88d48), [`c4a1a61`](https://github.com/en-dash-consulting/n-dx/commit/c4a1a614884022d74c477dc3d792550f7e7735cc), [`844b636`](https://github.com/en-dash-consulting/n-dx/commit/844b63698f9ccda4f81b83362257b16dfcb065c2), [`e41d31f`](https://github.com/en-dash-consulting/n-dx/commit/e41d31fff91f9599ffc1e85d38cf1fad8da9e162), [`af89c92`](https://github.com/en-dash-consulting/n-dx/commit/af89c92e0b643d37b1380bd4eb4c383a32168c67), [`20c1d2b`](https://github.com/en-dash-consulting/n-dx/commit/20c1d2be598d61a4cb1b055d8abd28b8127618a8), [`c357d36`](https://github.com/en-dash-consulting/n-dx/commit/c357d364ff0609368c12f8a797e468960fed53f6), [`0766fc9`](https://github.com/en-dash-consulting/n-dx/commit/0766fc96d9e266814c57c5bb29d3ae1b41ad99e7), [`6f9db39`](https://github.com/en-dash-consulting/n-dx/commit/6f9db391476e7a2afff41389cb7f6d6dd85f6fa1)]:
  - @n-dx/rex@0.9.1
  - @n-dx/llm-client@0.9.1

## 0.9.0

### Patch Changes

- [#563](https://github.com/en-dash-consulting/n-dx/pull/563) [`ba473ac`](https://github.com/en-dash-consulting/n-dx/commit/ba473ac0bc0f73daf70827c9f05c93af1342eb1e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The CLI agent brief no longer claims a test gate follows when `--skip-test-gate` (or `hench.skipFullTestGate`) removes it. Under that flag the brief used to tell the agent not to run the repository suite *because* the gate would, and that finishing was not skipping validation *because* the gate still ran — both false, so the run committed and completed the task with nothing having run the suite. The brief now drops both claims when no gate follows and says so instead: the agent's own checks are the only ones the change gets before it is committed. The reviewer brief already carried this guard.

- [#588](https://github.com/en-dash-consulting/n-dx/pull/588) [`1dfc0c7`](https://github.com/en-dash-consulting/n-dx/commit/1dfc0c7e7947ffa6054cb6ef9efc214805253a16) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Each package's full build now ends by writing `dist/.build-stamp.json`, a hash of the source it compiled. The repository's affected test gate uses it to tell a current build from a stale one by content rather than by file times, so a partial build no longer hides stale compiled code and an identical-content rewrite no longer demands a rebuild.
   The stamp is excluded from the published tarballs.

- [#517](https://github.com/en-dash-consulting/n-dx/pull/517) [`fa447e5`](https://github.com/en-dash-consulting/n-dx/commit/fa447e5fb97e4ed0311d1f9c2826600fed183bf9) Thanks [@endash-shal](https://github.com/endash-shal)! - A completed task's commit now contains every file the run changed.
  
  Reported from the dashboard's run-task button: files the agent had changed
  were missing from the commit, and the task was recorded `completed` anyway.
  Two independent causes, both of which committed before the task was verified
  complete.
  
  **The commit only ever held what the agent staged.** The prompt asks the
  agent to `git add -- <path...>` naming each path and never to stage the whole
  tree, so any file it forgot was simply absent from the commit. A new
  `stageRunWork` stages the run's own work itself, and does it *before* the
  uncommitted-work gate inspects the tree — order being the point. The gate's
  job is to refuse a completion claim while finished work sits uncommitted, not
  to punish an incomplete `git add`; staging first means it sees the run's work
  as staged and the commit carries all of it, while anything that is **not**
  the run's work stays dirty and is still refused.
  
  Four exclusions keep that from meaning `git add -A`: anything already dirty
  when the run started (the operator's work in progress, captured by the new
  `captureBaselineDirty`), hench's own runtime artifacts including the
  `.hench-commit-msg.txt` sentinel, and the PRD paths, which
  `performCommitPromptIfNeeded` stages itself *after* writing the completion so
  the status transition and the code land together. With no baseline captured
  nothing is staged at all — an unknown baseline cannot tell the run's work from
  the operator's, and guessing is how someone's work-in-progress ends up inside
  a task commit.
  
  **The mid-run auto-commit timer is off by default** (`hench.commitMsgTimeoutMs`
  now defaults to `0`, was 300000). Armed, it fired five minutes after the agent
  wrote its commit message — during the rest of the session and the whole review
  pass — and committed whatever happened to be staged at that instant: before
  the test gate, before the uncommitted-work gate, before the completion was
  written, and without staging the PRD paths or the review repairs. It then set
  `didAutoCommit()`, which short-circuits the real commit path, so the
  completion write never reached a commit either and the next run's pre-run gate
  inherited it. The case it covered — a run that dies after the agent staged its
  work — is handled without committing anything unverified: the uncommitted-work
  gate refuses to record the task done, and the next run's pre-run commit gate
  offers the leftovers as a checkpoint. A positive value restores the timer.
  
  That key was also described in three places as "how long the commit-message
  generation call may run", which it never was. `ndx config`, `hench config` and
  the dashboard's config form now say what it does.
  
  No change was needed for per-iteration gating: `runIterations`, `runLoop` and
  `runEpicByEpic` already call `shouldStopForUncommittedWork` between tasks, and
  `between-task-uncommitted-guard.test.ts` already pins all three.

- [#503](https://github.com/en-dash-consulting/n-dx/pull/503) [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Copied `ndx work` commands are runnable: the Prepare task modal quotes the notes-file placeholder, and `ndx work --resolve` quotes paths with double quotes on Windows.

- [#518](https://github.com/en-dash-consulting/n-dx/pull/518) [`b73b061`](https://github.com/en-dash-consulting/n-dx/commit/b73b06162cb210705583e6846f2349de8901c85d) Thanks [@endash-shal](https://github.com/endash-shal)! - Make the mechanical paths deterministic, and stop re-reading the PRD tree.
  
  Two LLM/agent round trips that were doing work code can do exactly, and four
  places where the PRD folder tree was read or written more times than once.
  Measured on this repository's own PRD: 431 item directories, 1,853 files,
  8.3 MB.
  
  **Deterministic pre-run commit subject** (`hench.git.commitMessage`). The
  pre-run commit gate asked a light-tier model for a one-line subject
  summarising the operator's *pre-existing* uncommitted changes, and
  `commit-subject.ts` existed to strip the preambles and fences that came back
  before the text reached `git commit -m`. The subject is now computed from the
  dirty file list — `chore(rex,web): pre-run checkpoint, 12 files, 340 lines` —
  with the conventional-commit type inferred only where the file list proves it
  (`docs`, `test`, else `chore`; never `feat` or `fix`, which are claims about
  intent). This also replaces the fixed `"chore: commit local changes before
  hench run"` that every failed model call fell back to. Set
  `hench.git.commitMessage: "llm"` to restore the model.
  
  **No duplicate `in_progress` write** (`hench.promptAgentToMarkInProgress`).
  The API-path prompt told the agent to mark its task `in_progress` via
  `rex_update_status`, but hench already made that transition before the agent
  starts (`transitionToInProgress`, both loops). The step cost a tool round
  trip and a second write of a value already on disk, which also left
  `.rex/prd_tree/` dirty ahead of the uncommitted-work gate. The *completion*
  step is unchanged and not comparable: that call is a request rex parks on the
  task claim rather than a PRD write, and it carries the `resolutionType` and
  `resolutionDetail` hench applies once the test gate passes.
  
  **Faster folder-tree parse** (no flag; output is byte-identical). The parser
  issued a `readdir` for each of the four scans a directory gets and a `stat`
  per entry to find subdirectories, all strictly sequentially. It now reads each
  directory once with `withFileTypes` and parses sibling subtrees concurrently
  under a bounded gate. Warnings and digest insertion order are merged in
  sibling order, so a depth-first walk's exact output is preserved — pinned by
  `parse-order-equivalence.test.ts` and verified byte-for-byte against the
  previous implementation on the full tree. **803 ms → 206 ms.**
  
  **No duplicate full-tree write.** Eighteen call sites ran
  `syncFolderTree(rexDir, store)` immediately after a store mutation.
  `FileStore` has written the tree inside the mutation's own locked span since
  the tree became the backend, so each of those re-read the whole PRD and
  re-serialized it for no byte of change — and did so *less* safely, since
  `syncFolderTree` passes no `loadedAt`/`loadedFiles` and so runs with the
  stale-save guard disarmed. Removed; the function stays for deliberate
  full-tree rebuilds. **~1.2 s saved per mutation.**
  
  **Single-parse reads** (`performance.fastReads`, default off).
  `loadItemsPreferFolderTree` parsed the tree, separately loaded the document —
  which parses the same tree — and merged the two, on top of the load its
  callers had already done. The merge predates the folder tree being the
  backend; both sides are now the same parse. `rex next` **2.41 s → 749 ms**
  with the flag on, output byte-identical.
  
  **Single-item writes** (`performance.fastWrites`, default off). A one-field
  update handed the whole document to the serializer, which walked every
  directory to find that all but one file was unchanged. The targeted path
  writes the item's own `index.md` and its parent's (whose children table
  prints the child's title and status) and nothing else, declining to the full
  write whenever the change could move a file or the item's on-disk path is not
  where the serializer would put it. `updateItem` **782 ms → 315 ms.**
  
  Both `performance` flags read from `.rex/config.json`, overridable per
  command with `REX_FAST_READS` / `REX_FAST_WRITES`. They default off: the
  previous path stays the one that ships until the new one is chosen
  deliberately.

- [#503](https://github.com/en-dash-consulting/n-dx/pull/503) [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work --dry-run --fresh` no longer deletes the cached orientation session. A dry run now prints "Would discard the cached orientation session" and leaves the cache alone, so the dashboard's brief preview with Session: Fresh ticked costs the next real run nothing. A real run with `--fresh` still clears it.

- [#514](https://github.com/en-dash-consulting/n-dx/pull/514) [`cda2342`](https://github.com/en-dash-consulting/n-dx/commit/cda2342432db1fd6751c776339cdf68dc1fe2d70) Thanks [@endash-shal](https://github.com/endash-shal)! - Fix `--epic-by-epic` walking every epic and running no tasks.
  
  The run printed each epic's header and `Starting: N actionable task(s)`, found
  nothing to select, recorded the epic `no_actionable_tasks`, and moved on. Every
  epic in turn, then a summary — so the whole invocation looked like it had only
  validated the PRD.
  
  Two different readings of "actionable" were in play. `getEpicScopeInfo` counted
  each task's own status, while the selector prunes an entire subtree the moment
  an ancestor is blocked, cancelled, deleted, or waiting on an unfinished
  `blockedBy`. An epic in any of those states is full of `pending` tasks that can
  never be selected — the announcement came from the status count, the work came
  from the selector, and they disagreed. A PRD whose epics carry dependencies on
  each other (the natural shape for working epic by epic) hit this on every epic
  after the first.
  
  The actionable count now comes from the selector itself — the same
  intersection the autonomous path computes — so the number announced before an
  epic starts is the number the loop will find. `--epic` has the same guard and
  is fixed with it.
  
  Two visible consequences:
  
  - An epic that cannot be worked now says why: `Epic "Payments" is waiting on
    epic-0, so none of its 3 remaining task(s) can be selected`, or names the
    epic's own status and the `rex update` that clears it. Previously it said
    there were no actionable tasks in an epic whose every task reads `pending`
    in `rex status`, with nothing naming the thing in the way.
  - A pending parent with outstanding children no longer counts as actionable
    alongside those children. The selector only offers a parent once its
    children have succeeded, so counting both reported two tasks where the loop
    could pick up one.
  
  The progress counters (`totalTasks`, `completedTasks`, `isComplete`) are
  unchanged — they describe the epic's contents, and only "actionable" was ever
  the disputed number.

- [#518](https://github.com/en-dash-consulting/n-dx/pull/518) [`f11785e`](https://github.com/en-dash-consulting/n-dx/commit/f11785ec333e3eb456a2f0b9e512e35dd280e955) Thanks [@endash-shal](https://github.com/endash-shal)! - Offer `promptAgentToMarkInProgress` and `git.commitMessage` from `hench config`
  too.
  
  Both keys reached hench's schema, the dashboard's config view and `ndx config`'s
  help text, but never hench's own `CONFIG_FIELDS` — so the one surface an
  operator reaches from the terminal could neither show nor set them, and the
  cross-package contract test caught the three lists disagreeing.
  
  `promptAgentToMarkInProgress` now carries its default in the schema rather than
  only at the prompt-building use site, so a parsed config states the value the
  dashboard marks against. The `git.*` rows record no default: the group is absent
  from `DEFAULT_HENCH_CONFIG()`, so hench applies those at the use site and no
  value inside it survives a parse of the defaults.

- [#619](https://github.com/en-dash-consulting/n-dx/pull/619) [`7b1a885`](https://github.com/en-dash-consulting/n-dx/commit/7b1a885498582fa0cfaa58513105201568aec802) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Hench writes its commit trailers as one final trailer block. The work commit used to append N-DX, N-DX-Item and Co-Authored-By one at a time with blank lines between them, so git — and rex's realized-by edge, which reads `%(trailers:key=N-DX-Item)` — could not see the item. They now join the agent's own trailer block when the message ends in one. The PRD-record commit also carries an `N-DX:` line, and the agent's commit instructions say to write trailers as one block.

- [#503](https://github.com/en-dash-consulting/n-dx/pull/503) [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - hench's memory throttle and pre-spawn check now read available memory through the shared llm-client reading, so they agree with the dashboard and hub. On macOS the throttle no longer reads `os.freemem()`, which counted only free pages and rejected runs on a healthy Mac. An unknown reading never delays, rejects or blocks a spawn; run memory stats record it as -1 and the end-of-run line says "available memory unknown".

- [#605](https://github.com/en-dash-consulting/n-dx/pull/605) [`e1393f0`](https://github.com/en-dash-consulting/n-dx/commit/e1393f02ee074010e9678873ba2ff1f39181a0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - The `N-DX-Item` commit trailer now carries the PRD item id rather than a dashboard permalink. The permalink was built from `web.publicUrl`, defaulting to `http://localhost:3117`, so every autonomous commit wrote the author's host into permanent history and resolved to nothing on any other machine; `web.publicUrl` no longer affects the trailer. Readers accept both forms — `itemIdFromTrailer` unwraps a permalink of any host to the same id — so commits written before this change keep attributing.

- [#605](https://github.com/en-dash-consulting/n-dx/pull/605) [`dfb4a41`](https://github.com/en-dash-consulting/n-dx/commit/dfb4a41625498d4756cc99632d26541939b2e17a) Thanks [@endash-shal](https://github.com/endash-shal)! - Carry `N-DX-Item` on every commit that is for one PRD item
  
  The trailer is how rex's realized-by edge finds the commits that realize an
  item — `computeChangeCommits` reads it and no other part of the message. Only
  hench's work commit emitted it, so a task whose code the operator committed by
  hand, or one driven through `/ndx-work` rather than `ndx work`, left nothing in
  history for the edge to find.
  
  Three paths now emit it: hench's `chore(prd):` record commit names the completed
  task, the `/ndx-work` skill gained a commit step whose trailer block names the
  task it implemented, and `/ndx-capture` names the item it created. The rule is
  stated once in `packages/core/commit-trailers.js`, whose `buildTrailerBlock` and
  `buildCommitMessage` take an optional item id: **emit `N-DX-Item` when the commit
  is for exactly one item.** A commit spanning several emits none, because naming
  one of the N would attribute the whole commit to it — that leaves hench's
  `--reset-deferred` commit, the pre-run gate commit, and the `ndx-plan` /
  `ndx-reshape` / `ndx-adversarial-review` skills unchanged.
  
  The repository also gains `.github/pull_request_template.md`, ending in a trailer
  block: GitHub copies a PR description into the squash-merge commit, so that is
  where the trailer has to be for it to reach `main`.

- [#529](https://github.com/en-dash-consulting/n-dx/pull/529) [`2028e7a`](https://github.com/en-dash-consulting/n-dx/commit/2028e7a2e298d88c9b9d66020cc380bbdce19b4c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Clear the last literal `.rex/`, `.hench/` and `.sourcevision/` paths, and make
  the policy that forbids them a wall rather than a ratchet.
  
  Where n-dx keeps its state is `resolveLayout`'s decision — `.ndx/rex` or
  `.rex`, depending on the project's layout. A literal takes that decision a
  second time in a file that has no idea which layout it is running under, and it
  fails *silently*: the wrong path is simply a path nothing wrote to, which is
  indistinguishable from a project that has nothing to show.
  
  Two of the sites cleared here were live defects of exactly that shape, both on
  a migrated project: `rex analyze` stamped every proposal it derived from an
  analysis with `.sourcevision/zones.json`, naming a file the project does not
  have, and hench's reviewer was told to list `.rex/prd_tree/` before capturing a
  finding — a listing that came back empty, so every finding looked new and
  duplicates got filed. A third, sourcevision's `prd-epic-resolver`, built its
  paths from a fixed `.rex` too, but in a helper nothing calls; it now asks the
  resolver so the literal is gone, and no command's behaviour changes.
  
  The rest were display copy and one bucket key. Viewer text that names a
  directory now names the command or the tool instead (`Make sure hench is
  initialized for this project`), because the browser has no resolver to ask;
  `sv pr-markdown --help` names its output file without fixing the folder; and
  `rex status`'s canonical PRD bucket key now comes from the same constant as the
  attributions it has to match, rather than from a second copy that agreed by eye.
  
  Two files are allowed to keep a literal, both with the argument in their own
  docstring: the viewer's `state-paths.ts`, a browser-safe twin of
  `layoutStateNames()` pinned to the resolver by the contract test, because
  `layout.ts` reaches for `node:fs` at module scope and cannot be bundled; and
  rex's `LEGACY_SOURCE_FILE_PREFIX`, which is a value already written into PRD
  data rather than a path any process constructs.
  
  `tests/e2e/layout-literal-policy.test.js` now fails on *any* `.rex/`, `.hench/`
  or `.sourcevision/` literal outside that allow-list, naming the file and line.
  The `.n-dx*` config files stay on the inventory ratchet — 29 sites across
  llm-client, hench and web are still waiting on that sweep — and the detector's
  self-test now floors the files it visits rather than the literals it finds, so
  it keeps its teeth once the debt reaches zero.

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

- [#512](https://github.com/en-dash-consulting/n-dx/pull/512) [`b770844`](https://github.com/en-dash-consulting/n-dx/commit/b770844d0100ca48eedc07d7aacfcf149c2583ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop refusing every task completion in a project on the `.ndx/` layout.
  
  Hench's uncommitted-work gate refuses to mark a task completed while the work
  that completes it is still in the working tree. The PRD writes hench makes
  itself are supposed to be discounted — the agent's `rex_update_status` call and
  hench's own completion write land in the PRD tree by design, so counting them
  would refuse everything.
  
  That discount list, and the staging list the completion commit derives from the
  same definition, were spelled `.rex/...` and nothing else. On a project migrated
  to the `.ndx/` container the PRD lives at `.ndx/rex/prd_tree/`, so:
  
  - `prdPathsToStage` existence-checked a directory nothing writes to, found none,
    and the completion commit landed empty;
  - the gate then refused the task over the very PRD writes it had just declined
    to stage, naming `.ndx/rex/prd_tree/<task>/index.md` back to the operator as
    the agent's leaked work.
  
  Every task completion failed, in every project on the new layout, with a
  refusal that pointed at hench's own files. Both lists now come from the layout
  resolver: the staged set resolves the project's actual layout (a writer has to
  pick one spelling), while the discount covers both, like
  `HENCH_RUNTIME_GITIGNORE_ENTRIES` already did for `.hench/` — it is a classifier
  answering "is this hench's own bookkeeping?" about a path git handed it.
  
  Two adjacent paths had the same literal and are fixed with it:
  `scopePrdPathsToReport` dropped every path in the store's save report, and the
  changed-files/repaired-files filters treated nothing under `.ndx/` as
  bookkeeping — so on a migrated project every run looked like it had changed
  files and the full-suite gate fired for runs that produced no code.
  
  Separately, the dashboard's derived `<rexDir>/.cache/prd.json` is now gitignored
  by `rex init` and discounted by the gate. The `ndx start` watcher regenerates it
  on every PRD write, so a run made while the dashboard was up had a regenerable
  cache file counted as the task's own leaked work — on either layout. Its name is
  now a single constant in rex's paths module (`PRD_CACHE_DIRNAME`) that the
  gitignore rule, the gate and the web server all read, rather than a literal in
  each.

- [#571](https://github.com/en-dash-consulting/n-dx/pull/571) [`fccbbf3`](https://github.com/en-dash-consulting/n-dx/commit/fccbbf3366e7b4e04be7db7d744c2d026e7f783d) Thanks [@endash-shal](https://github.com/endash-shal)! - `--no-review` and `--no-skip-test-gate` turn a saved setting off for one run.
  
  Once a task can save `review: true` or `skipTestGate: true`, a one-off run needs a way to overrule it. Both new flags resolve as `cli-flag`, so they outrank the task's saved block and `hench.*` alike, and — being flags — they apply to every task in a `--loop` or `--iterations` run. `--no-review` carries the saved `reviewModel` and `reviewOptional` with it: there is no reviewer left for them to configure.
  
  A flag and its negation together is an error rather than a guess (`--review` with `--no-review`, `--skip-test-gate` with `--no-skip-test-gate`), as are `--review-model` or `--review-optional` alongside `--no-review`.
  
  **Behaviour change for dashboard clients.** The run-option tables now carry a `negatedFlag` for the two booleans a task can save, so `runOptionArgs` turns an explicit `review: false` / `skipTestGate: false` into `--no-review` / `--no-skip-test-gate` instead of emitting nothing. That is what lets the dashboard say "off for this run even though the task saved it on". An **absent** key still emits nothing, which is how a request leaves the decision to the task and the config, and booleans nothing can save (`fresh`, `allowDirty`, `reviewOptional`) are unchanged — their `false` still says nothing.

- [#530](https://github.com/en-dash-consulting/n-dx/pull/530) [`7e7ef56`](https://github.com/en-dash-consulting/n-dx/commit/7e7ef56662296000ad88f0a2d0bcf718e5a984ba) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Every package's guidance now lives in its `AGENTS.md`, with the `CLAUDE.md`
  beside it reduced to the `@AGENTS.md` import. Zone policies and seam registries
  for `core`, `rex`, `hench` and `web` were readable only by Claude Code before
  this; Codex and any other assistant that reads nested `AGENTS.md` files now get
  them too. `tests/e2e/instruction-alignment.test.js` fails a package CLAUDE.md
  with no AGENTS.md beside it, or one carrying content of its own.

- [#515](https://github.com/en-dash-consulting/n-dx/pull/515) [`b2283bf`](https://github.com/en-dash-consulting/n-dx/commit/b2283bfe53cf8feca406edc167bb6e0baba89a53) Thanks [@endash-shal](https://github.com/endash-shal)! - Commit the PRD completion record on every path, not just `autoCommit`.
  
  A finished task left `prd_tree/` dirty, and the next autonomous run's pre-run
  gate then refused to start — over a write hench had made itself. The task was
  done and the queue was stuck behind it.
  
  `updateCompletedTaskStatus` writes the task to `completed` just before the
  commit step, so the tree is always dirty at that moment. Two things can land
  it: the commit prompt sweeps the PRD paths into the run's own commit, or
  `commitCompletionMetadata` makes a small second commit. The second was gated
  on `autoCommit`, and the first bows out before it reaches `git commit`
  whenever the executor already committed for itself — no `.hench-commit-msg.txt`,
  an empty one, an empty index, or the commit-message watcher having fired
  first.
  
  All four are ordinary endings for a task where the agent commits as it goes,
  which is most UI work. On any of them nothing owned the completion write.
  
  The record commit now runs whenever the run completed, regardless of path. It
  is a no-op when the prompt already carried the PRD paths, so there is no
  duplicate commit — with one deliberate exception: the commit-attribution write
  (which records the commit's sha back onto the PRD item) happens *after* that
  commit, and this is what finally lands it. That write was dirtying the tree
  after every prompt-path run too.
  
  A human who declines at the commit prompt is the one case left alone: their
  tree is theirs from that point, and landing PRD state they just refused to
  commit would take the decision back off them.
  
  One visible consequence: `HEAD` after a completed run is now the
  `chore(prd): …` record commit rather than the work commit, on the paths that
  previously made no second commit. This already was the shape on the
  `autoCommit` path.

- [#509](https://github.com/en-dash-consulting/n-dx/pull/509) [`f44e8cc`](https://github.com/en-dash-consulting/n-dx/commit/f44e8ccf028dc6488a7c84a5b128b0fe8bcb04ea) Thanks [@endash-shal](https://github.com/endash-shal)! - Offer stash and discard at the dirty-tree gate, and prompt attended autonomous runs instead of refusing them.
  
  A run that could not start because the working tree was dirty gave the operator three answers — commit, stop, proceed — so anyone who wanted the changes set aside or gone had to leave hench, deal with git, and start over. The gate now also offers `s[t]ash` (`git stash push -u` under the same generated message the commit option proposes) and `[d]iscard` (revert tracked edits, remove untracked files). `s` still means stop; stash is `t` and discard is `d`, so existing muscle memory cannot start a run that was meant to be aborted.
  
  Discard asks a second time before removing anything, defaulting to No, and is never reachable by a bare Enter or a Ctrl-C. It is implemented as a stash that is immediately dropped, so the removed work — untracked files included — survives as a dangling commit whose sha is printed: `git stash store <sha>` then `git stash pop` brings it all back until git gc reaps it. Ignored files are never touched by either answer.
  
  Autonomous runs (`--auto`/`--loop`/`--epic-by-epic`) used to abort outright on a dirty tree. On a TTY they now get the same prompt — it runs once, before the work loop starts, so it cannot stall an iteration — with the escalated default (commit) and an explicit `proceed` standing in for `--allow-dirty`. Without a TTY, with `--yes`, or with `--allow-dirty` already passed, the previous behaviour is unchanged.

- [#503](https://github.com/en-dash-consulting/n-dx/pull/503) [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A deferred task can be started from the Prepare task modal again. The prep resolve and brief preview now pass `--reset-deferred` for a deferred task, as execute already did, so the modal no longer reports it as not actionable or disables Execute. `ndx work --task=<id> --dry-run --reset-deferred` now builds the brief as if the reset had happened, treating the tasks it would reset as pending, and still writes nothing.

- [#503](https://github.com/en-dash-consulting/n-dx/pull/503) [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work --resolve` no longer double-quotes Windows 8.3 short paths (such as `C:\Users\RUNNER~1\...`) in its equivalent command. `~` is plain on win32 and stays quoted on POSIX, where a leading `~` is tilde expansion.

- [#503](https://github.com/en-dash-consulting/n-dx/pull/503) [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work --resolve` reports an unreadable PRD as a `prd-unreadable` refusal with `task: null` and exits 0, instead of exiting 1 with no JSON, so the dashboard can show the reason.

- [#503](https://github.com/en-dash-consulting/n-dx/pull/503) [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work --resolve` applies repository trust like a run: on an untrusted repository it reports `bypassPermissions` lowered to `acceptEdits` (source `repository-trust`) with a non-blocking `untrusted-repository` warning, and the Prepare task modal's preflight shows it.

- [#571](https://github.com/en-dash-consulting/n-dx/pull/571) [`755fa10`](https://github.com/en-dash-consulting/n-dx/commit/755fa101c96eed3bf5638b4023055c4a96722276) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx work --resolve` reports the task's saved block and each saved setting's fallback.
  
  Three additions to the JSON report, for the dashboard's Prepare task modal:
  
  - **`saved`** — the task's `run` block as rex validated it, or `null` when it carries none. A block that fails validation is also `null`, with a `saved-settings-ignored` warning saying so; it is never a refusal.
  - **`fallback`** — on every setting a saved value won, `{value, source}`: what the setting would resolve to without the saved block. Computed by calling the same resolver with the task left out, so the "project default" shown beside a saved value is the one a run would really fall back to.
  - **`warnings`** — now also carries the saved-setting notes (`saved-model-incompatible`, `saved-provider-unavailable`, `saved-provider-overridden`, `saved-review-unsupported`, `saved-permission-mode-dropped`) instead of writing them only to stderr. A run started from a browser has no stderr anyone reads, and "your saved model cannot run on this vendor" is exactly what the reader needs before clicking Execute.
  
  The printed `command` is unchanged and now pinned by a test: it is built from flags alone, so a task's saved settings never appear in it. Copying the command and running it applies them again by themselves, where writing them in would freeze them against a block that can change. A flag that happens to equal a saved value is still printed — it was typed.
  
  Web gains the types only, no UI: `PrepResponse.saved`, `PrepResolved.fallback`, and `saved` in the prep test fixture.

- [#503](https://github.com/en-dash-consulting/n-dx/pull/503) [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work --resolve` reports `reviewOptional` and its printed command keeps `--mine`, `--priority` and `--context-file`; the dashboard run-options allow-list accepts `reviewOptional`.

- [#503](https://github.com/en-dash-consulting/n-dx/pull/503) [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work --resolve` always reports the reviewer model, its source and the vendor's built-in reviewer (`vendorDefault`), with or without `--review`. The Prepare task modal shows that reviewer when review is switched on, and its "Vendor default" choice sends the built-in model explicitly.

- [#503](https://github.com/en-dash-consulting/n-dx/pull/503) [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work --resolve=<value>` now resolves instead of starting a real run. Any value except `false` (which means no flag) resolves, in both core and hench.

- [#503](https://github.com/en-dash-consulting/n-dx/pull/503) [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Tests only: the Prepare task workspace-header test covers prep, preview, execute and migrate; run-option checks are pinned for control characters, prototype keys, string-typed numbers and integer bounds; the run-options contract test reads source and checks bounds against `ndx work --resolve`; the resolve no-side-effect test seeds a session cache; a real-server test sends `/w/<key>/` and `X-Ndx-Workspace` to the ready and prep routes.

- [#546](https://github.com/en-dash-consulting/n-dx/pull/546) [`c88ffad`](https://github.com/en-dash-consulting/n-dx/commit/c88ffadeb92f385691f72cfb1356f77910da3d18) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Cut the test time of an `ndx work` run ([#539](https://github.com/en-dash-consulting/n-dx/issues/539)).
  
  - **Gate-only retry.** When a task's last run failed only at the test gate, with its work committed and its completion held, `ndx work --task=<id>` skips the agent, re-runs the gate and applies the held completion on green. A review that passed on the same commit is inherited. A second gate failure goes back to the agent. The read-only refusal also stands down when earlier attempts already committed the task's files, instead of re-spawning the agent cold.
  - **Flake absorption.** With `hench.testGate.rerunCommand`, an unattended run re-runs only the failed suites once; a pass counts and is recorded as `testGate.flakyRerun`.
  - **Scoped gate.** `hench.testGate.command` replaces the gate command and takes `{base}`, the run's start commit. `scripts/run-all-tests.mjs` gains suite labels, `affected <base>` and `--list`. Run records gain `testGate.base`, `suites`, `scopeFallback`, `firstAttempt`, `rerun` and `gateOnlyRetry`. Both keys are opt-in and appear in `ndx config` help and the dashboard config fields.
  - **Scoped checks.** The agent brief and the in-hench reviewer run scoped checks only, since the gate follows and CI runs everything.
  - **Interactive gate prompt.** A failed gate on an interactive run offers rerun/abort/skip again; it used to abort silently.

- [#572](https://github.com/en-dash-consulting/n-dx/pull/572) [`dccc2dd`](https://github.com/en-dash-consulting/n-dx/commit/dccc2ddb0de70aacbd58e2eee270ee1a09504ac4) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Stop the timed-out test gate test racing its fake gate's startup: the gate now gets 5 s before the timeout fires, so a slow `sh` start can no longer kill it before it logs its call ([#564](https://github.com/en-dash-consulting/n-dx/issues/564)).

- [#547](https://github.com/en-dash-consulting/n-dx/pull/547) [`52bad34`](https://github.com/en-dash-consulting/n-dx/commit/52bad34c49badd68347133ebc02b8eda35efccc1) Thanks [@ryrykeith](https://github.com/ryrykeith)! - On Windows, a recorded run pid that is not a multiple of 4 is now reported dead instead of probing a neighbouring process, so abandoned runs read as orphaned rather than live.

- [#571](https://github.com/en-dash-consulting/n-dx/pull/571) [`d39bdb3`](https://github.com/en-dash-consulting/n-dx/commit/d39bdb3521da39eaec5f96d92abb5a4e9f342e1c) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx work` now applies the run settings saved on a task.
  
  **Behaviour change.** A task carrying a `run` block (written by the rex MCP tools, `rex update --run`, or the dashboard) now runs with those settings. Each setting follows CLI flag > task `run` > `hench.*` > `llm.*` > default, so a saved model, provider, permission mode, review pass, test gate, budget or context note takes effect unless a flag overrides it. A project whose tasks carry no `run` block runs exactly as before.
  
  Settings are resolved **per task, after selection** rather than once per invocation, so inside `--loop`, `--iterations` and `--epic-by-epic` each task runs with its own — including a saved `provider`, which now chooses the CLI or API loop for that task alone. An explicit CLI flag still applies to every task in the loop. One resolver serves both the run path and `ndx work --resolve`, so the preview cannot report settings the run would not use.
  
  A saved exact model pin is normalized with the active vendor's own rules before it is used or checked, so a Codex id OpenAI has retired (`gpt-5.4`, `gpt-5-codex`) remaps to its replacement rather than being sent to a withdrawn model — and the compatibility check judges the id that will actually be sent.
  
  A saved value that cannot be honoured never wedges a loop: a model, provider, review request or permission mode the active vendor cannot serve is skipped with a warning naming the task, and a block that fails validation is ignored whole with one warning. `--review` keeps refusing on the API provider rather than reporting an unreviewed run as reviewed — a saved `provider` that would make the review impossible loses to the flag.
  
  Run records are honest about the model: `weight` is the tier of the model that actually ran rather than the tier `agent.execute` routes to — so a run an explicit `--model`, a `hench.models` pin or a saved block put on the heavy-tier model no longer records as `standard` — and the new `modelSource` field names the setting that chose it.

- [#503](https://github.com/en-dash-consulting/n-dx/pull/503) [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work --task=<id> --resolve [flags] <dir>` (`hench run --resolve`) prints one JSON object describing the run those flags would start, without starting it: the task, the workspace, every setting (vendor, model, provider, permission mode, review and review model, test gate, budgets, fresh, allow-dirty, reset-deferred) with the config key that supplied it, the per-run options with their flags, types and allowed values, the equivalent `ndx work` command, and each reason the run would refuse — task-not-found, not-actionable, claimed-elsewhere, tree-not-conformant, vendor-unset, vendor-cli-missing, provider-unsupported, model-vendor-mismatch, dirty-tree. It exits 0 when it reports refusals, and takes no claim, writes no PRD or git state and starts no vendor CLI. Resolution uses the run's own flag parsing and model chain, so the reported model is the one the run uses. `resolveTaskModel` now also returns the `source` key that supplied its model.
- Updated dependencies [[`ddd4e15`](https://github.com/en-dash-consulting/n-dx/commit/ddd4e1573f7a1e80c943ffa2875347b9f8b4717c), [`572d759`](https://github.com/en-dash-consulting/n-dx/commit/572d759e36c98f7f067e40fb1474f7154792a081), [`8eb093b`](https://github.com/en-dash-consulting/n-dx/commit/8eb093be6652abaeb840e585332eb33b2bf740b0), [`536e9a8`](https://github.com/en-dash-consulting/n-dx/commit/536e9a88647bbb57fe6379fd1b36d8b52e755467), [`c47baa4`](https://github.com/en-dash-consulting/n-dx/commit/c47baa4a12f8428b755bfbf8008a89b2a5e4e589), [`28f38ab`](https://github.com/en-dash-consulting/n-dx/commit/28f38ab5a520f76ca551c30e544f796521d9cc60), [`f3694e7`](https://github.com/en-dash-consulting/n-dx/commit/f3694e7cab6d135f3e5bb791c01aa58232dab634), [`c1af698`](https://github.com/en-dash-consulting/n-dx/commit/c1af6987f02b0620edea263c4415fa1219b03d4e), [`d1ae043`](https://github.com/en-dash-consulting/n-dx/commit/d1ae043b127dcf49085e408a0c287d50b6cf2a10), [`1dfc0c7`](https://github.com/en-dash-consulting/n-dx/commit/1dfc0c7e7947ffa6054cb6ef9efc214805253a16), [`5399355`](https://github.com/en-dash-consulting/n-dx/commit/53993552706a40311b3caeef53f66be1944b40c0), [`73bab95`](https://github.com/en-dash-consulting/n-dx/commit/73bab9592b9ceda77239ad83b84b610c7db34f8e), [`d059e28`](https://github.com/en-dash-consulting/n-dx/commit/d059e284f7c9320e436884d96e3cc3467bc502b0), [`0df9e0f`](https://github.com/en-dash-consulting/n-dx/commit/0df9e0fcbb4cd85938301380f4a5a5968a470d5d), [`b73b061`](https://github.com/en-dash-consulting/n-dx/commit/b73b06162cb210705583e6846f2349de8901c85d), [`e1393f0`](https://github.com/en-dash-consulting/n-dx/commit/e1393f02ee074010e9678873ba2ff1f39181a0ec), [`eff0f79`](https://github.com/en-dash-consulting/n-dx/commit/eff0f79db748ee2ec71c27abbde166fdcfbfc722), [`cf19d5a`](https://github.com/en-dash-consulting/n-dx/commit/cf19d5a29ffa9ad4df8bb2befb2dd3f266785e05), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`b2b021a`](https://github.com/en-dash-consulting/n-dx/commit/b2b021a4394a868057f8f83e7bdc848c19c9144c), [`2028e7a`](https://github.com/en-dash-consulting/n-dx/commit/2028e7a2e298d88c9b9d66020cc380bbdce19b4c), [`f46b952`](https://github.com/en-dash-consulting/n-dx/commit/f46b95235daf551cd0cc7c13ae162204aff74527), [`b03c3a7`](https://github.com/en-dash-consulting/n-dx/commit/b03c3a74508c601c2e71596d6fc565a70cc3feb6), [`e6941fc`](https://github.com/en-dash-consulting/n-dx/commit/e6941fc042beeb45fb9ef91c102b2639f5ce4a43), [`3cb924b`](https://github.com/en-dash-consulting/n-dx/commit/3cb924b648eb3076ac738b65caaff15a6f186c59), [`8bae238`](https://github.com/en-dash-consulting/n-dx/commit/8bae2381270ebcd2c419b4c8d8c90ffd87ac3047), [`b770844`](https://github.com/en-dash-consulting/n-dx/commit/b770844d0100ca48eedc07d7aacfcf149c2583ec), [`7e7ef56`](https://github.com/en-dash-consulting/n-dx/commit/7e7ef56662296000ad88f0a2d0bcf718e5a984ba), [`e18a6f3`](https://github.com/en-dash-consulting/n-dx/commit/e18a6f3cb6663afb72d6eb0d32a6405e6694a8bf), [`cc560f2`](https://github.com/en-dash-consulting/n-dx/commit/cc560f2ab365814ee414a7be905414fbc2642e50), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`86751c5`](https://github.com/en-dash-consulting/n-dx/commit/86751c571f74bb04949e8b5cc1007eddf4ea1e21), [`fefc307`](https://github.com/en-dash-consulting/n-dx/commit/fefc3072a4a1f7a902a5f456fa4475faeebb5b71), [`3700d62`](https://github.com/en-dash-consulting/n-dx/commit/3700d62dc7a521353c813d5bab0776eef097bf07), [`f65e407`](https://github.com/en-dash-consulting/n-dx/commit/f65e407f4a4cec417865be9c40c3b58cf9040f99), [`d52dcd2`](https://github.com/en-dash-consulting/n-dx/commit/d52dcd20be39bb165bdfcb7d6f391bd7c07fd874), [`5802bc2`](https://github.com/en-dash-consulting/n-dx/commit/5802bc221ecab89d6be697b65e90d6db8c138674), [`ac9592e`](https://github.com/en-dash-consulting/n-dx/commit/ac9592eeb6bc361aed36ae106ceaa28d4d710b2d), [`b6c2324`](https://github.com/en-dash-consulting/n-dx/commit/b6c2324e6d597cecdb2b19523f0b2410561f4249), [`81a283a`](https://github.com/en-dash-consulting/n-dx/commit/81a283afe4f66520417fdf06b5008c985ec5c1a1), [`c3d5eb0`](https://github.com/en-dash-consulting/n-dx/commit/c3d5eb070761ab8054c6a78f444db4833c203914), [`cc10e8f`](https://github.com/en-dash-consulting/n-dx/commit/cc10e8f9de93dd0733358d4c57b7ff4c92737eca), [`0ec098a`](https://github.com/en-dash-consulting/n-dx/commit/0ec098ae8fe51a8f62a7a8e8400eba9e47971a1d), [`0845cde`](https://github.com/en-dash-consulting/n-dx/commit/0845cde144ff5365a24d0df7cbd48752870e9492), [`26a7883`](https://github.com/en-dash-consulting/n-dx/commit/26a7883836aae2d1a1bbea9f827d6675f9ee08bb), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`878ff2f`](https://github.com/en-dash-consulting/n-dx/commit/878ff2facb3cacb20f6727d0eca07d5a3e20f765), [`ce25794`](https://github.com/en-dash-consulting/n-dx/commit/ce2579434098c1994c73d91b1964f2b54b8f202f), [`33eb557`](https://github.com/en-dash-consulting/n-dx/commit/33eb557571c1c3d0020a08e0d12318c34729600a), [`43bfdc2`](https://github.com/en-dash-consulting/n-dx/commit/43bfdc2a54c741ce489f8773addad39fd6e91ebd), [`8f74ce5`](https://github.com/en-dash-consulting/n-dx/commit/8f74ce575d927ce8f2b945631b48e299512d8006), [`aec78fd`](https://github.com/en-dash-consulting/n-dx/commit/aec78fdbf418c367c13fc5ea27583ce8bfba39d5), [`966f42b`](https://github.com/en-dash-consulting/n-dx/commit/966f42bb67c4ed3427ffec328afcbd1c3520268a), [`b24dea0`](https://github.com/en-dash-consulting/n-dx/commit/b24dea028c2d8b623a9c87a25df5f5fd7a309476), [`e0085f3`](https://github.com/en-dash-consulting/n-dx/commit/e0085f37d3b81e6b25b2bc6416687c29e63a7115), [`8f4385a`](https://github.com/en-dash-consulting/n-dx/commit/8f4385ab8e82bdc66b6e3a44bdd8bb64e0fb7af7), [`ff18c5f`](https://github.com/en-dash-consulting/n-dx/commit/ff18c5f8c6edca19f7a8c4032f60b77bb7317afa), [`7f24f8a`](https://github.com/en-dash-consulting/n-dx/commit/7f24f8abfe6790df3a19bc00408f94782a44afcf), [`441efa9`](https://github.com/en-dash-consulting/n-dx/commit/441efa9b87a779d0b433688a72a3bde18a9ab753), [`4670500`](https://github.com/en-dash-consulting/n-dx/commit/46705002256ecb6445d01f297c69ab0d59beafb9), [`ab06a3c`](https://github.com/en-dash-consulting/n-dx/commit/ab06a3c767ad4a1904f738341852da3cfedf48b5), [`0eb2303`](https://github.com/en-dash-consulting/n-dx/commit/0eb2303255ac0d8d32a7050201859f4bbd3e4014), [`a7f4f2c`](https://github.com/en-dash-consulting/n-dx/commit/a7f4f2c86bc0048de1068b89fa4f31d5bc147305), [`22f46cd`](https://github.com/en-dash-consulting/n-dx/commit/22f46cd853c558acbee7603e6358808913c7de09), [`ff842c5`](https://github.com/en-dash-consulting/n-dx/commit/ff842c57c3095f49ed305a19709f7c071c6b5f55), [`0196dec`](https://github.com/en-dash-consulting/n-dx/commit/0196decec982928a3528e52d8165d6318cef818c), [`034fecb`](https://github.com/en-dash-consulting/n-dx/commit/034fecbb0c5bb282bf50c9c24724272b67130891), [`454b148`](https://github.com/en-dash-consulting/n-dx/commit/454b148804a7b0505674748a9b8f7d26b025b000), [`aef2f1f`](https://github.com/en-dash-consulting/n-dx/commit/aef2f1f454bfad3c2da1eef844ce83d680937245), [`dd1e933`](https://github.com/en-dash-consulting/n-dx/commit/dd1e933604ef70fe18e1eb1361a4fee93dbbc936), [`b671123`](https://github.com/en-dash-consulting/n-dx/commit/b6711238559f132c7f0f7099b525d08108cfc445), [`6187c2a`](https://github.com/en-dash-consulting/n-dx/commit/6187c2ad176f8c74d66dcdbc306ece63c3d08935), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b)]:
  - @n-dx/rex@0.9.0
  - @n-dx/llm-client@0.9.0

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

- [#442](https://github.com/en-dash-consulting/n-dx/pull/442) [`f958d86`](https://github.com/en-dash-consulting/n-dx/commit/f958d865e70b66761f7c619b2b471601cc5ebc50) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add an optional `assignee` field to PRD items and `ndx work --mine`.
  
  `PRDItem.assignee` is an optional identity string, in the same "Name
  <email>" form `resolveActor` (git `user.name` + `user.email`, falling back
  to the OS username) resolves for `lastModifiedBy`. It round-trips through
  the folder tree via the existing passthrough-field path and is omitted
  entirely when unset — a tree with no `assignee` fields selects tasks
  exactly as it always has.
  
  `findNextTask` / `findActionableTasks` gained an `assignee` filter option
  (exact match, unset by default) alongside the existing `tags` filter.
  `hench run --mine` (and `ndx work --mine`) resolves the current user the
  same way rex stamps `lastModifiedBy`, and restricts autoselection to tasks
  assigned to that identity. Like `--tags`, an explicit `--task` bypasses the
  filter, and it is not supported together with `--epic-by-epic`.
  
  `resolveActor` is now re-exported through hench's `rex-gateway.ts` so hench
  resolves the current user the same way rex does, rather than keeping a
  second, driftable definition of "who is running this" (the gateway's export
  cap moves from 42 to 43 accordingly).

- [#445](https://github.com/en-dash-consulting/n-dx/pull/445) [`cceceb5`](https://github.com/en-dash-consulting/n-dx/commit/cceceb563ba1650f4e70b9cbe63eec9bbd954e4d) Thanks [@endash-shal](https://github.com/endash-shal)! - Retry a session-cache rename that Windows refuses, and give each write its own temp file
  
  `writeCacheFileAtomic` renamed a temp file over `session-cache.json` with no
  retry. On Windows a rename onto a file any process holds open does not block —
  it fails with EPERM, EACCES or EBUSY. The cache's lock serialises n-dx's own
  writers and cannot serialise anyone else, and `readSessionCache` reads *without*
  the lock by design, so a concurrent reader is enough on its own to make a
  correctly locked writer throw. Backup, indexing and antivirus software hold
  files the same way.
  
  This was observed, not predicted: a full-suite run failed with `EPERM:
  operation not permitted, rename '…session-cache.json.30212.tmp' ->
  '…session-cache.json'` out of the production path, which in a real run would
  have failed a batch-chain advance.
  
  The rename now retries ten times at 50ms while the error is one of those three,
  mirroring the `RM_RETRY` the test helpers already use for the same class. An
  error that is not transient is not retried, and one that outlasts every attempt
  still throws.
  
  The temp name also carries a uuid alongside the pid. Two writers in one process
  share a pid, so a pid-only name is one scratch file between them — the same
  defect `preview.ts` had already fixed from the other direction, having no lock
  at all.

- [#433](https://github.com/en-dash-consulting/n-dx/pull/433) [`083fa1c`](https://github.com/en-dash-consulting/n-dx/commit/083fa1c22ebdf7d86de03ecc7c59f437ae9d1bab) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Measure run cost in the adaptive and workflow tuners the same way `checkTokenBudget` does.
  
  Both tuners summed input + output, which on a prompt-cached run is roughly a
  tenth of what the budget counts. Fitted against the 600K template budgets, the
  adaptive tuner proposed a `tokenBudget` near 112K — below the ~185K a run pays
  on arrival for its initial context write — so every later run would have failed
  before doing any work.
  
  Counting now goes through one helper (`agent/token-cost.ts`) shared with
  `checkTokenBudget`: uncached input + cache writes + output, cache reads
  excluded. Neither tuner proposes a budget below the measured arrival cost, and
  the workflow tuner's high-consumption threshold is rescaled into the same
  units. `ProjectMetrics` and `WorkflowStats` gain an additive
  `contextWriteFloor` field.
  
  The rescaled 1.2M high-consumption threshold now applies only when the run set
  has a non-zero `contextWriteFloor` (at least one completed run paid a cache
  write). A project with no cache writes still gets the original 100K
  threshold, so it isn't silenced by a threshold rescaled for a population it
  isn't part of.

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

- [#469](https://github.com/en-dash-consulting/n-dx/pull/469) [`aa0ca02`](https://github.com/en-dash-consulting/n-dx/commit/aa0ca024713788ec46248f12df84e7390c64e2c7) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Dashboard: `GET /api/llm/config` reports what `ndx work` will actually run.
  
  The response gains an `effective` block — `{ vendor, provider, model,
  modelSource }` — describing a flagless run. Until now the route returned
  configured keys and left the reader to perform the resolution over them, which
  is the step that goes wrong: the answer is assembled from `llm.vendor`, the
  `llm.*` model fields, `hench.provider` and `hench.models.<vendor>` across two
  files, and the rungs are not in the order anyone guesses. A page showing
  `llm.claude.model` can name a model the agent loop does not use, because
  `hench.models.claude` outranks it and only `ndx work` reads it.
  
  `modelSource` names the winning rung using llm-client's exported `ModelSource`
  union rather than restated literals, minus `cli-override` — a request carries
  no `--model`, so the route can never observe that rung. `provider` is
  `hench.provider` after the same switch `cmdRun` applies: a vendor with no CLI
  (google, local) auto-switches `cli` to `api`.
  
  Web cannot import hench, so `packages/web/src/server/effective-agent-config.ts`
  is a separately maintained twin of hench's `resolveAgentModel` and provider
  gate. Only the rung *ordering* is copied — every rung's computation is called
  from `@n-dx/llm-client`, which both packages share. A fixture matrix across
  all four vendors and nine config shapes runs both sides and compares
  (`tests/integration/effective-agent-config-contract.test.js`).
  
  hench exports `resolveAgentModel` (plus its parameter and result types, and
  `HenchAgentModels`) from its public API for that contract test, the same reason
  `VENDOR_PROVIDERS` is already exported: not to be called at runtime, but so the
  copy web is forced to keep can be checked against the original.
  
  A `hench.models` map with any entry hench's schema rejects — an unknown
  vendor key, a non-string, an empty string — is discarded whole rather than
  filtered, because that is what hench's own config salvage does with an
  invalid optional field. Keeping the good entries would report an override
  `ndx work` does not apply, which `ndx config hench.models.gemini …` (the
  vendor is `google`) makes easy to hit.
  
  Two configurations resolve but would refuse to run — `vendor=codex` with
  `provider=api`, and a model pinned for a vendor that cannot run it. The route
  reports the resolution rather than throwing, because a settings page that 500s
  on a bad saved value is one you cannot use to fix it.

- [#449](https://github.com/en-dash-consulting/n-dx/pull/449) [`ccad056`](https://github.com/en-dash-consulting/n-dx/commit/ccad05698ce562b0ae47b283a59854b299884f5c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add `hench.models.<vendor>`, a per-vendor agent-only model override that
  `ndx work` actually honours, and deprecate the dead `hench.model` scalar.
  
  `hench.model` has never been read. `ndx work` resolved its model from
  `--model`, then llm-client's task-model resolution for `agent.execute`
  (`llm.routes`, `llm.tiers.<vendor>.<tier>`, `llm.model` / `llm.<vendor>.model`,
  then the vendor default) — the config field's `"sonnet"` default never reached
  the agent loop, and on a non-Codex vendor it was meaningless anyway.
  
  `hench.models` is an optional map keyed by vendor (`claude`, `codex`,
  `google`, `local`) of non-empty model strings. Only the entry for the *active*
  vendor is consulted, so a config can carry a pinned model for every vendor it
  switches between. It sits between `--model` and all `llm.*` model
  configuration, which is what makes it agent-only: `analyze`, `plan` and the
  dashboard's Ask panel keep resolving from `llm.*` alone, so pinning
  `hench.models.claude` changes the executor without changing what anything else
  runs. `--model` still wins, and an override incompatible with the active
  vendor fails with the same actionable error a bad `llm.model` gets.
  
  The vendor/model header reports it as `hench-override`. Resolution moved out
  of `cmdRun` into `cli/commands/agent-model.ts` so the chain is testable on its
  own.
  
  Existing `hench.model` values stay ignored, so no project changes behaviour on
  upgrade. The new key goes through the same post-merge override validation as
  every other field: an invalid `hench.models` in `.n-dx.json` warns, falls back,
  and does not stop the run.

- [#434](https://github.com/en-dash-consulting/n-dx/pull/434) [`66705e6`](https://github.com/en-dash-consulting/n-dx/commit/66705e69a1d66651644ef9a5f5ff684669ebf2e9) Thanks [@endash-shal](https://github.com/endash-shal)! - Version the batch session chain and key it by the identity it was opened under.
  
  Under `hench.sessionStrategy=batch`, a task resumes the previous task's session.
  The chain recorded only vendor, model, a task count and the last task title, so
  resuming was permitted whenever those four matched — across worktrees, branches,
  source states and permission sets. Two worktrees of one repository running loops
  in parallel share all four, which made a cross-worktree resume the ordinary case
  rather than an edge one.
  
  The entry is now versioned (`BATCH_CHAIN_VERSION`) and carries the worktree root,
  ref, sourcevision fingerprint, execution-policy hash, vendor, model, creation
  time and last-use time. Any mismatch is a named miss — `worktree-changed`,
  `ref-changed`, `sourcevision-changed`, `policy-changed`, `vendor-changed`,
  `model-changed`, `expired`, `idle`, `unversioned`, `version-changed`,
  `malformed`, alongside the existing `no-chain`, `cap-reached` and `disabled` —
  and identity is checked before freshness and the cap, so a chain belonging to
  another checkout says so instead of reporting that it filled up.
  
  The policy hash matters more than it looks: `codex exec resume` accepts no
  sandbox or approval flags, so a resumed thread keeps the policy that created it.
  Before this change, tightening `hench.guard` between tasks left the next task
  running under the looser policy with no signal.
  
  Two bounds rather than one TTL, because they catch different drift: total age
  (`hench.batchMaxAgeHours`, default 8) retires a loop whose repository has moved
  on beneath it, and idle time (`hench.batchMaxIdleHours`, default 1) retires one
  that stopped while someone worked in the same tree by hand. A single bound would
  make the last-use stamp unreachable.
  
  The ref is keyed on the branch, not HEAD. A task that completes commits, so
  keying on HEAD would retire the chain after every success — batching disabled by
  way of it working.
  
  Chains written by earlier versions read back as `unversioned` and are declined
  rather than reinterpreted or treated as an error; the next task simply opens a
  new one.

- [#434](https://github.com/en-dash-consulting/n-dx/pull/434) [`66705e6`](https://github.com/en-dash-consulting/n-dx/commit/66705e69a1d66651644ef9a5f5ff684669ebf2e9) Thanks [@endash-shal](https://github.com/endash-shal)! - Add `hench cache` for inspecting and clearing the session cache by scope, and evict dead entries automatically.
  
  `hench cache list` reports the orientation parent and the batch chain — session id, age, vendor and model, plus the worktree, ref, analysis fingerprint and policy hash a chain was opened under — and marks any entry that is dead for everyone with the reason. `hench cache clear` removes a scope (`--scope=parent|batch|all`), or with `--dead` removes only the dead entries, so dropping a stale chain no longer costs a good orientation parent.
  
  Entries that are expired, idle past their window, unreadable, or written by another version of the cache schema are now swept automatically: every run evicts them from the scopes its session strategy does not read, and a task that fails ends its chain rather than handing the failure to the next task. Entries rejected only for identity — another worktree, another policy — are left alone, since they are the correct entry for the run that wrote them.
  
  Also fixes `hench validate-tokens`, which had help text and a dispatch case but was rejected as an unknown command.

- [#496](https://github.com/en-dash-consulting/n-dx/pull/496) [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add `hench check-runs` (also `ndx hench check-runs`) to audit runs recorded as running across every worktree of the repository, grouped by worktree with each run's verdict and reason. `--fix` ends orphaned runs (and unknown ones with `--include-unknown`) using the same status and error prefix as the dashboard's reconcile route; `--strict` exits 1 when any running record is not live; `--worktree=<path>` narrows to one worktree; `--format=json` is for scripts.

- [#498](https://github.com/en-dash-consulting/n-dx/pull/498) [`fc1258a`](https://github.com/en-dash-consulting/n-dx/commit/fc1258ac0aeafb53d693da9e86358c2505f61888) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Forked task sessions are told orientation is over. The first user turn of every forked spawn now starts with a fixed sentence lifting the orientation session's read-only instruction (`ORIENTATION_LIFT_NOTICE`), so a fork no longer refuses to edit ([#473](https://github.com/en-dash-consulting/n-dx/issues/473)). The orientation prompts now limit "do not modify anything" to the orientation session.

- [#498](https://github.com/en-dash-consulting/n-dx/pull/498) [`fc1258a`](https://github.com/en-dash-consulting/n-dx/commit/fc1258ac0aeafb53d693da9e86358c2505f61888) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A forked task attempt that ends with no changes and no file-edit tool calls is now reported as a read-only refusal ("Agent treated the forked session as read-only (no edits made)") and re-spawned once in the same run with a cold spawn, without using retry budget. The session cache is kept. The run record names it (`readOnlyRefusal`, spawn reason `read-only-retry`) and `hench show` prints it. If the cold retry also changes nothing, the run fails with the usual no-changes reason ([#473](https://github.com/en-dash-consulting/n-dx/issues/473)).

- [#496](https://github.com/en-dash-consulting/n-dx/pull/496) [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add `process/run-liveness.ts`: one verdict (`live`, `foreign`, `unknown`, `orphaned`) on whether a run recorded as running is actually executing, judged from the run's host, its recorded pid and heartbeat, and `.hench/locks/` for records without a pid. EPERM from the pid probe counts as alive.

- [#500](https://github.com/en-dash-consulting/n-dx/pull/500) [`0bca3ea`](https://github.com/en-dash-consulting/n-dx/commit/0bca3ea0f0336ec4f317504fb518320c6ac6856d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - hench's memory throttle and pre-spawn check now read available memory through the shared llm-client reading, so they agree with the dashboard and hub. On macOS the throttle no longer reads `os.freemem()`, which counted only free pages and rejected runs on a healthy Mac. An unknown reading never delays, rejects or blocks a spawn; run memory stats record it as -1 and the end-of-run line says "available memory unknown".

- [#496](https://github.com/en-dash-consulting/n-dx/pull/496) [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Write the run log while the run is in progress, and record its path on the run.
  
  `.run-logs/<ts>-<runId>.log` was assembled from an in-memory buffer and written
  once, at run end. Nothing could watch a run as it happened, and a run that was
  killed mid-way left no log at all — the buffer went with the process.
  
  `openRunLog` now opens the file at run start and streams each captured output
  line through to it as it is emitted, so the log can be tailed live and a crash
  leaves a readable partial file. `RunRecord` gains an additive `logPath` so a
  reader does not have to reconstruct the timestamped filename; records written
  before it load unchanged.
  
  The artifact is unchanged: the incremental writer and the end-of-run writer
  produce byte-identical files for the same lines, pinned by a regression test.
  The end-of-run writer is still used as the fallback — for a run started without
  a project directory, and for one whose stream broke part-way, which is rewritten
  whole from the buffer. Writes are never awaited on the agent loop's path, and a
  log failure still cannot fail a run.
  
  Writing the log early moves `.run-logs/` into the window the run's own gates
  inspect, so two things move with it: `.run-logs/` joins hench's runtime-artifact
  discount list (`store/artifacts.ts`), and the `.gitignore` entry is still added
  at the end of the run rather than the start — editing a tracked file mid-run is
  what the discount list exists to stop mattering. Without both, the first run in
  a project that has not got the ignore line refuses to complete over a directory
  it created itself.

- [#494](https://github.com/en-dash-consulting/n-dx/pull/494) [`bcebf59`](https://github.com/en-dash-consulting/n-dx/commit/bcebf590f2f957382402f78046e1b3cccd59fc89) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Tell the agent to run git as a bare command from the project root
  
  Claude CLI pre-approves git one subcommand at a time (`Bash(git add:*)`,
  `Bash(git commit:*)`), and those patterns match by prefix only. An agent that
  cd'd into a package to run its tests and then committed with `cd ../.. && git
  commit …`, `(cd X; git commit)` or `git -C <dir> …` matched none of them, drew a
  permission prompt nobody was there to answer, and failed the uncommitted-work
  gate on a run whose test gate had passed.
  
  The task brief's commit step now states that git must begin the command line —
  never behind `cd … &&`, a subshell, or `git -C` — and that an agent which has
  changed directory returns to the project root first. The git allowlist is
  unchanged: a prefix rule cannot approve `cd <anything> && git …` without also
  approving whatever follows the `&&`.

- [#454](https://github.com/en-dash-consulting/n-dx/pull/454) [`d6a6c0c`](https://github.com/en-dash-consulting/n-dx/commit/d6a6c0c0d0f01674e58b8eddd9855909787b01fa) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Scope `--mine` to what it acts on, name the identity when it matches nothing,
  and inherit blockers in `rex ready`.
  
  `--mine` now matches an item whose own `assignee` *or any ancestor's* carries
  the identity. Matching only the item's own field meant handing someone a
  feature or an epic selected nothing at all, because the tasks beneath it carry
  no field of their own. The rule lives in rex's new `matchesAssignee`, exported
  through hench's `rex-gateway.ts` (export cap 43 → 44) so "mine" means the same
  thing everywhere it is asked.
  
  The deferred/failing reset offered when a `--mine` menu comes back empty now
  counts and resets only that identity's tasks. It previously counted the whole
  PRD and, on "y", reset every deferred and failing task in it — other people's
  included, committed under the answering operator's name. `ndx work --mine
  --reset-deferred` is scoped the same way.
  
  When `--mine` matches nothing, the message names the identity `resolveActor`
  produced and says how many actionable tasks exist without the filter; `--loop`
  no longer reports "All tasks complete", which described the whole project after
  looking at one slice of it.
  
  `rex ready` no longer marks an item whose ancestor is blocked, cancelled,
  deleted, or has an open `blockedBy`. It inherited requirements from ancestors
  but checked blockers only on the item itself, so a task under a blocked epic
  was marked ready although task selection would never offer it. Readiness and
  selection now share one predicate (`traversalBlock`), and the evaluation names
  the offending ancestor in its `reason` and in a new optional `blockedAncestor`
  field.

- [#494](https://github.com/en-dash-consulting/n-dx/pull/494) [`bcebf59`](https://github.com/en-dash-consulting/n-dx/commit/bcebf590f2f957382402f78046e1b3cccd59fc89) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Commit review repairs when the executor committed for itself and left no commit message ([#483](https://github.com/en-dash-consulting/n-dx/issues/483)).
  
  With `hench.autoCommit` false, review repairs were committed only by the commit prompt, which returns early when `.hench-commit-msg.txt` is missing or empty. An executor that committed its own work with a plain `git commit` left the repairs with no owner, and the uncommitted-work gate correctly refused them — so a run whose work and repairs were both correct ended failed and its task was reset to pending.
  
  The completion gate now commits those repairs itself, but only when the executor really did commit (HEAD has moved past the run's starting commit) and the repairs are the only thing left in the tree. Without the first condition the "repairs" may be the whole uncommitted feature, which must not land under a `fix(review):` subject; without the second, the existing refusal is still the right answer.
  
  When that commit is refused — a moved checkout, for example — the refusal names the cause instead of the generic uncommitted-work message, and gives the two-command recovery: commit the repaired paths, then `ndx rex update <id> --status=completed`. It does not offer `git stash` and does not tell the operator to re-run a task whose work is already in history.

- [#442](https://github.com/en-dash-consulting/n-dx/pull/442) [`f958d86`](https://github.com/en-dash-consulting/n-dx/commit/f958d865e70b66761f7c619b2b471601cc5ebc50) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Refuse whole-tree PRD rewrites off the default branch without `--allow-on-branch`.
  
  `reshape`, `reorganize`, `prune`, the `migrate-*` commands, and
  `import-bundle --replace` each rewrite the entire `.rex/prd_tree/` in one
  pass. Run on a feature branch, that rewrite has repeatedly ridden into `main`
  inside an unrelated pull request. These commands now refuse to run off the
  repository's default branch (the branch `origin/HEAD` names, else
  `main`/`master`) unless `--allow-on-branch` is passed; the refusal names the
  branch and the flag. Read-only previews (`--dry-run`, and `reorganize`
  without `--accept`) still run anywhere. A tree with no resolvable git branch
  (no repo, or git unavailable) is unaffected — the guard only fires on a real,
  named feature branch.
  
  `packages/rex/src/core/branch-guard.ts` is the shared guard, wired into each
  of the six affected `cli/commands/*.ts` files. `hench`'s interactive
  `migrate-slugs` offer and the dashboard's equivalent tree-conformance-gate
  route both already gate the migration behind an explicit human confirmation,
  so both now pass `--allow-on-branch` through to carry that consent — neither
  flow's behavior changes.

- [#490](https://github.com/en-dash-consulting/n-dx/pull/490) [`d3c2169`](https://github.com/en-dash-consulting/n-dx/commit/d3c21692f2a8f7582a114fc69fba1c88a7a0205e) Thanks [@endash-shal](https://github.com/endash-shal)! - Run records and run logs are scrubbed of credential-shaped text before they are written. A tool that prints a `.env`, a bearer header or a connection string no longer leaves the secret in `.hench/runs/` or `.run-logs/`; the in-memory record the agent works from is unchanged. The scrub covers the live `.run-logs/` writer as well as the end-of-run one — the live file is the one a real run produces — and both share a stateful redactor, so a private key split across lines is caught and the two writers still produce byte-identical files.

- [#491](https://github.com/en-dash-consulting/n-dx/pull/491) [`161da3d`](https://github.com/en-dash-consulting/n-dx/commit/161da3d04bb668f80ffe1a52c3be880cdeafbab1) Thanks [@endash-shal](https://github.com/endash-shal)! - Honour repository trust. Until the user accepts a checkout's execution config (`hench trust accept`), runs use the default guard — the repository's `.hench/config.json` can tighten it but not widen it — and `bypassPermissions` is lowered to `acceptEdits`; `ndx work` prints the review once per invocation and each run record carries a `trust` summary. New `hench trust [status|accept|revoke]` command. Guard defaults now come from the shared baseline and block credential files. Child processes the agent starts receive an environment stripped of credential-shaped variables (`guard.env.allow` / `guard.env.deny` adjust it). The git tool refuses `--output`, `--output-directory`, `--exec-path`, `--upload-pack`, `--receive-pack` and `--config-env`, which wrote or executed outside the guarded project.

- [#453](https://github.com/en-dash-consulting/n-dx/pull/453) [`c3244ca`](https://github.com/en-dash-consulting/n-dx/commit/c3244cada1baa0347bf22563138baf98ee388c06) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Route hench's and the web dashboard's own `.rex`/`.hench`/`.sourcevision` file access through the folder-layout resolver instead of hardcoded paths.
  
  On a project that has migrated to the `.ndx/` container layout, several hench and web code paths previously composed `join(projectDir, ".hench", …)` / `.rex` / `.sourcevision` directly — the sourcevision primer and analysis-fingerprint reads, the retention-log and quota reads, hench's recovery pathspec files, the dashboard's server startup (`ctx.rexDir`/`ctx.svDir`), workspace (worktree) context construction, the worktree run-history route, the aggregation cache's fingerprint sources, the merge graph, token-usage analytics, the usage-cleanup scheduler, and the config/status/commands routes. On `.ndx/` projects these read and wrote nothing, silently: no primer, no fingerprint, no worktree runs, and the dashboard's "initialized" check never turned true. They now resolve through `resolveLayout`/`resolveHenchPaths`/`resolveWebPaths`, as does `hench validate-tokens`. Hench's git bookkeeping paths (the PRD commit and uncommitted-work checks) still assume the legacy layout and move with the follow-up sweep.

- [#496](https://github.com/en-dash-consulting/n-dx/pull/496) [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `.run-logs/` now gets its own `.gitignore` (`*`) when hench creates it. Before this, on a project's first run the live log was visible to git before the project `.gitignore` line was added, so `--review` committed it as a review repair and an agent's `git add -A` staged it.

- [#496](https://github.com/en-dash-consulting/n-dx/pull/496) [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Record a structured progress event stream for every run, not only verbose ones.
  
  Every run now appends typed progress events as JSON Lines to `.hench/runs/<runId>.events.jsonl` as they happen, and records the path on the new additive `RunRecord.eventsPath`. A reader can tail the file while the run is in progress; each line parses as one event on its own, which a single JSON array would not allow until the run was over.
  
  The vocabulary is small and closed — brief loaded, files read (batched per turn), file edited, tests run, retry, gate, review started, review report, run finished — with a plain-language `summary` plus optional `turn`, `detail` and named `counts`, so the viewer renders a run without parsing log text.
  
  This is distinct from both existing surfaces. `logPath` is the run's terminal output, which a viewer would have to parse back into facts. `RunRecord.events` is the raw `RuntimeEvent` stream, kept only in verbose mode and only written when the run ends. Neither suits a live view.
  
  No LLM calls are added and no turn latency: every summary is formatted from values the caller already holds, the events reuse the tool-call and turn hooks both agent loops already run, and writes are handed to Node's stream buffer rather than awaited. Verbose output is unchanged. Records without `eventsPath` load normally.
  
  Retention now removes a run's event stream along with the run file. `listRunFiles` matches only `.json`/`.json.gz`, so without this the sidecar would have outlived the record it describes indefinitely.

- [#496](https://github.com/en-dash-consulting/n-dx/pull/496) [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Record the agent process pid on every run record.
  
  Hench now writes `pid` (its own process) and `vendorPid` (the vendor CLI subprocess while one is live) to the run record when the run starts, and the existing 30-second heartbeat refreshes them. Both are additive optional fields; records without them load normally and mean "pid unknown".
  
  `GET /api/hench/runs/health` reports `pid`, `vendorPid` and `pidAlive` beside the heartbeat age, so a slow run (old heartbeat, pid alive) can be told from a dead one (pid gone) whoever started it. `pidAlive` is `null` when no pid was recorded.

- [#447](https://github.com/en-dash-consulting/n-dx/pull/447) [`25ad2a7`](https://github.com/en-dash-consulting/n-dx/commit/25ad2a75b26970c713d7d5d99f01210ce937eb55) Thanks [@endash-shal](https://github.com/endash-shal)! - List every hench setting on the Workflow page and in `hench config`
  
  `ndx config`, `hench config` and the dashboard's Workflow page each kept their own
  hand-written list of hench settings, and the three had drifted. `hench config` was
  missing sixteen documented keys — `promptCacheTtl`, the whole `prune` and test-gate
  groups, the git-safety pair, session reuse — and the Workflow page was missing those
  plus the guard keys the CLI already had. One of them, `guard.memoryMonitor.spawnThreshold`,
  is named in the message hench prints when it throttles a spawn, so the suggested
  `hench config` command answered "Unknown config key".
  
  All three surfaces now offer every key hench's schema defines, grouped into Session
  Reuse, Context Prune, Test Gate and Git Safety alongside the existing categories.
  `tests/e2e/hench-config-gate-contract.test.js` compares the lists and pins each
  recorded default against hench's own, so they cannot drift apart again.
  
  Also fixed:
  
  - The dashboard can now edit `prune.*`. Its write gate was per-field and could not see
    that hench refuses a config whose `prune.retainPairs` reaches its `prune.triggerPairs`;
    a new sibling-constraint check runs on the finished config, after group completion, on
    every write path.
  - The gate understands `min`/`max` bounds, so it no longer accepts a memory threshold
    above 100 that hench would then refuse.
  - `language: "swift"` was rejected by hench's own config schema even though `hench init`
    writes it for a Swift project.
  - The Workflow page appends any category it does not recognise instead of dropping it,
    and `hench config --interactive` no longer offers "1-5" when there are nine categories.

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

- [#454](https://github.com/en-dash-consulting/n-dx/pull/454) [`d6a6c0c`](https://github.com/en-dash-consulting/n-dx/commit/d6a6c0c0d0f01674e58b8eddd9855909787b01fa) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Fix the branch guard, `rex tree-diff` and SourceVision's PR markdown in the cases the 0.8.0 B2 review found.
  
  - A stale `origin/HEAD` (one that still names a pruned branch, such as `origin/master` after a rename) is no longer trusted. The branch guard and a bare `rex tree-diff` check the ref exists and otherwise fall back to `main`/`master`, so a user on `main` is no longer refused on their own default branch.
  - `rex tree-diff` no longer runs the repository's git hooks when it extracts a tree at a ref, so a failing or slow `post-checkout` hook can't break it.
  - When the baseline ref predates the PRD tree, `rex tree-diff`'s text output now says so instead of listing every item as added.
  - `sv pr-markdown` warns when either side of the diff has no PRD tree, instead of rendering an empty or whole-project Completed Work section. It no longer forces a local `main` as the base: without an explicit base branch it uses tree-diff's default (`origin/HEAD`, then `main`/`master`) and reports the base tree-diff actually used.
  - hench's slug-migration offer and the dashboard's migration route no longer bypass the branch guard. On a feature branch they show rex's refusal, naming the branch.
  - `rex ready --item` without a value, including the space-separated `--item <id>`, now refuses and names `--item=<id>`, as `rex log` and `rex export` already do.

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

- [#449](https://github.com/en-dash-consulting/n-dx/pull/449) [`ccad056`](https://github.com/en-dash-consulting/n-dx/commit/ccad05698ce562b0ae47b283a59854b299884f5c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add `GET /api/llm/catalog`, serving per-vendor model lists and the provider
  choices hench accepts (claude cli or api, codex cli only, google api, local
  api), so the dashboard's model picker no longer drifts from llm-client's
  catalog or hench's own provider rules.
  
  Cloud-vendor models come from llm-client's `TIER_MODELS`/`MODEL_COSTS`
  catalog; local models come from a live probe of the configured local server
  (empty list with a `reason` when unreachable, never an error). Provider
  choices come from a new `VENDOR_PROVIDERS` table in
  `packages/hench/src/cli/commands/provider-support.ts` — extracted from
  `cmdRun`'s ad hoc provider checks in `run.ts`, now table-driven and re-exported
  from hench's public API. Web cannot import hench at runtime, so
  `packages/web/src/server/hench-config-fields.ts` keeps a separately maintained
  copy of the same table; `tests/integration/cross-package-contracts.test.js`
  pins the two together.
  
  The dashboard's hench-config save path (`PUT /api/hench/config`, plus the
  adaptive apply/override routes) now rejects a `provider` value the active
  vendor does not support, naming the vendor and its allowed providers.
  
  No viewer changes — the picker UI and `MODEL_SUGGESTIONS` removal are a
  separate change.

- [#496](https://github.com/en-dash-consulting/n-dx/pull/496) [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Document that `vendorPid` is the cmd.exe wrapper's pid on Windows, and make the spawn tests assert liveness there instead of equality with the child's own pid.

- [#496](https://github.com/en-dash-consulting/n-dx/pull/496) [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `GET /api/live` and `GET /api/hench/runs/health` report `liveness`, `livenessReason` and `canEnd` for each running run, in every worktree of the repository, with a per-verdict summary (`counts.liveness` and `liveness`). The verdict follows hench's rules — host, then the recorded pid and heartbeat, then that worktree's lock files — and a run the dashboard still holds as a child process is `live`. `runs/health` now spans every worktree and tags each run with its `worktree`. The web server has one `isPidAlive`, counting EPERM as alive.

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
- Updated dependencies [[`0f927d1`](https://github.com/en-dash-consulting/n-dx/commit/0f927d1c8026fb17d997b2e6b83d017795f8898a), [`f958d86`](https://github.com/en-dash-consulting/n-dx/commit/f958d865e70b66761f7c619b2b471601cc5ebc50), [`66705e6`](https://github.com/en-dash-consulting/n-dx/commit/66705e69a1d66651644ef9a5f5ff684669ebf2e9), [`1bcd1e2`](https://github.com/en-dash-consulting/n-dx/commit/1bcd1e25c063cb34a6bba3615b55a7d25adc4fef), [`1bcd1e2`](https://github.com/en-dash-consulting/n-dx/commit/1bcd1e25c063cb34a6bba3615b55a7d25adc4fef), [`1bcd1e2`](https://github.com/en-dash-consulting/n-dx/commit/1bcd1e25c063cb34a6bba3615b55a7d25adc4fef), [`05a8115`](https://github.com/en-dash-consulting/n-dx/commit/05a811560a19baf95e69bc19a8c906dad2b3fea9), [`39c6d80`](https://github.com/en-dash-consulting/n-dx/commit/39c6d80441aba2c3dd71d94494b58bf42fc5a4a0), [`f31ece3`](https://github.com/en-dash-consulting/n-dx/commit/f31ece3356eeb3450f62e3ffcebde43852c61bd6), [`29c576a`](https://github.com/en-dash-consulting/n-dx/commit/29c576a196ed033d77a35a2dd87952ca6f32902f), [`39c6d80`](https://github.com/en-dash-consulting/n-dx/commit/39c6d80441aba2c3dd71d94494b58bf42fc5a4a0), [`d6a6c0c`](https://github.com/en-dash-consulting/n-dx/commit/d6a6c0c0d0f01674e58b8eddd9855909787b01fa), [`ccad056`](https://github.com/en-dash-consulting/n-dx/commit/ccad05698ce562b0ae47b283a59854b299884f5c), [`0e3623e`](https://github.com/en-dash-consulting/n-dx/commit/0e3623edbc25e417982a93db53aa7ae6b70fae2f), [`2b144b8`](https://github.com/en-dash-consulting/n-dx/commit/2b144b897262afc597ab9e964febb6cd6c7d9f91), [`2b144b8`](https://github.com/en-dash-consulting/n-dx/commit/2b144b897262afc597ab9e964febb6cd6c7d9f91), [`aa0ca02`](https://github.com/en-dash-consulting/n-dx/commit/aa0ca024713788ec46248f12df84e7390c64e2c7), [`1bcd1e2`](https://github.com/en-dash-consulting/n-dx/commit/1bcd1e25c063cb34a6bba3615b55a7d25adc4fef), [`f958d86`](https://github.com/en-dash-consulting/n-dx/commit/f958d865e70b66761f7c619b2b471601cc5ebc50), [`f958d86`](https://github.com/en-dash-consulting/n-dx/commit/f958d865e70b66761f7c619b2b471601cc5ebc50), [`f958d86`](https://github.com/en-dash-consulting/n-dx/commit/f958d865e70b66761f7c619b2b471601cc5ebc50), [`2b144b8`](https://github.com/en-dash-consulting/n-dx/commit/2b144b897262afc597ab9e964febb6cd6c7d9f91), [`d3c2169`](https://github.com/en-dash-consulting/n-dx/commit/d3c21692f2a8f7582a114fc69fba1c88a7a0205e), [`161da3d`](https://github.com/en-dash-consulting/n-dx/commit/161da3d04bb668f80ffe1a52c3be880cdeafbab1), [`161da3d`](https://github.com/en-dash-consulting/n-dx/commit/161da3d04bb668f80ffe1a52c3be880cdeafbab1), [`083fa1c`](https://github.com/en-dash-consulting/n-dx/commit/083fa1c22ebdf7d86de03ecc7c59f437ae9d1bab), [`f958d86`](https://github.com/en-dash-consulting/n-dx/commit/f958d865e70b66761f7c619b2b471601cc5ebc50), [`0bca3ea`](https://github.com/en-dash-consulting/n-dx/commit/0bca3ea0f0336ec4f317504fb518320c6ac6856d), [`03590e4`](https://github.com/en-dash-consulting/n-dx/commit/03590e4fa8069232774dce4e1d0fe460b969e530), [`66705e6`](https://github.com/en-dash-consulting/n-dx/commit/66705e69a1d66651644ef9a5f5ff684669ebf2e9), [`d6a6c0c`](https://github.com/en-dash-consulting/n-dx/commit/d6a6c0c0d0f01674e58b8eddd9855909787b01fa), [`ccad056`](https://github.com/en-dash-consulting/n-dx/commit/ccad05698ce562b0ae47b283a59854b299884f5c), [`cceceb5`](https://github.com/en-dash-consulting/n-dx/commit/cceceb563ba1650f4e70b9cbe63eec9bbd954e4d)]:
  - @n-dx/rex@0.8.0
  - @n-dx/llm-client@0.8.0

## 0.7.2

### Patch Changes

- [#422](https://github.com/en-dash-consulting/n-dx/pull/422) [`b7f8559`](https://github.com/en-dash-consulting/n-dx/commit/b7f8559c1ef4f38d5df9f042a65094b4e4136013) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Allow the rex MCP write tools hench's own prompts direct the agent to call.
  
  A run attaches its own rex MCP server (`--mcp-config … --strict-mcp-config`) and
  its brief directs the agent to `update_task_status`, `append_log` and `add_item`.
  Nothing granted those tools: `--allowed-tools` carried only `Bash(<cmd>:*)` plus
  the file tools, and `ndx init` deliberately auto-approves just rex's *read* tools,
  so a headless `claude -p` spawn had nobody to approve the rest. The agent was
  being pointed at tools the run had not allowed.
  
  Both failure shapes were seen in a consumer project. One run's agent, denied,
  hand-edited the task's `index.md` frontmatter and committed it — recording a
  completion outside hench's hold, which exists to apply it only after the test
  gate passes. Another was denied twice and ended its turn asking for permission;
  with `autoCommit: false` it never wrote `.hench-commit-msg.txt`, so the run
  failed with all of its work uncommitted.
  
  The three tools are now granted on every Claude CLI spawn — the work spawn, its
  retries, the adversarial review pass and the reviewer's background-wait resume
  all build their args through one function. Nothing else is granted, and the tool
  names are derived from the server name the run registers, so renaming the server
  cannot silently orphan the grant.
  
  Granting the write tools does not weaken the PRD: while a run holds a task's
  claim, rex records the agent's status request on the claim and hench applies it
  only once the test gate passes. Denying the tool added no safeguard — it pushed
  the agent into hand-editing the task file, which has none.

- [#420](https://github.com/en-dash-consulting/n-dx/pull/420) [`fd7cd17`](https://github.com/en-dash-consulting/n-dx/commit/fd7cd175680673d9e79798bd69501731590ac53b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Count the per-run MCP config as hench's own runtime state, not operator work.
  
  0.7.1 began writing `.hench/mcp/<runId>.json` for every Claude-vendor run but
  left it out of `HENCH_RUNTIME_GITIGNORE_ENTRIES`, the list the pre-run, loop and
  completion gates discount. In any project whose `.gitignore` did not already
  name `.hench/mcp/`, the file read back as the run's own uncommitted work: the
  completion was refused and the task reset to pending, and because the config is
  swept by age rather than at run end, the next run could be refused too.
  
  Workaround on 0.7.1: add `.hench/mcp/` to the project's `.gitignore`.

- [#422](https://github.com/en-dash-consulting/n-dx/pull/422) [`b7f8559`](https://github.com/en-dash-consulting/n-dx/commit/b7f8559c1ef4f38d5df9f042a65094b4e4136013) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Count review repairs as uncommitted work unless a commit will really follow.
  
  The completion gate excluded `review.repairedFiles` on the promise that a later
  step of the run commits them — `commitReviewRepairsIfNeeded` on `autoCommit`, or
  the commit prompt's `stageReviewRepairs` otherwise. But that prompt returns early
  when `.hench-commit-msg.txt` is missing or empty, so with `autoCommit: false` and
  no message file nothing committed the repairs. The staged-index exclusion beside
  it was already conditioned on a non-empty message file; this one was not.
  
  It mattered more than the index does. A "repair" is every path the review pass
  changed, so it covers files the agent created and the reviewer then edited — in
  one consumer run that was the entire feature, a new module and its test. The
  refusal named only `package.json` and `package-lock.json`, and its "commit exactly
  these paths" commands would have left both new files behind. With nothing else
  dirty the same discount made the tree look clean, and the task reached `completed`
  with its whole diff still untracked.
  
  Repairs are now excluded only when `autoCommit` is on or a non-empty commit message
  file exists — the same condition as the staged index. When neither holds, they are
  named in the refusal and in its recovery commands along with everything else.
- Updated dependencies []:
  - @n-dx/llm-client@0.7.2
  - @n-dx/rex@0.7.2

## 0.7.1

### Patch Changes

- [#390](https://github.com/en-dash-consulting/n-dx/pull/390) [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396) Thanks [@endash-shal](https://github.com/endash-shal)! - Report cache tokens in the run summary, which understated input ~65,000x.
  
  `formatTokenReport` printed only `tokens_in` and `tokens_out`. `tokens_in`
  counts *uncached* input, so on a cached run it is a rounding error against the
  real figure: a measured 83-turn run reported 534 there while reading 34.1M
  tokens from cache and writing 876K — a summary that made a ~$24 run look free.
  
  The counts were always correct on the run record, and `rex usage`, `hench show`
  and the dashboard already read them; only this summary dropped them. It now
  appends `cache_write` and `cache_read` after `tokens_out` (appended, not
  interleaved, so line offsets stay stable for anything parsing the block), labels
  the headline `(uncached)`, and widens the shared field to the largest value. A
  run with no cache activity renders byte-identically to before.
  
  Also: `getTokenAvailability` no longer reports a run whose only spend was cache
  reads as "no data", and `hench show`'s separate Cache line is removed as
  redundant — its absence from the `ndx work` summary is how the two diverged.

- [#390](https://github.com/en-dash-consulting/n-dx/pull/390) [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396) Thanks [@endash-shal](https://github.com/endash-shal)! - Check the sourcevision primer's fingerprint before trusting it, and seed hench orientation with it.
  
  `ndx work` preferred `.sourcevision/PRIMER.md` over CONTEXT.md whenever the file existed, with no freshness check — so a primer left behind by an earlier analysis was served to every task as current. It is now used only when the fingerprint it was stamped with matches the current `manifest.json`; a stale, unstamped, or empty primer falls back to CONTEXT.md.
  
  hench's orientation session now starts from that same primer instead of rediscovering the repo layout with an LLM, and asks the session to confirm and correct it rather than explore from zero. A primer that fails the fingerprint check is ignored, so orientation never inherits a stale description.
  
  hench's warm-parent session cache now keys on the same fingerprint as the primer check. Before, hench joined the manifest fields with a NUL byte where sourcevision used a space, so its `sourcevisionFingerprint` and sourcevision's `primerFingerprint` could never agree; `tests/integration/primer-fingerprint-contract.test.js` now holds the implementations in agreement. Existing `.hench/session-cache.json` entries re-orient after upgrading, and once more after the first analysis that stamps the primer's content fingerprint.

- [#393](https://github.com/en-dash-consulting/n-dx/pull/393) [`0415d3e`](https://github.com/en-dash-consulting/n-dx/commit/0415d3e2232787f9277de56c0e25e2c1b9959df6) Thanks [@endash-shal](https://github.com/endash-shal)! - A claim takeover in a linked worktree now reaches the Sessions tray when the run file is saved, not on the next poll.
  
  `GET /api/worktrees` now watches every non-served worktree's `.hench/runs/` itself — previously only the Runs view registered those watchers, so with the tray open and the Runs view never visited, a takeover waited up to 15s. A runs-directory change also drops the worktrees answer cache, so the tray's refetch is not served a pre-change answer. On the hench side, a takeover observed before the run loop attached its listener is now stamped on the run too.

- [#393](https://github.com/en-dash-consulting/n-dx/pull/393) [`0415d3e`](https://github.com/en-dash-consulting/n-dx/commit/0415d3e2232787f9277de56c0e25e2c1b9959df6) Thanks [@endash-shal](https://github.com/endash-shal)! - A run whose task another worktree takes over mid-run now says so in the dashboard's Sessions tray.
  
  Since claims began being renewed for the length of a run, a refused renewal meant the task quietly left the run's held set: the run carried on by design, and nothing anywhere recorded that the task was no longer its to finish. The renewal now emits the takeover, the run loop stamps it on the run record as an additive `claimLost` entry and saves immediately, and the Sessions tray renders "claim taken over by <worktree>" beside that run. Run records written without the field load unchanged.

- [#392](https://github.com/en-dash-consulting/n-dx/pull/392) [`ee16578`](https://github.com/en-dash-consulting/n-dx/commit/ee165780ecdc34ad0349ab7028875f04bff769e0) Thanks [@endash-shal](https://github.com/endash-shal)! - A refused completion no longer hands the task back to other worktrees, and claims can now be inspected and freed from the CLI.
  
  When the uncommitted-work gate refuses to mark a task complete, the run's cross-worktree claim is held instead of released: the work is real and it is in that worktree, so freeing the task invited a second worktree to redo it. A held claim records why it is held, survives its holder's exit (an ordinary claim dies with its pid), and does not expire — it ends only when someone deals with the work: `ndx claim release <id>`, `release --all` from the worktree that left the work, `release --force`, or a fresh claim from that worktree (a re-run there clears the hold). Another worktree passes the task over; `hench run` and the dashboard's Execute, asked for it explicitly, say the task is held, that the hold does not expire, and how to clear it, rather than "is being worked on". Ordinary claims keep their existing lease-and-pid liveness exactly as before.
  
  New `ndx claim` (`rex claim`): `list` shows every live claim with task title, worktree, holder liveness, state and expiry (a held claim reads `expires: never — held until released`); `release <taskId>` frees one — from whichever worktree the operator is standing in when the claim is held or its holder is dead — refusing while the holder is alive unless `--force`; `release --all` frees this worktree's held and dead-holder claims, keeping any a live run is still working unless `--force`. `--format=json` throughout.

- [#389](https://github.com/en-dash-consulting/n-dx/pull/389) [`a746332`](https://github.com/en-dash-consulting/n-dx/commit/a746332b35978c1023e65cf6530a295eccb02f8a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `--review` runs park their unanswered findings instead of dropping them
  
  An adversarial review inside `ndx work --auto`/`--loop` offered its should-fix
  findings to a capture prompt with nobody at it, then recorded them as `dropped`
  — a decision word for a decision nobody made. The findings existed only in
  terminal scrollback, and the review record on disk gave nothing downstream a way
  to find them.
  
  The run now derives each finding's fate from what the pass actually did (a
  repair in the tree, an item id in the PRD, or a `not-worth-fixing` verdict
  carrying its own reasoning) and parks everything else as `deferred`, rewriting
  the review report so the conclusion outlives the terminal. The end-of-run
  summary names the deferred count and the record path, and `hench review pending
  <run-id>` lists each parked finding with an id, its severity, verdict and
  failure scenario — ready to hand to `/ndx-adversarial-review` for capture.
  
  Attended runs park them the same way. The reviewer is a headless session that
  cannot receive the operator's selection, so it reports `should-fix` and
  `out-of-scope` findings without capturing them, and the run queues them for
  `hench review pending`.

- [#388](https://github.com/en-dash-consulting/n-dx/pull/388) [`92524ac`](https://github.com/en-dash-consulting/n-dx/commit/92524acfe7057a4ba8cdefdf74f8c88a7806a37b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Hench's completion commit no longer aborts when a PRD staging candidate is gitignored in the project. Candidates are now filtered through `git check-ignore` and skipped rather than passed to `git add`, which previously errored and left the whole completion commit unstaged.

- [#388](https://github.com/en-dash-consulting/n-dx/pull/388) [`92524ac`](https://github.com/en-dash-consulting/n-dx/commit/92524acfe7057a4ba8cdefdf74f8c88a7806a37b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - CLI-provider runs are told to run validation in the foreground. The agent had been backgrounding a long validate command and then ending its turn to wait for a notification — a habit that works in an interactive session, where something resumes it, and silently ends a hench run, where nothing does. The turn ended before the agent's commit step, so the completion gate refused the task for its own uncommitted work and reset it: three of three runs in one session, each finished by hand. The system prompt now carries a foreground invariant for CLI runs, alongside the existing plan-mode one, and says that the suite is run again after the agent finishes so there is no reason to double-check it. The instruction alone does not enforce this; on Claude CLI runs, hench now also detects a session that ends waiting on a background command and resumes it once so the run can finish.

- [#413](https://github.com/en-dash-consulting/n-dx/pull/413) [`fdb8376`](https://github.com/en-dash-consulting/n-dx/commit/fdb8376fa554f7ef92c65e3819def5dbbf74e933) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A hench run no longer leaves its task `completed` when the full test gate fails. The agent still marks its own task completed, but while the run holds the task's claim, rex records that request on the claim instead of writing it, for rex MCP (Claude CLI, Codex CLI, or the dashboard's HTTP server), `rex update`, and the API loop's `rex_update_status` alike. The agent's `git add -A && git commit` therefore cannot carry the status into the work commit. hench applies the completion, with the agent's resolution type and detail, once the gate passes — in its own record commit on `autoCommit`, or before the commit prompt otherwise. When the gate fails, the task stays not completed and the resolution is kept on the run record (`completionHold`) and in the execution log for the retry. Review repairs from a failed gate are committed as their own commit on `autoCommit`, and named as left uncommitted otherwise. Inside the run, the agent's own MCP server can no longer take over or release the run's claim, so it cannot drop the hold (`rex claim release --force` still can). Outside a hench run, MCP and the rex CLI behave as before. The hold is recorded by rex, so it engages only where the agent's rex includes this change. A Claude CLI run launched through `ndx` pins the agent's rex MCP server to the run's own build; the agent's shell `rex`, a Codex run's MCP server, and a Claude run that cannot pin (a standalone `hench run`) still use the `n-dx` on PATH. The API loop's `rex_update_status` runs inside hench, so it always holds.
  
  A failed gate's record now names the failing test. `testGate.failureDigest`, which is also printed and copied to `diagnostics.testGateFailureDigest`, holds the FAIL lines, the first assertion blocks and the per-suite summary, extracted from the whole output so that a long stderr stream from passing suites cannot push them out.
  
  The timeout already killed the whole test process tree (llm-client `exec`'s tree kill). A timed-out gate now reports when the kill took effect ("the whole process tree was gone 0.4s after the kill began"). When hench itself reached the deadline late, the delay is reported as a stall of this process rather than charged to the kill. A signal from outside hench and runaway output are no longer reported as timeouts. The gate's output ceiling rises from 5 MB to 32 MB, so a large suite's failure summary is not cut off.

- [#391](https://github.com/en-dash-consulting/n-dx/pull/391) [`bb4f829`](https://github.com/en-dash-consulting/n-dx/commit/bb4f829b0d676024fce715ee5da4db0ed2a429b5) Thanks [@endash-shal](https://github.com/endash-shal)! - An invalid `.hench/config.json` no longer bricks `ndx work`, and the dashboard can no longer write one.
  
  - hench's schema now fills a partial `retry` group with per-field defaults (sourced from `DEFAULT_RETRY_CONFIG`), so a config carrying only `retry.maxRetries` loads instead of failing with `NDX_CLI_INVALID_CONFIGURATION`.
  - `hench run` loads config leniently: an invalid top-level setting is replaced with its default and reported as a warning naming it, instead of refusing the whole run. Salvage works per top-level key, so one bad field inside a group (say `retry.maxDelayMs`) resets that whole group (`retry`). A file that is not valid JSON still fails as before; a document that fails validation and cannot be salvaged (a non-object document, for example) now names the offending fields instead of a generic "corrupted" message.
  - Every dashboard write path (`PUT /api/hench/config`, adaptive apply/override, workflow suggestion apply, template apply) completes a partially-written nested group from `CONFIG_GROUP_DEFAULTS` before serializing, so a single `retry.*` edit can never leave a one-member group on disk. The mirror between web's group defaults and hench's config defaults is pinned by `tests/e2e/hench-config-gate-contract.test.js`.

- [#406](https://github.com/en-dash-consulting/n-dx/pull/406) [`8040ca0`](https://github.com/en-dash-consulting/n-dx/commit/8040ca0b8d04c21e4c8857fc95ccd5f54c327fd7) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add `hench.promptCache` to disable Anthropic `cache_control` breakpoints
  
  The API loop's new `cache_control` breakpoints are sent on every request, so a
  `claude.api_endpoint` pointing at a gateway or proxy that rejects the field
  (some OpenAI-to-Anthropic shims, some enterprise gateways, Bedrock's legacy
  InvokeModel path for models without caching) would fail every run's first turn
  with a 400 without a way to turn the markers off.
  
  `hench.promptCache` (boolean, default `true`) is the escape hatch. When set
  to `false`, the API loop sends the request as it looked before prompt caching
  was added: `system` as a plain string, tools and messages untouched, zero
  `cache_control` markers anywhere. `ndx config hench.promptCache false`
  persists it to `.hench/config.json`.

- [#406](https://github.com/en-dash-consulting/n-dx/pull/406) [`8040ca0`](https://github.com/en-dash-consulting/n-dx/commit/8040ca0b8d04c21e4c8857fc95ccd5f54c327fd7) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add `hench.promptCacheTtl` to opt in to Anthropic's 1-hour cache TTL
  
  Both `cache_control` breakpoints in the Anthropic API loop used the
  5-minute TTL unconditionally. Anthropic measures the TTL from the start of
  the request that wrote or read the entry, so a turn whose tool call runs
  long (a slow test gate, for example) leaves the next request outside that
  5-minute window: the conversation prefix is re-written at the 1.25x-input
  rate instead of read at 0.1x.
  
  `hench.promptCacheTtl` (`"5m"` | `"1h"`, default `"5m"`) lets both
  breakpoints move to the 1-hour TTL. It is opt-in: a 1-hour write costs 2x
  input rather than 1.25x, so it only pays off when the gap between turns
  regularly falls between 5 and 60 minutes. Cost estimates price every write
  at 1.25x regardless of TTL — see the caveat above `MODEL_COSTS` in
  llm-client's `config.ts` — so enabling `"1h"` under-reports
  estimated spend by that difference. `ndx config hench.promptCacheTtl 1h`
  persists it to `.hench/config.json`.

- [#406](https://github.com/en-dash-consulting/n-dx/pull/406) [`8040ca0`](https://github.com/en-dash-consulting/n-dx/commit/8040ca0b8d04c21e4c8857fc95ccd5f54c327fd7) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Make the context prune's retention and transcript limits configurable
  
  The summarizing prune in the API loops keeps the most recent turn-pairs
  verbatim and shows its summarizer a capped excerpt of each dropped message.
  Together those bound how much of a run the agent can still read and how much of
  it can reach the summary, so both are tunable rather than hard-coded.
  
  `ConversationPruner` takes the limits as constructor options, and all three API
  loops resolve them from the new `hench.prune` config group:
  `prune.triggerPairs` (default 20), `prune.retainPairs` (default 10) and
  `prune.transcriptMessageChars` (default 2,000). At the pair defaults a prune
  fires roughly once every ten turns, which keeps the cached prefix stable between
  prunes. Validation refuses a retention at or above the trigger, and either below
  2, naming both keys.
  
  The 2,000-character per-message excerpt matches the size at which hench
  truncates a tool result for the run record, so a result the run recorded in
  full reaches the summarizer in full. The overall transcript is capped at 40,000
  characters; since roughly half of a dropped span's messages are tool results at
  the cap, a typical span lands well under it and is not cut from the end.
  
  The pruner also clamps its own limits rather than trusting the schema, because
  `loadConfig` merges `.n-dx.json`'s `hench` section after validation — so a
  `hench.prune` override in that file reaches the agent loop unchecked. An
  out-of-range value falls back to the default, and a retention at or above the
  trigger falls back to one pair below it and says so in the run log, instead of
  ending the run.
  
  The group is CLI- and file-only for now (`ndx config hench.prune.retainPairs
  15`). Exposing it in the dashboard first needs a config-aware write gate:
  `retainPairs` is only valid relative to `triggerPairs`, and the dashboard's
  gate validates one field at a time.

- [#408](https://github.com/en-dash-consulting/n-dx/pull/408) [`d50fce8`](https://github.com/en-dash-consulting/n-dx/commit/d50fce83b1ba7709b047cb41f998c3250dda0655) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Claude CLI runs now finish their session when the agent ends it waiting on a background command. This closes the gap left by the foreground instruction added to the system prompt in this release: it told the agent to run validation in the foreground, but it was prompt text only, and nothing enforced it. Bash's `run_in_background` is a parameter of an allowed tool, so a run could still background the suite, call `ScheduleWakeup` or `Monitor`, and end its turn waiting for a notification that never reaches a non-interactive session. The work was then left uncommitted and the completion gate reset the task, even though the test gate had passed.
  
  hench now spots a backgrounded Bash call, `ScheduleWakeup` or `Monitor` in the session's stream. If the session ends that way with its work uncommitted, hench resumes it once with a message telling it to rerun the command in the foreground and finish. If it ends the same way a second time, the run fails with a message naming the cause, and hench does not spawn it again. The run record's new `backgroundResume` field names the call that triggered the resume. The adversarial reviewer gets the same treatment: a reviewer that ends waiting without writing its report, including one that inherited the wait from the work session it resumed, is resumed once to write the report from what it has. Both resumes apply to Claude CLI runs only. Detection and the permission to resume belong to the vendor adapter, and Codex runs are unchanged: `codex exec` has no known background tool, and a shell command backgrounded with `&` is not detected.

- [#405](https://github.com/en-dash-consulting/n-dx/pull/405) [`9369d40`](https://github.com/en-dash-consulting/n-dx/commit/9369d409ceec8e9fe3834adb5614a086cb2e6c23) Thanks [@endash-shal](https://github.com/endash-shal)! - The uncommitted-work refusal's claim hold survives a claim that is already gone
  
  When the completion gate refuses a task because its work is uncommitted,
  hench holds the cross-worktree claim so no other worktree redoes the work.
  But on the CLI provider the spawned agent could release the claim first: its
  own `update_task_status` (completed) through the rex MCP server released the
  claim for every completing status — so by refusal time the claim was already
  gone, the hold silently found nothing to hold, and the task went straight back
  on the market (observed live: run 01c990df, 2026-09-23). Inside a run the
  agent's completion write is now recorded on the claim instead of releasing it,
  so the normal path keeps the claim; as a fallback for a claim lost any other
  way (an agent whose `rex` predates this release, for one), `TaskClaims.hold`
  now re-asserts the claim when the store no longer carries it — safe, because the uncommitted
  work is in this worktree — and leaves a claim another worktree took meanwhile
  untouched. A hold that cannot stick is reported instead of passing silently,
  and integration tests now drive `finalizeRun`'s refusal path against a real
  claims store, including the mid-run-release scenario.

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

- [#416](https://github.com/en-dash-consulting/n-dx/pull/416) [`e70e787`](https://github.com/en-dash-consulting/n-dx/commit/e70e787b40ada9ecaf17069b7e4f11246ebb235f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Offer to migrate a non-conformant PRD tree at the gate, and stop rather than continue
  
  A tree whose slug-rule marker names another rule, or whose paths do not match the
  running rule, used to dead-end a run with a refusal and an instruction to go and
  run `rex migrate-slugs` by hand. `ndx work` and the dashboard's Execute now close
  that loop — and stop there.
  
  Stopping is the point. On a non-conformant tree `migrate-slugs` is not a no-op: it
  rewrites every path that does not match the running rule, which can be the whole
  tree. The command exists to perform that rename deliberately, in one reviewable
  commit, instead of letting the next ordinary save produce a surprise mass diff.
  Running it inside a task run and carrying on would turn it straight back into that
  surprise diff, with the rename landing in whatever commit the task makes next under
  a message about something else — the 2026-09-17 incident (a pull request merging
  1,570 re-slugged files through green CI) with the human step deleted rather than
  automated. So the migration gets its own commit, and the operator reviews it and
  starts the run again.
  
  - **CLI.** An interactive `ndx work` prints the paths the migration would rename
    and asks. Accepting spawns `rex migrate-slugs`, reports what changed, and exits
    without executing the task. Declining rethrows the refusal unchanged.
  - **Autonomous runs are never offered it.** `--auto`, `--loop`, `--epic-by-epic`,
    `--yes`, a non-terminal stdin and CI all refuse exactly as before, and the
    message now names which of those withheld the offer instead of the run silently
    behaving differently from an interactive one. `--dry-run` is never offered it
    either, even on a terminal: a dry run promises not to touch the working tree.
  - **Dashboard.** The 412 from Execute now carries `migratable`, and Start Task
    offers a "Migrate the PRD tree" button under a refusal a migration would fix.
    Accepting sends a second explicit `{ migrateSlugs: true }` request — consent is
    carried by the request rather than inferred, since the server has no session —
    which migrates and returns without starting the task.
  - **A tree on a newer rule gets no offer at all**, in either surface.
    `TreeConformanceRefusal` gained a `migratable` flag computed from the same
    direction rule `assertSlugRuleAdoptable` enforces, so a gate cannot offer a
    migration the command would refuse.
  
  The store-level write guard is unchanged and still refuses from inside the PRD
  lock, which is where it has to stay: `migrate-slugs` needs that same lock, so
  recovering there would deadlock.

- [#395](https://github.com/en-dash-consulting/n-dx/pull/395) [`a136bbc`](https://github.com/en-dash-consulting/n-dx/commit/a136bbc4f21719624f96d98bb82420c8fce9b649) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Preserve unknown `tree-meta.json` keys, and check a PRD tree that carries no slug-rule marker before writing it.
  
  Two changes to the same fault. A rex MCP server running a build older than the
  `slugRule` field saved the PRD and rewrote `.rex/tree-meta.json` from a type
  that had no such field, erasing the marker. No path moved and no item changed —
  the two builds shared a slug rule — but the write guard was silently disarmed
  for whoever wrote next.
  
  - **Every `tree-meta.json` write now reads the file first and carries forward
    keys it does not recognise.** This cannot repair a sidecar an older build has
    already stripped; it stops the next such loss, between this version and the
    ones after it.
  - **A tree with no marker is no longer adopted *silently*.** It is still
    adopted when every path already matches the running slug rule — the save
    records the marker and prints a one-line notice naming `rex migrate-slugs` as
    the way to verify, and `rex validate` reports the same thing as a warning
    rather than an error. What changed is that adoption is now visible, and that
    it is conditional: an unmarked tree with a path this build did not write is
    refused outright, by the store guard, `rex validate`, the `ndx work` pre-run
    gate and the dashboard's Execute gate, all saying `slug rule marker missing;
    run rex migrate-slugs`.
  
  Absence covers two states — a tree older than the guard, and one whose sidecar
  a build older than the field rewrote without the marker — and nothing on disk
  separates them. The path scan is not a perfect tiebreak either: it can only
  recognise a rule this build can reproduce, so a tree re-slugged by a *future*
  build would scan clean. That hazard is not yet reachable, because there is no
  such rule to have written one; whoever adds one moves the guard back to a
  refusal in the same commit.
  
  `rex migrate-slugs` remains the way to re-derive every path rather than trust
  the scan, and it now reports `slugRuleRecorded` in its JSON output — on an
  already-conformant tree it renames nothing, so the counts alone read as
  "nothing happened" when it was the run that recorded the marker.
  
  **Upgrading costs nothing on a conformant repository.** The marker is new in
  this release, so every existing tree arrives without one; those written by 0.5.2
  and later already follow the current rule and are adopted on their next save. A
  tree predating that carries paths from a superseded rule (0.5.1 suffixed every
  slug with `-{id6}`; the current rule first shipped in 0.5.2), and its writes are
  refused until `rex migrate-slugs` is run — `rex validate` already reported those
  paths before this release, but nothing stopped a write from re-slugging them. A new project
  is unaffected: an empty tree has nothing a marker could be wrong about, so a
  first save proceeds and records one.

- [#412](https://github.com/en-dash-consulting/n-dx/pull/412) [`87c0af9`](https://github.com/en-dash-consulting/n-dx/commit/87c0af99fd7f9bdc4f563d74f323166307bb3e26) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Stamp the primer with a content fingerprint, so an analysis that changed nothing
  stops invalidating it.
  
  `.sourcevision/PRIMER.md` is the distilled startup context `ndx work` feeds every
  task. It was stamped with a hash of `analyzedAt` and `gitSha` — but every
  `sourcevision analyze` rewrites `analyzedAt`, so the stamp went stale on *every*
  run. A run that makes no LLM call (no vendor reachable, a CI runner, `ndx ci`, a
  provider outage) cannot re-distil and cannot re-stamp, so from that point on both
  readers rejected a primer that was still perfectly accurate: `ndx work` silently
  fell back to the full CONTEXT.md and orientation re-explored from scratch. Two
  cheaper losses came with it — an LLM-enabled analyse never hit the primer cache,
  so it bought a `context.distill` call on every run, and hench's warm-parent
  session cache, keyed on the same value, was thrown away by every re-analysis of
  an unchanged tree.
  
  `sourcevision analyze` now computes `analysisFingerprint` from `gitSha` and the
  CONTEXT.md it just wrote — the primer's actual input, with no timestamp in it —
  and publishes it in `manifest.json`. Two analyses that found the same thing
  produce the same value; a changed tree produces a different one and the primer is
  correctly rejected until re-distilled.
  
  Consumers now *read* that field rather than recomputing the hash, so the current
  path has one producer and no copies to hold in agreement. A manifest written
  before the field falls back to the old `analyzedAt + gitSha` hash, so an existing
  manifest and the primer beside it keep matching until the next analysis re-stamps
  both — that fallback is still implemented in all three tiers, and the cross-tier
  contract test still holds those three copies in agreement.

- [#390](https://github.com/en-dash-consulting/n-dx/pull/390) [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396) Thanks [@endash-shal](https://github.com/endash-shal)! - Cache the Anthropic API agent loop's stable prompt prefix.
  
  The API-mode turn loop re-sent the system prompt, every tool definition and the
  whole conversation at full input price on every turn. It now places two ephemeral
  `cache_control` breakpoints per request: one on the system block, which covers
  the tool definitions because tools precede system in Anthropic's cacheable
  prefix, and one on the trailing conversation boundary, which moves forward each
  turn so the next request extends the cached prefix instead of re-sending it.
  `cache_creation_input_tokens` / `cache_read_input_tokens` were already parsed and
  aggregated, so `ndx usage` and `hench show` start reporting cache activity with
  no further change. The CLI, Gemini and OpenAI-compatible paths are untouched.

- [#390](https://github.com/en-dash-consulting/n-dx/pull/390) [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396) Thanks [@endash-shal](https://github.com/endash-shal)! - Count what context compaction costs, instead of discarding it.
  
  `createContextSummarizer` destructured only `text` from the completion and threw
  `tokenUsage` away. Every prune ships up to 40,000 characters of transcript to the
  light-tier model and gets a summary back, so on a long run that spend was real
  and entirely unrecorded: `hench show`, the run summary, `rex usage`, the
  dashboard and `get_token_usage` all under-reported any run that pruned, and with
  `llm.vendor=local` the same loaded model did the extra work with no trace at all.
  
  `PruneSummarizer` now returns `{ text, tokenUsage?, model? }`, `PruneOutcome`
  carries `summaryUsage` / `summaryModel`, and all three API loops fold it into the
  run via `recordPruneUsage`. The turn is attributed to the light-tier model
  `context.summarize` resolved to, not the run's primary model, so the per-turn
  breakdown prices it at the tier that actually ran. Usage is reported even when
  the summary text was unusable and the prune degraded to a plain drop — the
  summary was discarded, the tokens were not. A summarizer that reports no usage
  leaves the totals, including the cache fields, untouched.
  
  The pruner stays vendor-neutral: it reports what the summary cost and the loop
  decides what to do with it.

- [#390](https://github.com/en-dash-consulting/n-dx/pull/390) [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396) Thanks [@endash-shal](https://github.com/endash-shal)! - Prune the agent conversation by summarizing instead of dropping the oldest turns.
  
  All three API agent loops (Anthropic, Gemini, LM Studio) spliced from the front of
  the message array once the conversation crossed 20 turn-pairs, which dropped two
  messages every turn from then on. That changed the prompt prefix on every request,
  so the `cache_control` breakpoints never got a cache read, and it discarded the
  run's only record of which files were touched and which commands failed.
  
  Pruning now cuts back to 10 turn-pairs (by default) in one batch and replaces the
  dropped span with a summary, placed after a head that is never rewritten —
  so the cached prefix stays byte-identical between prunes and a prune fires roughly
  once every ten turns rather than every turn. The summary routes through the
  `context.summarize` task class (light tier by default), and a summarization failure
  degrades to the previous drop behavior rather than failing the run. The retained
  tail is also now cut on an assistant turn, so a prune can no longer orphan a tool
  result from the call it answers.
  
  On the local and Gemini loops the summary is preceded by an assistant/model bridge
  turn, so the conversation keeps alternating roles: an OpenAI-compatible server
  renders it through the loaded model's chat template, and Mistral-Instruct, Gemma
  and Llama-2-chat raise "Conversation roles must alternate" on two consecutive user
  turns. The Anthropic loop inserts a single user message.

- [#404](https://github.com/en-dash-consulting/n-dx/pull/404) [`5866f4e`](https://github.com/en-dash-consulting/n-dx/commit/5866f4eddf660fb4d254dd9a6e66e1fbc4aae7d7) Thanks [@endash-shal](https://github.com/endash-shal)! - A completed task stays completed when only its PRD record commit fails
  
  When a run's work had landed and validated but the follow-up completion
  metadata ("record") commit was rejected — a hook, a lock, a signing failure —
  hench marked the run failed and withdrew the completion, resetting the task
  to pending. The withdrawal responded to "I cannot commit PRD state" by
  writing more PRD state through the very path that just failed, leaving the
  tree dirtier than the failure did, and handing a genuinely finished task to
  the next run to redo.
  
  Now the run and the task both stay completed. Nothing is withdrawn, the
  cross-worktree claim lapses through the run's normal release, and the run
  record carries `recordCommitPending: { paths, error }` — the exact
  project-relative paths the record commit tried to stage. The CLI prints
  "Work committed; record not committed" with `git add`/`git commit` commands
  scoped to those paths, so landing the record by hand cannot sweep anything
  else. A genuine
  task failure fails the run exactly as before.

- [#384](https://github.com/en-dash-consulting/n-dx/pull/384) [`95fe231`](https://github.com/en-dash-consulting/n-dx/commit/95fe2311fafc93a7f6aaa76bcdf44b99ff9f03cb) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work` and the dashboard's Execute now refuse to start against a PRD tree written under a different slug rule, instead of discovering it at the completion write.
  
  An autonomous run writes the PRD when it finishes its task, so a run started with a mismatched build does not fail — it succeeds, and carries a whole-tree re-slug into whatever branch is open under a "task completed" commit. The store's write guard refuses that write, but only after the run has claimed the task, spent its tokens and edited the code.
  
  Both surfaces now ask the question first, through rex's new `checkTreeConformance`: the CLI refuses before taking a claim or writing anything (including on `--dry-run`, so a preview cannot report that the real run would have been fine), and `POST /api/hench/execute` answers 412 with the same message, which the viewer already surfaces on the run card. Unlike the write-time guard, a tree whose marker agrees is still path-scanned, so one whose paths were disturbed is refused too. There is no override flag: the fix is `rex migrate-slugs`, or upgrading rex when the tree was written by a newer rule. An interactive `ndx work` or the dashboard can offer to run the migration for you and then stop without executing the task.

- [#389](https://github.com/en-dash-consulting/n-dx/pull/389) [`a746332`](https://github.com/en-dash-consulting/n-dx/commit/a746332b35978c1023e65cf6530a295eccb02f8a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Adversarial-review findings now carry an optional `disposition` (`fixed | dropped | offered | deferred`) and `reason`, derived by the run from what the review pass actually did — `fixed` for a repair in the tree, `offered` for a finding captured as a PRD item, `dropped` for a `not-worth-fixing` verdict, and `deferred` for anything left undecided — so an unhandled finding can be found downstream instead of surviving only in terminal scrollback. Records written before this field existed still load unchanged.

- [#388](https://github.com/en-dash-consulting/n-dx/pull/388) [`92524ac`](https://github.com/en-dash-consulting/n-dx/commit/92524acfe7057a4ba8cdefdf74f8c88a7806a37b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The failed-run rollback prompt now offers only hench's own PRD writes, reverts only those, and defaults to reverting them. It used to offer the whole dirty working tree as one choice (`Revert N uncommitted file(s)? [y/N]`), so the agent's source edits and hench's status writes stood or fell together, and a bare Enter left the status writes in place — which was the actual damage. The prompt now lists the dirty PRD paths as hench's status writes from this run, reports everything else as the operator's own work it will leave alone, and defaults to Yes: a bare Enter reverts those paths and restores the pre-run PRD state, and an explicit `n`/`no` keeps them. The revert is scoped to the PRD paths in both directions: tracked changes outside them are untouched, and only agent-created untracked files inside them are removed. Rejecting a run under `--review` still reverts the whole working tree, which is the one case where discarding the agent's diff is the point.

- [#388](https://github.com/en-dash-consulting/n-dx/pull/388) [`92524ac`](https://github.com/en-dash-consulting/n-dx/commit/92524acfe7057a4ba8cdefdf74f8c88a7806a37b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Fix the end-of-run summary reporting "Status: failed" beside "Summary: Task complete" when only the PRD bookkeeping (record) commit failed to land after the task's own work succeeded. The summary now names every commit the run produced and renders one of three consistent outcomes: the work failed, the work succeeded and the record was committed, or the work succeeded and the record is still uncommitted. "Changes: none" is no longer printed when commits actually landed, nor when the run left files uncommitted in the working tree — the summary names how many paths are outstanding, so it can no longer read "Changes: none" directly beneath a refusal listing them.

- [#404](https://github.com/en-dash-consulting/n-dx/pull/404) [`5866f4e`](https://github.com/en-dash-consulting/n-dx/commit/5866f4eddf660fb4d254dd9a6e66e1fbc4aae7d7) Thanks [@endash-shal](https://github.com/endash-shal)! - Hench's completion and `--reset-deferred` commits stage the PRD files the save actually touched, not the whole tree
  
  Staging `.rex/prd_tree/` wholesale once swept a 1,378-file in-flight rename
  into a "task completed" commit. The serializer always knew exactly which files
  each save wrote and deleted; that list now crosses the package boundary.
  
  - `@n-dx/rex` — every folder-tree save records the paths it wrote and
    deleted (`SerializeResult.writtenPaths`/`deletedPaths`; files
    skipped as unchanged are not listed, and a removed directory is reported as
    the files inside it). Both local stores accumulate the lists across saves
    and expose them, relative to the project directory, through the new
    `takeSaveFileReport(store)`, which drains
    the accumulator — a caller that saves several times between commit points
    (`--reset-deferred` saves once per task) gets the union, not the last save.
  - `@n-dx/hench` — the completion-metadata commit and the `--reset-deferred`
    commit build their `git add` list and commit pathspec from that report plus
    the `tree-meta.json` sidecar. An operator's unrelated dirty file under
    `.rex/prd_tree/` is no longer staged or committed by either; it stays dirty
    in the working tree for the operator to own. A deleted file is staged only
    when git tracks it, and a written file only while it still exists, so the
    staging loop cannot abort on a missing path. Stores that do not report
    saves keep the previous wholesale staging.

- [#405](https://github.com/en-dash-consulting/n-dx/pull/405) [`9369d40`](https://github.com/en-dash-consulting/n-dx/commit/9369d409ceec8e9fe3834adb5614a086cb2e6c23) Thanks [@endash-shal](https://github.com/endash-shal)! - Refusals suggest only validated, path-scoped git commands
  
  The uncommitted-work refusal, the loop refusal, and the `--reset-deferred`
  skip message told the operator to "commit these paths" without saying how —
  and any broad command they might reach for (`git add -A`, an unscoped
  `git commit` or `git stash`) is exactly how an unrelated in-flight change
  gets swept into a hench commit. Each message now prints commands scoped with
  `--` to precisely the listed paths: `git add` for the paths still on disk,
  `git rm --cached` for ones that were deleted (checked at print time), a
  scoped `git commit`, and a scoped `git stash push` as the set-aside
  alternative. The commands carry every path even where the displayed list
  truncates. When `autoCommit` is off, the agent prompt's staging instruction is scoped the same way —
  name each changed path, never stage the whole tree — and a policy test keeps
  `git add -A` / `git add .` out of hench's code for good.

- [#405](https://github.com/en-dash-consulting/n-dx/pull/405) [`9369d40`](https://github.com/en-dash-consulting/n-dx/commit/9369d409ceec8e9fe3834adb5614a086cb2e6c23) Thanks [@endash-shal](https://github.com/endash-shal)! - Make refusal recovery commands safe to paste into cmd.exe and PowerShell, not just POSIX shells. A path outside the shell-inert charset no longer rides inline with POSIX single-quoting (literal characters to cmd.exe — `&` still split the command, spaces still separated, and `%VAR%` expansion cannot be escaped interactively): the paths are written to `.hench/recovery/pathspec*.txt` and the suggested commands use `git … --pathspec-from-file`, so the copyable line contains no arbitrary text for any shell to expand or split. The POSIX-quoted form survives only as a fallback when the pathspec file cannot be written, now carrying an explicit "POSIX shells only" caveat. `.hench/recovery/` is declared a hench runtime artifact (gitignored by `hench init`, discounted by the gates) and added to the `ndx init` ignore template. Covered by execution tests that run the emitted commands through real cmd.exe, PowerShell, and sh against hostile filenames (spaces, `&`, `%`, `$`, backticks, embedded single quotes).

- [#395](https://github.com/en-dash-consulting/n-dx/pull/395) [`a136bbc`](https://github.com/en-dash-consulting/n-dx/commit/a136bbc4f21719624f96d98bb82420c8fce9b649) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Re-check the PRD tree's slug rule before every task in a run, not only the first.
  
  A single check before the first task is not enough. A long `--loop`,
  `--iterations` or `--epic-by-epic` run outlives that answer — another worktree
  writes the tree, an operator pulls, a migration lands — and from the second task
  onward the run would be working against a tree nobody had asked about again, with
  its own completion write re-slugging whatever had drifted: the run would become
  the sweeper the guard exists to prevent.
  
  The check runs at the top of `runOne`, the single funnel every execution mode
  passes through, so all three modes are covered by construction — including the
  first task. The pre-flight check before `--reset-deferred` stays, because that is
  the run's first PRD write, but the first task does not treat it as its own
  answer: the commit gate in between blocks on an operator prompt, so an attended
  run could otherwise start task one against a tree verified an arbitrarily long
  time earlier. A run now parses the tree once per task, at roughly 0.33s on a
  405-item tree.

- [#404](https://github.com/en-dash-consulting/n-dx/pull/404) [`5866f4e`](https://github.com/en-dash-consulting/n-dx/commit/5866f4eddf660fb4d254dd9a6e66e1fbc4aae7d7) Thanks [@endash-shal](https://github.com/endash-shal)! - The completion commit's staged paths and the gate's discounted paths derive from one definition, and a tracked execution log is reported, not silently left dirty
  
  The two sets drifted twice while maintained by hand: `tree-meta.json` was
  once staged by nobody and discounted by nobody (every completion refused),
  then the execution log was staged by nobody but still discounted — so in a
  project that tracks `.rex/execution-log.jsonl` (created before `rex init`
  gitignored the pattern), every completion left it modified and the next
  autonomous run's pre-run gate refused to start.
  
  Both sets now derive from a single `PRD_WRITE_PATHS` definition that also
  records who commits each path, with a test that fails on the next drift in
  either direction. Hench no longer stages the execution log at all (0.7.0 did); after a
  completion commit it now checks for dirty operator-owned PRD writes and
  prints whose they are — commit the log yourself, or gitignore it as `rex
  init` does. A gitignored log is, as before, neither staged nor reported.

- [#390](https://github.com/en-dash-consulting/n-dx/pull/390) [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396) Thanks [@endash-shal](https://github.com/endash-shal)! - Fix the full test suite gate reporting `Test gate failed: ` with `0/0 package(s) failed` and no cause when the gate timed out, failed to spawn, or produced output `parseVitestOutput` couldn't parse.
  
  `run.error` now names the underlying diagnosis (e.g. a timeout and its elapsed duration) plus the command that was run, instead of a bare, sometimes-empty package list. The console line and fallback message say "no per-package results were parsed" rather than printing a misleading `0/0`. The gate's own combined stdout/stderr (last 200 lines) is now captured on `TestGateResult.outputTail`, copied to `run.diagnostics.testGateOutputTail`, and appended to the run log — so a hung or unparseable gate can be diagnosed after the fact instead of only reproduced by hand.

- [#390](https://github.com/en-dash-consulting/n-dx/pull/390) [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396) Thanks [@endash-shal](https://github.com/endash-shal)! - Strip thinking blocks from the tail a prune retains, so keep-tail compaction no longer trips Anthropic's preserved-thinking check.
  
  A `thinking` block's signature is bound to the conversation prefix that produced it. The summarizing prune replaces the turns in front of the retained tail, which invalidates every thinking block the tail carries — from Claude Fable 5.1 onward the next request fails with `400 Invalid signature in thinking block`. `PruneShape` gains an optional `sanitizeRetained` hook; the Anthropic shape uses it to drop `thinking` and `redacted_thinking` blocks from retained assistant turns, keeping `text` and `tool_use` in order. Applied on both the summarized and degraded-drop paths. The Gemini and OpenAI-compatible shapes omit the hook and are unaffected.

- [#406](https://github.com/en-dash-consulting/n-dx/pull/406) [`8040ca0`](https://github.com/en-dash-consulting/n-dx/commit/8040ca0b8d04c21e4c8857fc95ccd5f54c327fd7) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `hench.tokenBudget` counts cache writes and excludes cache reads
  
  `checkTokenBudget` summed `input + output`. With prompt caching, `input` holds
  only the uncached slice — an 83-turn API-loop run recorded 534 uncached input
  tokens against 876K cache writes and 34.1M cache reads — so a configured budget
  bounded output plus a rounding error, and the run continued to `maxTurns`
  instead of stopping.
  
  The budget now counts **uncached input + cache writes + output**, on the API
  loops and the Claude and Codex CLI paths alike, and excludes cache reads. A
  cache read is by construction a re-read of tokens already counted when they
  were written, so counting reads would charge the same tokens once per turn:
  across the 27 recorded runs in this repository, face value ran a median of
  **70x** the counted total. On the Claude CLI path, where the check runs after
  the session has finished, that would have marked every non-trivial run
  `budget_exceeded` and reset its task before the review and commit steps. The
  rule needs no price table and stays vendor-neutral, and runaway loops remain
  bounded because cache writes and output both grow with turn count.
  
  A run that writes no cache counts exactly what it did before. A Claude Code
  session always writes one, so on the CLI path every run now also counts its
  cache writes, and a budget tuned to the old accounting may need raising on
  either path.
  
  Also:
  
  - Built-in template budgets re-derived from measured runs. Counted cost is
    affine in turn count — roughly `190,000 + 5,400 x turns`, where the constant
    is the initial context write — so each budget is that fit at the template's
    `maxTurns`, doubled for headroom: quick-iteration 50K -> 600K,
    thorough-execution 200K -> 1.5M, budget-conscious 30K -> 600K,
    api-direct 150K -> 850K. The old values predated prompt caching and sat
    below a single median run. `budget-conscious` is not tightened below
    `quick-iteration` despite its name: measured runs in its turn class
    *completed* at 484K and 489K, so a lower budget would fail finished work —
    it economises through `maxTurns` and its 4096 `maxTokens` cap instead. The
    dashboard's template list carries the same values.
  - The budget-exceeded message now names the token classes that counted and how
    many cache-read tokens were excluded, so a genuine overrun can be told apart
    from cache-read inflation.

- [#416](https://github.com/en-dash-consulting/n-dx/pull/416) [`e70e787`](https://github.com/en-dash-consulting/n-dx/commit/e70e787b40ada9ecaf17069b7e4f11246ebb235f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Keep a worktree run's MCP PRD writes in its own worktree.
  
  A run in a linked worktree could have its `update_task_status` write the task
  file in a different checkout. `claude mcp add --scope local` — the pre-0.7
  `ndx init` path — records the project directory absolutely, and Claude Code
  applies a repository's local-scope entry to sessions started in that
  repository's *other* worktrees, shadowing the tracked `.mcp.json` that resolves
  `.` per worktree. The per-workspace PRD lock cannot help: the write never
  reaches the right workspace to contend for its lock.
  
  Three changes close it:
  
  - A Claude run now writes its own MCP config to `.hench/mcp/<runId>.json`
    and spawns with `--mcp-config <file> --strict-mcp-config`, so the session's
    rex and sourcevision servers name the run's project directory absolutely and
    nothing inherited can shadow them. Both servers are spawned through the core
    CLI that launched the run, which keeps the agent's rex the same build as
    hench's own. That CLI is taken from `NDX_CLI_PATH` only after confirming it
    resolves back to the running hench; otherwise the run keeps today's behaviour
    and says why. The Codex adapter is unchanged.
  - `ndx init` no longer registers an absolute project directory under
    `--mcp-scope=local`; it records `.`, as the tracked `.mcp.json` already did.
    It removes the pinned entries it can reach and reports the ones it cannot,
    with the `claude mcp remove --scope local` command.
  - The `ndx work` pre-flight warns when a local-scope registration pins another
    checkout of this repository. It is silent for Claude runs that pinned their
    own servers, and applies to Codex runs, to Claude runs that fell back (a
    standalone `hench run`, or an `NDX_CLI_PATH` that does not lead back to this
    hench), and to interactive sessions.
  
  Note that `--strict-mcp-config` drops the operator's user-scope and other MCP
  servers from every Claude run that pins its servers, attended or not — the
  spawned session sees only rex and sourcevision.
  
  Known gap: the agent's shell `rex` / `ndx` / `n-dx` commands still resolve from
  `PATH`, which can reach a different install than the one running hench. Pinning
  those behind per-run shims is not part of this change.
- Updated dependencies [[`ee16578`](https://github.com/en-dash-consulting/n-dx/commit/ee165780ecdc34ad0349ab7028875f04bff769e0), [`7b5d253`](https://github.com/en-dash-consulting/n-dx/commit/7b5d253faec104a417505d4baa4aa3a7ec0348f1), [`7b5d253`](https://github.com/en-dash-consulting/n-dx/commit/7b5d253faec104a417505d4baa4aa3a7ec0348f1), [`95fe231`](https://github.com/en-dash-consulting/n-dx/commit/95fe2311fafc93a7f6aaa76bcdf44b99ff9f03cb), [`fdb8376`](https://github.com/en-dash-consulting/n-dx/commit/fdb8376fa554f7ef92c65e3819def5dbbf74e933), [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4), [`fdd864c`](https://github.com/en-dash-consulting/n-dx/commit/fdd864c4db245e5d69a0ae78534f07c0cc752c0e), [`e70e787`](https://github.com/en-dash-consulting/n-dx/commit/e70e787b40ada9ecaf17069b7e4f11246ebb235f), [`e70e787`](https://github.com/en-dash-consulting/n-dx/commit/e70e787b40ada9ecaf17069b7e4f11246ebb235f), [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396), [`a136bbc`](https://github.com/en-dash-consulting/n-dx/commit/a136bbc4f21719624f96d98bb82420c8fce9b649), [`95fe231`](https://github.com/en-dash-consulting/n-dx/commit/95fe2311fafc93a7f6aaa76bcdf44b99ff9f03cb), [`95fe231`](https://github.com/en-dash-consulting/n-dx/commit/95fe2311fafc93a7f6aaa76bcdf44b99ff9f03cb), [`a136bbc`](https://github.com/en-dash-consulting/n-dx/commit/a136bbc4f21719624f96d98bb82420c8fce9b649), [`bb4f829`](https://github.com/en-dash-consulting/n-dx/commit/bb4f829b0d676024fce715ee5da4db0ed2a429b5), [`5866f4e`](https://github.com/en-dash-consulting/n-dx/commit/5866f4eddf660fb4d254dd9a6e66e1fbc4aae7d7), [`a136bbc`](https://github.com/en-dash-consulting/n-dx/commit/a136bbc4f21719624f96d98bb82420c8fce9b649), [`95fe231`](https://github.com/en-dash-consulting/n-dx/commit/95fe2311fafc93a7f6aaa76bcdf44b99ff9f03cb), [`5866f4e`](https://github.com/en-dash-consulting/n-dx/commit/5866f4eddf660fb4d254dd9a6e66e1fbc4aae7d7)]:
  - @n-dx/rex@0.7.1
  - @n-dx/llm-client@0.7.1

## 0.7.0

### Patch Changes

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Allow API-loop completion commits to include Hench's Rex execution-log update while continuing to require real agent work.

- [#358](https://github.com/en-dash-consulting/n-dx/pull/358) [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d) Thanks [@endash-shal](https://github.com/endash-shal)! - fix(hench): API-provider loops validate completion like the CLI loop
  
  The local (LM Studio), Google, and Claude API loops treated "the model stopped
  calling tools" as completion: the run was recorded as completed, the task was
  marked done in the PRD, and completion metadata was committed — even when the
  model changed nothing at all. The CLI vendors (claude, codex) have always run
  `validateCompletion` first and rejected such runs. A qwen run that made one
  status-update tool call and quit was therefore "completed" under vendor=local
  when the identical behaviour under vendor=claude would have failed with
  "Completion rejected".
  
  All three API loops now apply the same post-loop gate the CLI loop applies in
  `processSuccessfulResult`: a completion claim with no meaningful changes fails
  the run and resets the task to pending (`completion_rejected`) so the next
  cycle retries it.
  
  `validateCompletion` itself now shares the test gate's change discovery
  (`discoverChangedFiles`, moved to `validation/changed-files.ts` to respect the
  zone boundary) instead of a raw `git diff --stat`. Two defects fall out of the
  old diff:
  
  - `.rex/`/`.hench/` bookkeeping counted as changes — hench dirties the task's
    PRD file on every run, so a do-nothing run still validated as "has changes".
  - Untracked files never appear in a diff, so a purely-additive task (new module
    + new test, nothing committed) was rejected as "no changes detected".
  
  Both loops now pass `baselineUntracked` through, so a user's pre-existing
  untracked files are not attributed to the run.

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Calibrate the uncommitted-work guards so autonomous runs stop refusing their own PRD writes.
  
  Three defects, all of which made a run refuse on dirt its own code had just
  produced.
  
  **The between-task guard stopped every loop at its first failed task.** It
  discounted nothing but hench's runtime artifacts, on the premise that an
  uncommitted `.rex/prd_tree/` meant the previous task's status write never
  landed. That only holds for a task that *succeeded*: every failure path writes
  a `deferred`/`pending` status and commits nothing, because both committers run
  only for a completed run and the rollback never reverts unattended. So the
  first deferred, failed or timed-out task stopped the loop outright, and the
  consecutive-failure counter and stuck-task skipping were unreachable. The
  guard now discounts the PRD paths; the completion gate in `finalizeRun` still
  covers the case that is real leakage.
  
  **`.rex/tree-meta.json` refused every completion.** Every folder-tree save
  rewrites the tracked sidecar, and where the committed copy predates the schema
  marker the rewrite changes its bytes. It is not a hench runtime artifact and
  not under `.rex/prd_tree/`, so it was discounted by neither gate and staged by
  neither committer — the first PRD write of any run left it dirty and the
  completion gate refused every task from then on. It is now a PRD commit path
  everywhere the tree is, off a single `TREE_META_FILENAME` constant exported by
  rex so the staging, discounting and skipping sites cannot drift apart.
  
  **`--epic-by-epic` had no between-task guard at all.** It iterates tasks in its
  own loop, which was never wired to the guard, so the work-tangling the guard
  exists to prevent still happened there. It now runs the same check before every
  task but the first of the invocation, counted across epics.
  
  Also fixes the porcelain reader underneath all three. `git status --porcelain`
  output was split with `output.trim()`, which strips the leading space of the
  *first* line only — and that space is the blank index column of an unstaged
  change. The first entry's path parsed one character short, matching no discount
  rule, and its worktree column was read as the index column, so a ` M` file
  masqueraded as staged and was discounted outright. Whichever entry git listed
  first was the one corrupted, which is why it looked intermittent.

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Completion no longer cascades over an in_progress parent or outside the run's subtree ([#368](https://github.com/en-dash-consulting/n-dx/issues/368))
  
  A run that hit the account session limit on turn 1 — status failed, 1 turn,
  zero tool calls, no changes; the agent never ran — nonetheless closed a task
  and an epic belonging to another user, in an epic it had never touched, and
  rewrote `lastModifiedBy` on both to whoever was running the command. The task
  was an open investigation with unmet acceptance criteria whose single subtask
  happened to be completed. It was caught only because the run left the tree
  dirty and someone read the diff.
  
  Three independent things had to be true for that to happen, and all three are
  now fixed:
  
  - **An `in_progress` parent is no longer auto-completed by a child
    transition.** `AUTO_COMPLETABLE_STATUSES` is `{pending}`;
    `in_progress` is a deliberate claim that the parent has work of its own.
    `remove-task.ts` now imports that set rather than keeping a second copy.
    `rex status`'s auto-completable *hint* still lists `in_progress` parents, so
    one that really has finished is surfaced for a human to confirm.
  - **A cascade cannot leave the subtree the run is operating on.**
    `reconcileAutoCompletions` takes `{ ancestorsOf }`, which confines its
    whole-tree self-healing sweep to that item's ancestor chain; an unrecognised
    id contains it to nothing rather than degrading to a full sweep. Hench's
    `rex_update_status` passes the task it was asked to update.
  - **A cascade no longer rewrites authorship.** New
    `WriteOptions.preserveModifiedBy` keeps an item's existing `lastModifiedBy`
    while still stamping `lastModified`; every cascade write site (hench's tool,
    `rex update`, the `update_task_status` MCP tool, `rex remove`) sets it. Both
    local stores and all four remote adapters honour it, and it survives the
    transaction-level stamp in `stampChangedItems`.
  
  This is distinct from [#364](https://github.com/en-dash-consulting/n-dx/issues/364), which narrowed which *child* statuses count as
  done. Here the child genuinely is completed, so that predicate was satisfied
  and the cascade still fired. Both guards are needed; the module header of
  `core/parent-completion.ts` records why they must not be merged.
  
  Also declares `lastModified` / `lastModifiedBy` on `PRDItem`. Both were
  already written by every store adapter but reached readers as `unknown`
  through the index signature.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop reporting a refused timer-expiry auto-commit as a completed one. The commit-message watcher ran `git commit -F` through `execStdout`, which resolves even when git exits non-zero, so a rejected signing request, a failing pre-commit hook or a missing git identity printed "committed staged changes", set the flag that makes the normal commit prompt skip itself, and deleted the pending message file — leaving the run's work uncommitted with nothing reporting it, for the next task's commit to absorb. The commit is now checked: a refusal is reported as a refusal, the staged changes and the message file are left in place for the commit prompt to land, and `didAutoCommit()` stays false.
  
  Checked git failures also name their cause when git reported it on stdout — where hook runners and signing helpers usually print it — instead of surfacing a bare "Command failed: git commit".

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - Fix cross-worktree task claims under the dashboard and hub MCP endpoints. A
  claim's owner is now its worktree alone; the pid is only a liveness check.
  `ndx start` runs one rex MCP server per workspace inside a single process, so
  every worktree's claim carried that one pid — and an ownership test that
  accepted a matching pid let two worktrees hold the same task, let either
  release the other's claim, and silenced the dashboard's own "another worktree
  is working on this" refusal. `ClaimsStore.release` and `isClaimedByOther` now
  take the asking worktree rather than a pid.

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Credit Codex file edits as livelock progress. The Codex adapter mapped only `command_execution` items to tool calls, so every command reached the livelock detector as one tool named `shell` and a patch was invisible — a normal edit-then-retest loop was killed as a livelock at the sixth identical `pnpm test`. A completed `file_change` item now becomes an `apply_patch` tool call, which is the detector's progress signal; a failed or not-yet-applied patch still is not.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - Task selection is claim-aware across worktrees. `hench run` (what `ndx work` spawns) claims the task it selects — before the brief and any LLM turn — and releases it when the run ends (completed, failed, cancelled by Ctrl-C, or thrown); an explicit `--task` another worktree holds is refused with the holder's worktree, and a retry in the worktree that already holds a task takes the claim over. `rex next`, the `get_next_task` MCP tool and hench's autoselection pass over tasks other worktrees hold (`skippedClaimed` in JSON output, one line per task under `--verbose`), and `findNextTask` / `findActionableTasks` accept `excludeIds`. The dashboard's execute route answers 409 with `claimedBy` when another worktree holds the task. Outside a git repository nothing changes.

- [#376](https://github.com/en-dash-consulting/n-dx/pull/376) [`107e8c6`](https://github.com/en-dash-consulting/n-dx/commit/107e8c6a84cc9c23c41f9e6175e260b9dde07b8d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `hench run --dry-run` no longer takes a cross-worktree task claim.
  
  The claim is taken in `assembleTaskBrief`, which runs before the dry-run
  branch in both the CLI and API loops, so a preview wrote a real claim for a
  run that does no work. It was released in `runOne`'s `finally`, so nothing
  leaked, but while the preview was open a dry run in one worktree could refuse
  a genuine run starting in another, and every preview took the claims lock to
  write a record it would immediately discard.
  
  `TaskClaims` now has a read-only mode, set from the dry-run flag. In that mode
  claiming answers the question the caller is really asking — would a real run
  be refused here? — by reading the store, and records nothing. A dry run is
  still told when a task is held elsewhere, which is faithful to what a real run
  would meet, and autoselect still passes over tasks other worktrees hold,
  because that path only ever reads.

- [#358](https://github.com/en-dash-consulting/n-dx/pull/358) [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d) Thanks [@endash-shal](https://github.com/endash-shal)! - fix(hench): stop counting `.rex/`/`.hench/` bookkeeping as the run's changed files
  
  `discoverChangedFiles` decides whether the full-suite test gate runs at all: an
  empty set skips it. But the set was built from `git diff` against the pre-run
  commit with no path filtering, and hench dirties `.rex/prd_tree/<task>/index.md`
  on every run the moment it marks the task in-progress. Every run therefore
  "changed files" — even one whose agent produced no code at all — so the gate ran
  the full workspace suite, and any pre-existing failure anywhere in the repo
  failed the run, reset the task to pending, and offered to revert the operator's
  own uncommitted PRD edits.
  
  `.rex/` and `.hench/` paths are now excluded from the discovered set, in both
  the diff-derived and untracked halves. They are never the run's work product:
  the agent's own prompt forbids touching them, the completion-metadata commit
  stages `.rex/prd_tree` through its own dedicated path, and the reviewer's
  repaired-files set already filtered them the same way. A run that changed only
  bookkeeping now skips the gate with "No files modified in prior phases", and a
  run with real changes is tested exactly as before.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - Recognize API-loop writes in the git-derived completion gate.
  
  Three ways a run's real work went unseen — or hench's own bookkeeping was
  counted as work — by `discoverChangedFiles`, which decides both whether the
  full-suite gate runs and whether a completion claim is allowed to stand:
  
  - **A repository with no commits rejected every completion.** `git diff HEAD`
    fails on an unborn HEAD exactly as it does outside a repository, and both
    were read as "git could not answer". In a freshly `git init`-ed project the
    agent wrote real files, the gate saw no evidence, and the run failed with
    "No changes detected" — permanently, since no agent action can produce a
    commit for the gate to diff from. An unborn HEAD is now treated as the known
    baseline it is: the working tree is read from `git status` instead.
  - **A project nested below the repository root counted its own bookkeeping as
    work.** git reports diff and porcelain paths relative to the *repository*
    root, so `.rex/` writes arrive as `sub/.rex/…` and the bare prefix test
    matched none of them. Every run then "changed files" on hench's own
    task-status write alone. The shared `matchesProjectPath` matcher now applies,
    with the same repo-relative prefix the uncommitted-work gate uses, so the two
    gates cannot disagree about the same path.
  - **`.hench-commit-msg.txt` counted as work.** hench writes its commit-message
    handoff at the repository root, under neither `.rex/` nor `.hench/`, so a run
    whose only output was that scratch file satisfied the completion gate on it.
    The shared runtime-artifact list is now consulted.
  
  The gate is not weakened: a completion claim with no agent work still fails,
  and `.rex`/`.hench` bookkeeping alone is still not meaningful work.

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - fix(hench): the completion gate discounts only what the commit prompt will actually commit
  
  Two follow-ups from the [#370](https://github.com/en-dash-consulting/n-dx/issues/370) review of the uncommitted-work gate ([#363](https://github.com/en-dash-consulting/n-dx/issues/363)):
  
  - Staged work was discounted whenever `autoCommit` was off, on the theory that
    the commit prompt would land it. But the prompt only commits when a non-empty
    `.hench-commit-msg.txt` exists — an agent that ran `git add -A` and never
    wrote the message passed the gate with every path staged, the PRD recorded
    `completed`, and nothing was committed. The gate now discounts the index only
    when that message file is present with content.
  - Reviewer repairs were discounted only on the autoCommit path, although
    `--review` runs regardless of it. With the default `autoCommit=false` the
    reviewer's unstaged edits failed the gate, the completion was withdrawn, and
    the executor's staged work never landed either. Repairs are now discounted
    whenever the review produced a usable report, and the commit prompt stages
    them before `git commit -F` so they ride the executor's commit — the promise
    the reviewer prompt already made.

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Report failed Git staging and commit operations instead of treating them as successful.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - Run records no longer lose fields on load. `RunRecordSchema` did not declare `testGate`, `dependencyAudit`, `cleanupTransformations`, `vendor`, `weight`, `parentSessionId`, `contextCondensations` or `invocationContext`, and zod strips what a schema does not declare — so `saveRun` wrote all eight to disk and every `loadRun` and `listRuns` returned them as undefined, silently. Each is now declared, optional and permissive enough that a record written before it existed still parses (a rejected record is swallowed by `listRuns`, which would lose the whole run rather than one field). A new drift test fails if a field is added to the `RunRecord` type without a matching schema entry.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - A run that ends without committing no longer leaves its proposed commit message where the next run will use it. The agent writes `.hench-commit-msg.txt` after staging, and the commit prompt returns early on a non-completed run, so a test-gate failure, an uncommitted-work refusal or a missing-review refusal left the file on disk. The next run's watcher arms on finding that file rather than on writing it, and after the commit-message timeout committed the new task's staged work under the previous task's message and `N-DX-Status` trailer — naming the wrong item in the audit trail. `finalizeRun` now moves the message to `.hench/runs/<run-id>.commit-msg.txt`, a location already gitignored and already discounted by the pre-run gate, so nothing is destroyed and nothing is left to arm the next watcher.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - Close two shell-injection holes in hench's agent-facing tools.
  
  Both let repo content driving an autonomous run (via prompt injection) escape
  the command allowlist in API/local-model provider mode:
  
  - **`git` tool** tokenized its `args`, re-joined them into a string, and ran it
    through `sh -c` — never calling the command guard. `args: "\"--short; echo
    pwned > f\""` executed the echo+redirect. It now spawns `git` with an explicit
    argv and no shell, so every arg reaches git as literal bytes; git is a real
    binary, so this is Windows-safe. New `execArgv` in `tools/exec-shell.ts` shares
    the result formatting with `execShell`.
  
  - **`run_command` guard** blocked only `[;&|` + "`" + `$]`, missing newlines and
    redirection: `"npm --version\nrm -rf ~"` and `"npm test > ~/.bashrc"` both got
    through and `sh -c` ran the second command. The guard now scans quote-aware —
    reporting `; & | ` + "`" + ` $ < > ( )` only when unquoted, and any raw newline
    — so it also stops *over*-rejecting legitimate quoted arguments like
    `node -e "console.log('x')"` that the old blunt regex could catch. Double
    quotes are not a blanket pass: `sh` still expands `$(…)`, `${…}` and
    backticks there, so `$` and backtick are rejected inside double quotes too
    (`node -e "$(curl … | sh)"` no longer reaches the shell) — only single quotes
    are wholly literal, and a backslash-escaped `\$` stays allowed. `run_command`
    still executes through the shell, which Windows `.cmd` shims (`npm`, `npx`,
    `vitest`, `tsc`) require — and the guard now models the shell that will
    actually run it. On a Windows host with no `sh`, `execShellCmd` falls back to
    cmd.exe, where a single quote is an ordinary character and `\"` is not an
    escape, so `npm test 'x & del /q y'` was one argument to the POSIX model and
    two commands to cmd.exe. `GuardRails` resolves the shell kind once per run
    from the same `resolveShellKind` the executor uses, and under cmd.exe the
    scan rejects `& | < > ( ) ^` outside double quotes and `%` anywhere.
  
  Reproduced against built code before and after. Found by the 2026-09-11
  adversarial security review (findings C and D).

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Refuse to mark a task completed while its work is uncommitted ([#363](https://github.com/en-dash-consulting/n-dx/issues/363))
  
  A run could finish with the agent's files still in the working tree while the
  only commit to land was hench's own `chore(prd): commit PRD tree changes (task
  <id> completed)` — the code sat uncommitted and the PRD recorded the opposite
  of the truth. In a `--loop` run it compounded: the next task started on a tree
  still holding the previous task's output, and the two tangled together.
  
  `finalizeRun` now checks the working tree before the completion status is
  written. Paths a later step of the same run still commits are discounted — the
  PRD folder tree, the review repairs on the autoCommit path, and the staged
  index wherever the commit prompt follows — as are hench's own runtime
  artifacts, matching the pre-run gate's existing discount. Anything left is
  finished work with no owner: the run fails, names every path, and the task is
  reset to pending (including when the agent had already written `completed`
  itself). Nothing is discarded, and the failure suppresses the rollback prompt
  so the refused work cannot be reverted by the next keystroke.
  
  Autonomous multi-task runs now re-check the tree between tasks and stop rather
  than starting a task on top of the previous one's output.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - Add `listWorktrees(cwd)` to `@n-dx/llm-client`: an async helper that parses `git worktree list --porcelain` into `{ path, branch, head, isMain, detached, bare }` entries with realpath-resolved paths, returning `[]` when git is missing or `cwd` is not a repository. Re-exported through hench's `llm-gateway`.

- [#358](https://github.com/en-dash-consulting/n-dx/pull/358) [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d) Thanks [@endash-shal](https://github.com/endash-shal)! - feat(hench): local loop context tracking, condensation, and pressure tinting
  
  The local (LM Studio) loop managed context by count: keep the last 20
  turn-pairs, silently discard everything older (and, by an off-by-one, the
  task brief itself). For a local model that is both amnesia and wasted
  prefill. With `llm.local.maxContextTokens` set, the loop now manages the
  window by measurement — each response's `prompt_tokens` is the actual size
  of the request just sent:
  
  - **Token-triggered condensation.** At ≥70% of the window, old tool outputs
    are digested in place (first 200 chars kept — free, no model call). At
    ≥90%, the middle of the conversation is additionally summarized via one
    extra chat/completions call and replaced with the summary, preserving the
    brief and the model's recent working set. Rewrites are rare by design —
    each one invalidates the server's prompt-prefix cache once.
  - **Visible accounting.** Every condensation prints a `[Context]` line
    (captured into the run log like all stream output), the tok/s metric line
    gains `· ctx N% (used/window)`, the run record gets a
    `contextCondensations` count, and the run summary prints
    `Context window: condensed N time(s)` for local runs.
  - **Pressure tinting.** The model's own streamed text — and only it, not
    tool lines or metrics — renders yellow at ≥70% and red at ≥90% window
    fill. Terminal only: the run log stays plain text.
  
  Without `maxContextTokens` the loop keeps the count-based fallback prune
  (now preserving the brief and never orphaning tool results) and prints a
  one-line hint that context tracking is off.

- [#358](https://github.com/en-dash-consulting/n-dx/pull/358) [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d) Thanks [@endash-shal](https://github.com/endash-shal)! - fix(hench): local loop dispatches tool calls on finish_reason "stop", shows reasoning, and re-prompts no-work completion claims
  
  Three divergences between the local (LM Studio) loop and the CLI vendors,
  found while chasing a qwen3.5 run that burned tokens across two blank turns,
  made one bookkeeping tool call, and quit:
  
  - **Tool calls were silently discarded when `finish_reason` was `"stop"`.**
    The loop's done-check was `no tool calls OR finish_reason "stop"/"end_turn"`,
    and LM Studio reports `"stop"` for some models even when `tool_calls` is
    populated — so the model's work orders were dropped and the run ended. The
    model is now done only when it stops calling tools; `finish_reason` no longer
    short-circuits dispatch.
  
  - **Reasoning output was invisible.** Thinking models (qwen, deepseek-r1)
    return their chain of thought in `reasoning_content` (or `reasoning`) with an
    empty `content`, so the operator watched blank turns consume tokens. When a
    turn has reasoning but no content, the reasoning is now streamed under a
    `(thinking)` label. Display only — it is never fed back into the
    conversation.
  
  - **A no-work completion claim ended the run on the spot.** The Claude API
    loop re-prompts plan-only turns; the local and Gemini loops now give the
    same second chance: when the model claims completion but the run has changed
    nothing, it is told to execute (up to 2 reminders) before the claim stands —
    after which completion validation rejects it and the task resets to pending.

- [#358](https://github.com/en-dash-consulting/n-dx/pull/358) [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d) Thanks [@endash-shal](https://github.com/endash-shal)! - Make the local (LM Studio) per-request timeout configurable via `llm.local.timeoutMs`
  
  Local completions were bounded by a hardcoded 5-minute abort in three places — the
  local API provider, hench's local tool loop, and the second-model verifier (60 s) —
  so a slow local model failed with `NDX_CLI_TIMEOUT` no matter what the CLI-timeout
  settings said. `cli.timeoutMs` / the "CLI Timeouts" page bound a whole command, not
  an individual HTTP request, so setting them to unlimited had no effect on this path.
  
  All three now read `llm.local.timeoutMs` (default 300000, `0` = no timeout), settable
  via `ndx config llm.local.timeoutMs <ms>` or the LLM Provider settings page. The
  timeout error message now names the key to change.

- [#376](https://github.com/en-dash-consulting/n-dx/pull/376) [`107e8c6`](https://github.com/en-dash-consulting/n-dx/commit/107e8c6a84cc9c23c41f9e6175e260b9dde07b8d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Refresh a run's task claims for as long as the run lasts.
  
  A cross-worktree claim carries a four-hour expiry as well as a pid, and both
  have to fail before it is ignored. The pid covers the common death — crash,
  kill, reboot — and recovers in seconds. The expiry covers what the pid cannot
  see: a process that is alive but no longer working the task, and any claim
  written on another machine, where `kill(pid, 0)` means nothing.
  
  Nothing refreshed that expiry, so a run longer than the TTL let its own claim
  lapse while it was still working, and the next worktree to select walked
  straight onto the task — the double-pick claims exist to prevent. Runs that
  long are ordinary: an `--epic-by-epic` pass over a large epic outlives four
  hours comfortably.
  
  `TaskClaims` now refreshes what it holds on a self-rescheduling timer, started
  beside the claims instance in `hench run` and stopped by `releaseAll`. The
  timer aims at half the time left on the claim that lapses soonest, read from
  the claim the store actually wrote rather than from a TTL constant in hench,
  so the two cannot drift apart; it is clamped to a 30-second floor and a
  15-minute ceiling, and it is `unref`ed, so renewal never keeps the process
  alive on its own.
  
  A refusal during renewal means the claim lapsed and another worktree took the
  task over. The run continues — abandoning work in progress is worse than the
  overlap, and the other worktree is already on it — but the task is dropped
  from what this run considers held, so it can no longer release a claim that
  belongs to someone else.

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Stabilize SIGINT rollback-prompt integration cleanup on Windows.

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `--reset-deferred` can now start the run it enables, and a refused run exits non-zero ([#365](https://github.com/en-dash-consulting/n-dx/issues/365))
  
  `ndx work --auto --loop --reset-deferred` on a clean tree reset deferred/failing
  tasks to pending — which writes `.rex/prd_tree/` — and the pre-run commit gate
  then refused to start because the tree was dirty with the files the reset
  itself had just produced. Exit code was 0, so the refusal read as success in
  an unattended context and the tasks stayed deferred forever.
  
  The reset now commits its own PRD-tree write immediately
  (`commitResetDeferredChanges`), the same pattern already used to commit a
  task's completion write on the autoCommit path. The pre-run gate therefore
  only ever sees a genuinely dirty tree — the user's own uncommitted work —
  which still refuses exactly as before.
  
  Also fixed: the gate's refusal path returned without setting a nonzero exit
  code, so a real refusal (dirty tree, no `--reset-deferred` involved) also
  reported success. `process.exitCode` is now set to `1` whenever the gate
  declines to start the run.

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `--reset-deferred` now commits only its own PRD write, and writes nothing on `--dry-run`.
  
  The reset's auto-commit stages `.rex/prd_tree/` wholesale, so an operator edit already sitting there was committed too — under `chore(prd): reset N deferred/failing task(s)`, with hench's Co-Authored-By trailer, in a TTY, with no prompt. The PRD tree is now checked for existing dirt *before* the reset writes; when it is already dirty the reset still runs but nothing is committed, and the pre-run gate reports the tree and exits 1 as it did before. Dirt outside the PRD tree still commits normally.
  
  `--dry-run --reset-deferred` no longer writes the reset to disk. It previously left `.rex/prd_tree/` dirty (the commit is skipped on a dry run), which made the next real autonomous run refuse to start.
  
  Hench's PRD commits are now scoped to a pathspec. `git commit` with no pathspec commits the whole index, so work the operator had staged before the run was committed under `chore(prd): …` with hench's trailer — by the reset above, and equally by the completion-metadata commit on the `--auto-commit` path. Both now land only `.rex/prd_tree/` and `.rex/tree-meta.json`, leaving anything else staged and untouched.

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A review pass that could not run no longer reports a completed, reviewed task
  
  `ndx work --review` is a gate, but a reviewer whose spawn failed (a stale vendor
  CLI, a `--review-model` the installed binary rejects) left a run that reported
  `completed`, committed, and said nothing — indistinguishable from a reviewer that
  read the diff and found nothing.
  
  A reviewer that never started now refuses the completion: the run fails naming the
  missing review, the task returns to `pending` (not deferred), the validated work is
  left in the tree rather than rolled back, and the run does not count toward
  stuck-task detection, because the usual cause is a config line rather than a defect
  in the task. `--review-optional` downgrades the refusal to a warning.
  
  A reviewer that *did* run and only lost its report still warns, as before. Both the
  end-of-run summary and `hench show` now carry a review line, so a run that was never
  reviewed says so where the terminal output does not survive.
  
  Also fixes `run.review` being silently dropped whenever a run record was read back
  from disk: the run-record schema did not declare the field, and zod strips what it
  does not declare. `hench show` could not report whether a run was reviewed, and the
  stuck-task exemption above could not see its own marker.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - `SelectionExplanation` now carries a machine-readable `reason` (`in_progress` | `ready_to_finalize` | `priority`) alongside its rendered `summary`. Hench's task header branches on that code instead of substring-matching rex's prose, so rewording the summary no longer silently degrades a finalize-ready parent's label to "medium priority".

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Give the pre-run and post-run git gates one porcelain path matcher, and collapse
  two duplicated helpers.
  
  The uncommitted-work gate had its own `normalize` plus a project-path matcher
  that re-implemented `isHenchRuntimeArtifact` line for line: same normalisation,
  same "trailing slash matches the directory and everything beneath it" rule, same
  decision to apply the repo prefix to the pattern rather than strip it from the
  path. Two copies of one rule across the two gates that judge the same
  `git status --porcelain` line, so fixing either one could leave them disagreeing
  about whether a run's own output counted as operator work. `matchesProjectPath`
  now lives in `store/artifacts.ts` and both call it — `isHenchRuntimeArtifact` is
  it, applied to the runtime-artifact list.
  
  `commitPrdTreeIfStaged` inlined a staged-file count that `countStagedFiles`, a
  few hundred lines above it in the same file, already did — differing only in
  carrying a `.rex/` pathspec. `countStagedFiles` now takes an optional pathspec.
  
  Livelock detection kept three things to remember it had already fired: a
  per-signature `reported` set, a `firstDetection` slot and the `record` return
  value. Firing is terminal — the API loop breaks on the first detection and the
  CLI loop kills the child and gates further records on `!result.livelock` — so no
  caller could ever observe the second and third. One `detection` field replaces
  them. The call that gets named is unchanged for every real caller, since they
  all stop at the first signature to reach the threshold.
  
  No behaviour change.

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Stop an autonomous run that repeats the same tool call, and report its real counters while it runs (GH [#362](https://github.com/en-dash-consulting/n-dx/issues/362))
  
  A run could spend eighty minutes and sixteen million cache-read tokens repeating one cycle — relaunch the test suite, sleep, block on a background task whose process had died, re-read the same unchanged diff — and nothing caught it. `lastActivityAt` advances on every tool call and polling is a tool call, so the heartbeat monitor saw maximal activity, while the run record still said 0 turns and 0 tokens, so the dashboard drew it as idle.
  
  Both halves are fixed:
  
  - **Livelock detection.** Identical tool calls — same name, same arguments, and the same result where the provider exposes one — counted inside a sliding window, with any file-mutating call clearing the count. Six repeats with nothing written in between stops the run and names the repeated call. A fix loop that edits between two identical test runs is unaffected. Tunable via `hench.livelockThreshold` (0 disables).
  - **Truthful heartbeats.** The CLI loop's in-flight turn and token counters are now folded onto the run record on every heartbeat, so a running task is no longer reported as 0/0.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - Skill runs measure their token usage from a mark written by code, not a timestamp typed by the model. New `hench usage mark --task=<id>` snapshots the Claude Code session transcript's cumulative usage and position when a task starts (`hench usage marks` lists pending ones); `hench record --task=<id>` then claims exactly the difference between that snapshot and the transcript at record time, per token class, printing both positions and a fresh-work subtotal beside the cache-read total. `--startedAt` is now the run's start time only (defaulting to the mark's) and never selects usage; `--since` remains an explicit window; `--mark=<id>` consumes a mark taken under another name. Without a mark the record falls back to the session watermark and warns, naming the mark command. Every shipped skill that records a run now marks at its first step instead of noting the time.

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Terminate the full vendor CLI process tree when plan-mode or livelock intercepts stop a spawn, including cmd.exe-wrapped children on Windows.

- [#358](https://github.com/en-dash-consulting/n-dx/pull/358) [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d) Thanks [@endash-shal](https://github.com/endash-shal)! - Test gate fixes for local/API-provider runs:
  
  - Wire up the documented `--skip-test-gate` flag on `hench run` (and therefore `ndx work`). It was referenced in gate error messages but never parsed; the only control was the persistent `hench.skipFullTestGate` config field. The flag now applies per-invocation.
  - Honor `hench.autonomous` config in the API loop (vendor=local/google), not just the CLI loop — previously a local-model run aborted on test gate failure even with `autonomous: true` set in `.n-dx.json`.
  - The autonomous "context" gate action now completes the gate instead of re-running the full suite to the 5-attempt cap and failing the run anyway.
  - A test gate that resolves on the fifth attempt (pass/skip/context) is no longer marked as "max retry attempts exceeded".
  - A gate skipped via flag/config now prints "Test Gate: Skipped" instead of silently not running.

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Withdrawing a completion now reopens the ancestors the run's own cascade closed.
  
  When the uncommitted-work gate refused a completion, the task went back to
  `pending` but the feature and epic its cascade had just closed stayed
  `completed` — the parent/child inconsistency `rex validate` warns about, with no
  path that repairs it. The withdrawal now walks up with rex's `findParentResets`
  and reopens every consecutive completed ancestor, preserving their authorship.
- Updated dependencies [[`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d)]:
  - @n-dx/rex@0.7.0
  - @n-dx/llm-client@0.7.0

## 0.6.0

### Patch Changes

- [#351](https://github.com/en-dash-consulting/n-dx/pull/351) [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop the pre-run git gate self-blocking on hench's own lock directory
  
  `ndx work --auto` on a project without hench's `.gitignore` entries refused to
  start with "Refusing to start an autonomous run with 1 uncommitted file(s), 0
  line(s) changed in the working tree" — and left a clean tree behind, so the
  message looked unreproducible. The dirt was `.hench/locks/`, created at process
  startup before the gate runs and removed again on exit.
  
  The gate now discounts hench's own runtime artifacts (`.hench/locks/`,
  `.hench/runs/`, `.hench/usage-cursors/`, `.hench-commit-msg.txt`) when reading
  `git status --porcelain`, so a lock the run itself created can never count as
  operator dirt. `.hench/config.json` is deliberately not discounted — it is
  operator-authored and a pending change to it should still stop the run.
  
  `hench init` also now writes those `.gitignore` entries ahead of its
  already-initialized early return, so a project initialized before the entries
  existed picks them up on the next `ndx init` instead of staying exposed.

- [#356](https://github.com/en-dash-consulting/n-dx/pull/356) [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13) Thanks [@endash-shal](https://github.com/endash-shal)! - Make the full-suite gate's timeout configurable via `hench.fullTestTimeoutMs`.
  
  It was hardcoded (5 minutes originally, raised to a measured 15 in the same
  release this ships in). However generous the constant, a suite an operator
  cannot re-budget will eventually exceed it — and overrunning
  aborts a task whose work was already done and committed. Set the key in
  `.hench/config.json` or `.n-dx.json` (the latter wins, as with every other
  hench key); 0 disables the limit. `ndx config` documents it under a new
  "Hench test-gate settings" section, alongside `hench.fullTestCommand`.
  
  A timeout is now attributable like any other gate failure. It used to return
  zero packages, so the caller counted zero failures and printed
  `0/0 package(s) failed` for a run it was about to abort; the result now carries
  a `workspace` entry naming the command, how long it was given, and the key that
  moves it.

- [#351](https://github.com/en-dash-consulting/n-dx/pull/351) [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e) Thanks [@endash-shal](https://github.com/endash-shal)! - fix(hench): stop reporting a clean dependency audit for one that never ran
  
  `runDependencyAudit` failed OPEN. Both of its steps guarded the parse on
  `stdout` being non-empty, and a command that cannot be spawned comes back from
  `exec` as exitCode 1 with empty stdout — so the parse was skipped, the all-zero
  initializer was returned untouched, and the function answered `ran: true`. The
  caller then printed `✓ No vulnerabilities or outdated packages found` for an
  audit that had executed nothing. Two bare `catch {}` blocks discarded any throw
  on the way. This was the reverse of the direction a security-adjacent check
  should fail, and worse than being loudly wrong: it was silently reassuring.
  
  Each step is now classified, and every way of failing to produce counts is
  reported as `ran: false` with a reason: never launched (naming the spawn error),
  killed on timeout, a non-zero exit with no output (carrying the stderr tail, so
  `ERR_PNPM_NO_LOCKFILE` reaches the operator), unparseable JSON, and a payload
  that parses but carries no vulnerability data — pnpm reports its own errors as
  JSON too. `exitCode 0` with no output stays a real empty report, because
  `pnpm outdated --json` prints nothing when every dependency is current.
  
  `DependencyAuditResult` now has a three-outcome contract — ran, partial, and
  inconclusive — with per-step `commands.audit` / `commands.outdated` records
  saying which half failed and why. **An inconclusive audit warns and proceeds**,
  and the reasoning is recorded on the type: the audit gates nothing today (a run
  with ten critical vulnerabilities proceeds), so a `pnpm` that will not spawn must
  not be a harder stop than the vulnerabilities themselves; the defect being fixed
  is the false clean bill of health, not the decision to continue. A future gate
  that wants to fail closed can already distinguish the state.
  
  The dead `hasIssues` computation is gone. It was this defect in miniature —
  OR-ing over counts a never-launched step had left at zero — and nothing read it.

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

- [#356](https://github.com/en-dash-consulting/n-dx/pull/356) [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop an autonomous run blocking on the lock file it just created itself.
  
  `ndx work --auto` refused to start with "Refusing to start an autonomous run
  with 1 uncommitted file(s), 0 line(s) changed in the working tree", and the tree
  read clean to anyone who checked afterwards — so the report looked
  unreproducible. The file was `.hench/locks/`, which hench creates the instant a
  run starts, before any real work happens, and removes on exit. The run blocked
  on its own bookkeeping, then erased the evidence.
  
  `hench init` already gitignores those paths, which covers a freshly initialised
  project. It does not cover a project initialised before that landed, or one
  whose `.gitignore` was edited, so the gate no longer depends on the ignore rule:
  paths hench wrote for itself are excluded from the dirty check directly.
  `.hench/config.json` is deliberately not in that set — it is meant to be
  committed, so an edit to it still stops an autonomous run.
  
  The path list now lives in one place (`HENCH_RUNTIME_ARTIFACTS`) rather than
  being written out separately by `hench init` and the gate, which are required to
  agree.
  
  The dirty check also now passes `--untracked-files=all`. Without it git collapses
  a wholly-untracked directory into one entry — a fresh project reports
  `?? .hench/`, never `?? .hench/locks/` — so the exclusion could not see what was
  inside and the run blocked anyway. It also makes the count honest: a directory of
  forty new files was previously reported as "1 uncommitted file(s)".
  
  The same exclusion applies to the post-run rollback check, where hench's own lock
  and run files should likewise never make a rollback look necessary.

- [#356](https://github.com/en-dash-consulting/n-dx/pull/356) [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop the pre-run gate blocking on hench's own lock when the project is not the
  repository root.
  
  `git status --porcelain` reports paths relative to the repository root, not to
  the directory it was invoked from. A run in `sub/` therefore sees
  `?? sub/.hench/locks/run.lock`, which does not start with `.hench/locks/`, so
  the runtime-artifact exclusion missed it and an autonomous run refused to start
  on a file hench had created moments earlier — then removed on exit, leaving
  "1 uncommitted file(s), 0 line(s) changed" against a tree that read clean by the
  time anyone looked. That is the bug the exclusion was added to fix; it simply
  never applied outside the repo root, which is where every test had put the
  project.
  
  `excludeHenchRuntimeArtifacts` now takes the project directory and resolves the
  project's position within the repo, applying that prefix to the patterns rather
  than stripping it from each line. A sibling project's `other/.hench/runs/` stays
  outside the match, since that is somebody else's uncommitted work. The parameter
  is required, so both call sites — the pre-run gate and the rollback check — are
  checked by the compiler rather than by review.
  
  Both paths are canonicalised before being subtracted. `git rev-parse` resolves
  symlinks and a project directory generally has not, so on macOS a path under
  `/var` or `/tmp` returns as `/private/var/...` — and a symlinked home or
  checkout does the same on any platform. Comparing the raw strings produced a
  `..` relative path that fell back to the old root-relative behaviour, i.e. the
  same bug, on developer machines only. This was caught by the new tests rather
  than reasoned about.
  
  Outside a repository, or with git unavailable, the prefix is empty and behaviour
  is unchanged.

- [#356](https://github.com/en-dash-consulting/n-dx/pull/356) [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop the agent prompt telling the agent the same thing twice, and make a retry
  brief say what to do differently.
  
  hench assembles one model call from two halves built in different files — the
  system prompt and the task brief — and neither could see what the other emitted.
  The duplication was invisible in either file alone and only appeared in the
  assembled envelope:
  
  - **The project block was written twice.** `buildSystemPrompt` emitted
    `## Project Info` (Project / CLI command / Validate command / Test command)
    and `formatTaskBrief` emitted `## Project` with the same four values under
    different labels. The system prompt keeps them — it also carries the
    use-the-CLI-name instruction, and it is the stable half while the brief
    changes per task.
  - **`## Rules` and `## Workflow` had become two renderings of one list.** Read
    before changing, run the tests, and the whole `git add -A` +
    `.hench-commit-msg.txt` + do-not-commit procedure each appeared in both.
    `## Rules` now holds constraints only; steps live in `## Workflow`, which
    carries the full instruction rather than half of it.
  
  `PREVIOUS FAILURE` printed the prior failure text under a heading and stopped,
  leaving the model to infer what to change — and the most available continuation
  is the approach it just watched fail. The section now names the retry, asks for
  a diagnosis before any edit, and requires an explicit statement of what is being
  done differently if the previous approach is being kept.
  
  Measured with `scripts/prompt-census.mjs --dump hench`: the assembled prompt for
  the representative task drops from 653 to 584 tokens (-10.6%), system 466 → 416
  and brief 187 → 167. Retries now cost slightly more than before by design — the
  corrective instruction is the point.
  
  One caller sends the brief without hench's system prompt: `callVerifier` in
  `lifecycle/loop.ts` pairs it with a reviewer prompt of its own. It asks whether a
  solution satisfies the acceptance criteria, which the project name and command
  list do not bear on, so it loses nothing it used.
  
  A new `prompt-non-redundancy.test.ts` asserts against the assembled envelope for
  both providers, so a fact restated across the two halves fails even though each
  file alone looks correct.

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

- [#351](https://github.com/en-dash-consulting/n-dx/pull/351) [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e) Thanks [@endash-shal](https://github.com/endash-shal)! - Charge the adversarial review pass's per-turn tokens to the run record.
  
  `runAdversarialReviewPass` added the reviewer's aggregate spend to
  `run.tokenUsage` but never merged `result.turnTokenUsage` into
  `run.turnTokenUsage` — `accumulateResult` is the only path that concats the
  per-turn array, and the review pass does not go through it.
  
  The per-turn half is the one that reaches the rollups. Rex's
  `extractHenchTokenEvents` builds its usage events from `turnTokenUsage`
  whenever that array is non-empty and then advances to the next run; it never
  falls back to the aggregate. A run carrying only the executor's turns
  therefore reports only the executor's spend, however large `tokenUsage` grew.
  
  Measured on live run 5c1e9bee (executor claude-sonnet-4-6, reviewer
  claude-opus-5): `run.tokenUsage.output` was 28,920 while all 20 per-turn
  entries were tagged sonnet and summed to 3,154 output. `ndx usage` printed the
  aggregate as its headline (29,082) and the per-turn sum as the per-command
  line (3,200) in the same report — an 89% under-report — and priced the whole
  run at Sonnet rates although roughly 25.8k of the 28.9k output tokens were
  billed to opus-5.
  
  The two halves now move together in one place, `chargeReviewToRun`. The
  reviewer's turn numbers restart at 1, so they are offset past the executor's
  highest turn to keep `turn` monotonic within a run. Entries are tagged with
  the review model, with an unresolved model (the local vendor sends no model
  flag) normalized from `""` to absent so the `turn.model ?? run.model` fallback
  downstream still engages. A reviewer that reports no per-turn data contributes
  none rather than one synthetic entry — fabricated per-turn data is
  indistinguishable from measured data once written.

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

- [#360](https://github.com/en-dash-consulting/n-dx/pull/360) [`94dc3bb`](https://github.com/en-dash-consulting/n-dx/commit/94dc3bb9b2e7e82b3d13e73059e43a78f69e30a9) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Record which n-dx produced each hench run.
  
  Several checkouts are usually live at once — a worktree per in-flight PR plus a
  linked global install — and their run records were indistinguishable, so a token
  or outcome report could not say which build the numbers came from.
  
  `RunRecord` gains two optional fields, stamped at run start by `initRunRecord`
  and by `hench record`:
  
  - `ndxVersion` — `NDX_VERSION` when an orchestrator exports it, otherwise the
    `@n-dx/hench` manifest version.
  - `cliPath` — `NDX_CLI_PATH` / `N_DX_CLI_PATH` (exported by `packages/core/cli.js`),
    falling back to `process.argv[1]`.
  
  Both are additive: records written before the fields existed load unchanged, and
  the dashboard's run detail renders each row only when its value is present. A
  failed manifest read is not memoized, so one transient error cannot pin every
  later run in the process to a missing version.

- [#351](https://github.com/en-dash-consulting/n-dx/pull/351) [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e) Thanks [@endash-shal](https://github.com/endash-shal)! - fix(hench): stop failing a run for a test suite that never started
  
  `runTestGate` inferred pass/fail from `exitCode` alone. A command that cannot
  be spawned comes back from `exec` as exitCode 1 with empty stdout and stderr —
  byte for byte what a real failing exit looks like — so the only thing separating
  "your tests failed" from "the suite never started" is `ExecResult.launched`,
  which was never read.
  
  The consequences ran well past a misleading message. In autonomous mode the gate
  failure aborted the run, which set `run.status = "failed"`, which skipped
  `updateCompletedTaskStatus` and short-circuited the commit prompt. Finished,
  committed work went unrecorded in the PRD, the loop re-selected the same task,
  and three strikes auto-cancelled it. Operators saw `✗ 0/0 package(s) failed` and
  `Test gate failed:` with nothing after the colon. On Windows without a POSIX
  shell this fired on essentially every task until b5a3a3e0 fixed shell resolution.
  
  Now:
  
  - A gate that could not be executed is reported as `ran: false` with an error
    naming the spawn failure — inconclusive, not a verdict. `TestGateResult` says
    so explicitly: check `ran` before `passed`.
  - The lifecycle treats that as inconclusive and leaves `run.status` alone, so the
    PRD write and the commit still happen, and prints a distinct message rather
    than claiming a test failure.
  - The retry loop terminates instead of spinning to the 5-attempt cap re-running a
    command that cannot launch, then failing the run for exhausting its retries.
  - A gate failure with no package results names a reason instead of ending in a
    bare colon.
  
  The same `launched` gap is fixed in `runTestsForFiles`, `runTypecheck` (cleanup
  transformations — still fails closed, since it guards a mutation, but no longer
  reports a spawn failure as type errors), and completion validation. The rex
  requirements executor folds the spawn error into stderr, since its contract has
  no field for it. `runDependencyAudit` was left annotated and tracked separately,
  because its fail-open behaviour was a design decision about a security-adjacent
  check rather than a mechanical one; it is fixed in its own changeset.

- [#351](https://github.com/en-dash-consulting/n-dx/pull/351) [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e) Thanks [@endash-shal](https://github.com/endash-shal)! - fix(hench): show the actual test failure instead of `0/0 package(s) failed`
  
  The gate threw away every diagnostic for the test command it selects by default.
  `parseVitestOutput` expected vitest JSON, but `autoDetectTestCommand` returns
  `npm run test` whenever package.json has a `test` script — most repos, and this
  one, where it runs `scripts/run-all-tests.mjs` and prints a human-readable
  summary. `JSON.parse` threw, the fallback searched only stderr while that runner
  writes its summary to stdout, and an empty array came back. The lifecycle
  rendered it as `✗ 0/0 package(s) failed` with no output to print, so a real
  failure was indistinguishable from a suite that never launched — and neither
  said anything useful.
  
  - The parser reads both streams and never returns an empty array for a run that
    produced output. When it cannot parse, it surfaces the raw output instead of
    reporting nothing.
  - Failing packages are named only from lines carrying a failure marker. Scanning
    the whole output collected every package the run mentioned, which would have
    reported five passing packages as failures alongside the one that failed.
  - Raw output is taken from stdout and stderr combined. Vitest puts `×` markers on
    stdout and the AssertionError block on stderr, and the existing helper takes
    `stdout || stderr` — so the operator was told which test failed but not why.
  - A passing run is reported as passing with no output attached, so the package
    count is honest on the happy path too.
  - Timeouts report distinctly, naming both the budget and the elapsed time and
    keeping whatever output arrived before the kill. A timeout still fails the run:
    a gate that cannot finish on freshly changed code is a reason to stop.
  
  `TEST_GATE_TIMEOUT` raised 5m → 15m. The full suite here measures 248s idle —
  83% of the old ceiling — and the gate runs while the agent's own subprocesses are
  still competing for cores. It is a hang guardrail, not a latency SLA, and the
  measurement is recorded next to the constant.
  
  Verified end to end by running the real gate against a deliberately failing test:
  the output now carries the test name, `AssertionError: expected 42 to be 43`, and
  the source line.

- [#351](https://github.com/en-dash-consulting/n-dx/pull/351) [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop the pre-run git gate counting the warm-parent session cache as operator work.
  
  `.hench/session-cache.json` is rewritten on every orientation, but it was absent from `HENCH_RUNTIME_GITIGNORE_ENTRIES` and from both ignore lists, so `git add -A` in the pre-run commit gate swept it into commits — and a later run then saw its own write as one uncommitted file and refused to start. It is now ignored, discounted by the gate, and written by `hench init`. The ignore template test additionally pins every declared runtime artifact to both ignore files, so the constant can no longer drift away from them.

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
- Updated dependencies [[`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`25d7aa6`](https://github.com/en-dash-consulting/n-dx/commit/25d7aa662c414e831fc41dbfc259db94782e0bda), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`ab8dccd`](https://github.com/en-dash-consulting/n-dx/commit/ab8dccd9fadf527a84085f079b245dbdb2dc8ce2), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13), [`25d7aa6`](https://github.com/en-dash-consulting/n-dx/commit/25d7aa662c414e831fc41dbfc259db94782e0bda), [`94dc3bb`](https://github.com/en-dash-consulting/n-dx/commit/94dc3bb9b2e7e82b3d13e73059e43a78f69e30a9), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`94dc3bb`](https://github.com/en-dash-consulting/n-dx/commit/94dc3bb9b2e7e82b3d13e73059e43a78f69e30a9)]:
  - @n-dx/rex@0.6.0
  - @n-dx/llm-client@0.6.0

## 0.5.2

### Patch Changes

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Implement the batch session strategy, so `hench.sessionStrategy: "batch"` does
  what it already claimed to.
  
  That value was documented, accepted by config, and returned by strategy
  resolution — but the run loop only acted on `"fork"`, so setting it silently
  produced cold spawns.
  
  Batching resumes the *previous task's* session rather than forking a fixed
  orientation, so the transcript accumulates. That is not a lesser fallback: it
  is the correct shape for a CLI whose resume appends rather than branches, which
  is exactly what `codex exec resume` does — it has no `--fork-session`
  equivalent. It also makes `hench.tasksPerSession` load-bearing rather than
  cosmetic, since an unbounded shared transcript costs more on every later turn
  and lets one task's framing bleed into the next.
  
  The chain lives in the session cache beside the orientation parent, because
  the run loop executes once per task and the chain has to survive between
  calls. Writes merge rather than replace, so neither strategy discards the
  other's state, and `--fresh` no longer clears a batch chain — re-orienting is
  not the same as forgetting everything. A chain advances only after a
  *completed* task: a failed task's transcript now contains the failure, and
  resuming it would start the next task inside it.
  
  Briefs after the first are prefixed with an emphatic task-boundary divider —
  naming the previous task finished, forbidding its plan from being resumed,
  demoting earlier turns to background, and telling the model to re-read files
  because the working tree has moved. Cross-task pollution is batching's known
  cost, and a subtle marker would not have addressed it.
  
  Verified against the live Claude CLI: three chained tasks all reported the same
  session id (appended, not branched), the second recalled a fact planted in the
  first, and the third could count the earlier tasks. The codex leg is captured
  as a follow-up rather than shipped unverified — that adapter has no session
  handling yet, and its session-id event shape could not be confirmed here.

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Wire the batch session strategy to the Codex CLI.
  
  Codex is the vendor batching most benefits: it has no `--fork-session`
  equivalent, so resuming the previous task's thread is its only route out of
  per-task cold starts. The strategy resolution and the chain bookkeeping were
  already vendor-neutral; two pieces were missing.
  
  The adapter now emits `codex exec resume <id>` when given a `resumeSessionId`,
  instead of always opening a fresh `exec`. That branch deliberately passes no
  policy flags: `codex exec resume` accepts neither `-s/--sandbox` nor
  `--approve-for-me`, and passing either aborts the spawn on argument parsing —
  sandbox and approval policy belong to the thread being resumed. It never uses
  `--last`, which resolves to the newest recorded session *globally* and would
  let any other codex run on the machine capture the chain.
  
  Session-id extraction moved onto the adapter as `extractSessionId`, replacing a
  hardcoded `session_id` lookup in the run loop. The key differs per vendor, and
  codex's was verified against codex-cli 0.147.0 rather than assumed — it arrives
  as `thread_id` on a single `thread.started` event. `session_id` appears only in
  the on-disk rollout file, which is a different format from the `--json` stream;
  a reasonable guess would have been wrong. Resuming re-emits the same id, so the
  chain keeps counting one thread instead of restarting every task.
  
  Adapters that declare no `extractSessionId` fall back to the previous
  `session_id` behaviour.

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

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Fix the full-suite gate skipping runs that changed files — including every run
  the adversarial review pass had just repaired.
  
  The gate read `filesChanged` from the model's own summary of what it had done,
  with a git fallback that only fired when the loop recorded no tool calls at
  all. The Claude CLI always records tool calls, so on the default path the
  fallback never ran and an empty summary meant the gate skipped, reporting "no
  files modified" for runs that had modified files. Review-pass repairs could
  not be seen either way: they happen in a separate spawn, after the summary is
  parsed.
  
  Changed files are now derived from git, against the commit the run started
  from rather than HEAD. That baseline matters: on the autoCommit path the
  executor commits its own work before the gate runs, so a HEAD-relative diff
  reports nothing and the gate would skip the very run it should test. The
  pre-run baseline sees committed work and still-uncommitted reviewer repairs
  alike, plus newly untracked files, excluding untracked paths that were already
  present when the run started (those are the user's, not the run's).
  
  Discovery returns "git could not answer" distinctly from "nothing changed", so
  a repo without git leaves the previous model-reported list in place instead of
  being overridden by a guess. Untracked files are enumerated with
  `--untracked-files=all` so a new directory yields its individual files: the
  gate aggregates per file path, and a bare `src/` names no file and maps to no
  package.

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Bound the context handed to a task: `--context-file`, sibling lists, inherited
  requirements, and `workflow.md`.
  
  A brief is rebuilt and re-sent for every task and every retry, so anything
  unbounded in it is a cost multiplied by the whole loop — and three of its
  sections grew with the *project* rather than with the task. Sibling lists are
  now capped at 20 and inherited requirements at 25, `workflow.md` is trimmed at
  4,000 characters, and `--context-file` — read straight off disk with no bound,
  while `ndx work` pipes the entire CONTEXT.md plus PRD tree through it — is
  trimmed at 24,000 characters with a warning naming the file.
  
  Inherited requirements are also deduplicated. `collectRequirements` walks the
  whole parent chain, so a constraint restated at several levels arrived once per
  level; the nearest-parent copy is kept, since its attribution is the more
  specific one.
  
  Every cap reports what it dropped, with the omitted count and the total. That
  matters more here than the numbers: an agent that cannot tell an absent
  constraint from an unmentioned one will confidently act as though it does not
  exist. `workflow.md` is trimmed at a line boundary for the same reason — a
  mid-line cut would turn "do not delete X" into a complete-looking different
  rule.

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Complete light-tier routing: move classification to the light tier, and give
  the two unguarded light calls real output contracts.
  
  `sourcevision`'s classification batches now resolve through the `code.classify`
  task class. This is the last of the audit's routing-map flips and the safest of
  them: a fixed-size batch goes in, an enum-constrained list comes out, unknown
  paths and unknown archetype ids are already dropped per item, and a prompt
  degradation ladder already handles parse failures — so a wrong answer costs one
  dropped classification.
  
  Routing a call to the cheapest adequate model is only a safe trade while bad
  output stays detectable, and two light-routed calls had nothing checking them.
  
  The commit-subject call feeds `git commit -m` directly, and previously took the
  first non-empty line and sliced it to 100 characters — so a fenced block, a
  "Sure! Here's a subject:" preamble, or a markdown bullet would have been
  committed into the repository's history. It now goes through a contract that
  strips those tics and enforces one line within the documented 72-character
  bound, falling back to the generic message when nothing usable survives:
  refusing to commit would be worse than committing under a generic subject.
  
  The body-merge call was worse — whatever the model returned was written verbatim
  as the surviving PRD item's description, so an empty answer or a JSON blob would
  have been persisted as the item's body. It now validates, and *throws* on
  failure rather than repairing: `reshape` already treats body merge as
  best-effort and keeps the existing description, which beats persisting a
  preamble or a sentence cut in half by a length cap.
  
  The other six light-routed sites were audited and already had contracts — zod
  schemas for renames, clarify rounds and the assessment pass, and proposal
  parsing with count checks for the consolidation guard. A new integration test
  pins the resolved model for every class in the routing map, in both directions:
  the light routes must be light, and the agent loop, proposal generation, and
  deep enrichment must not be.

- [#347](https://github.com/en-dash-consulting/n-dx/pull/347) [`f0cf5d3`](https://github.com/en-dash-consulting/n-dx/commit/f0cf5d3bab556b80251a47206ad5fdc0ee587e93) Thanks [@jeremylumanbailey](https://github.com/jeremylumanbailey)! - Fix Codex provider spawning codex exec --full-auto, which the Codex CLI removed entirely. compileCodexPolicyFlags now emits --sandbox workspace-write for the default execution policy instead of the removed flag.

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Commit adversarial-review repairs on the autoCommit path instead of orphaning
  them in the working tree.
  
  On `--yes`/auto runs the executor commits its own work before the review pass
  runs, the reviewer is barred from committing, and the completion-metadata
  commit stages only `.rex/prd_tree` — so a must-fix repair the reviewer applied
  in-session was owned by nobody and got swept into whatever commit happened
  next (observed end-to-end in the review-pass verification).
  
  The reviewer spawn is now bracketed by working-tree snapshots (dirty paths →
  content hash), and the diff — exactly what the reviewer changed, never
  pre-existing dirt — is recorded on the run as `review.repairedFiles` and
  committed on the autoCommit path as a dedicated pathspec commit referencing
  the run and task (`review.repairCommit`). Interactive runs are unchanged: the
  commit prompt already sweeps repairs into the task's commit. A repair commit
  that cannot be made is reported with the leftover paths, never thrown — an
  uncommitted repair is an inspection burden, not a broken task.

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Add the warm-parent session foundation: `--fork-session` support, the
  orientation session cache, and the session-strategy config keys.
  
  The Claude CLI adapter gains `forkSession`, emitting `--fork-session` after
  `--resume` so a spawn can inherit a parent transcript under a new session id
  without mutating the parent. Forking without a session to fork from is
  suppressed rather than passed through — it would claim a fork that never
  happened.
  
  A new `agent/lifecycle/session-cache.ts` owns which orientation session
  exists and whether it is still safe to fork. Finding a parent is permissive
  (absent, unreadable, or corrupt cache files are all simply a miss, costing one
  orientation spawn); *using* one is strict, because a stale hit would have
  every task in a loop inherit an orientation describing a repo that has since
  changed. A parent is rejected, with a named reason, when the sourcevision
  analysis fingerprint changes, when it ages past `hench.parentMaxAgeHours`,
  when the vendor or model differs from the one it was built under, or when
  `--fresh` is requested.
  
  New config: `hench.sessionStrategy` (`fork` | `batch` | `cold`),
  `hench.tasksPerSession` (default 4), and `hench.parentMaxAgeHours` (default
  24), documented in `ndx config --help`. Strategy resolution degrades rather
  than errors: forking needs a CLI that resumes by session id, so other vendors
  and `provider=api` resolve to `cold`.
  
  No spawn behavior changes yet — the orientation pass and fork wiring that
  consume this land next.

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Bound the spawns one task can make, and retry by resuming the failed session
  rather than cold-restarting it.
  
  **Breaking-ish behaviour change:** plan-mode re-spawns now consume the retry
  budget. Previously they were a separate per-attempt allowance, so four retries
  against up to three plan re-spawns each could reach twelve cold spawns for a
  single task — every one re-paying the harness prompt, the project
  instructions, and the repo re-exploration. Making them additive means a task
  that spends its budget entering plan mode gets correspondingly fewer failure
  retries than it did before.
  
  A hard ceiling sits on top of the retry budget, defaulting to 8 and
  configurable via `hench.maxSpawnsPerTask`. The two layers are not redundant:
  some re-spawn paths deliberately *avoid* charging the retry budget, because
  nothing was learned about the task — a plan-mode interception, the
  stale-parent fork fallback. The ceiling counts every spawn regardless of why
  it happened, so no future re-spawn path can reintroduce unbounded
  multiplication by simply not asking. It is checked before spawning, so it
  refuses to spend rather than reporting that the spending already happened, and
  hitting it fails the task with the full breakdown.
  
  Transient failures on the Claude CLI now retry by resuming the failed session
  — a plain resume, not a fork, since branching off the failure would leave the
  retry without the transcript it exists to continue. The cold-restart retry
  notice is suppressed on those retries: a resumed session *was* the previous
  attempt, so telling it that files from a prior attempt still exist and to check
  the current state before redoing work restates what it just did, and grows the
  prompt on every retry. Vendors with no resume on this path keep cold retries
  and keep the notice.
  
  Runs now record `spawnCount` and `spawnBreakdown`, so `ndx usage` can report
  retry overhead — a task that took four spawns to succeed reads differently
  from one that took one, and six plan re-spawns call for a different fix than
  six failure retries.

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

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop calling a failed non-must-fix capture an unrepaired must-fix.
  
  `unresolvedFindings` returns two different things: must-fix findings the pass
  could not repair, and findings of any verdict whose action failed. The review
  warning reported the combined count as "N must-fix finding(s) were not
  repaired", so run 4b4526c5 — whose single unresolved finding was a low/should-fix
  whose PRD capture failed — warned of an unrepaired must-fix. Counting failures
  toward alarm is deliberate; labelling them all must-fix overstates the severity,
  and a warning that cries wolf stops being read.
  
  `classifyUnresolved` now partitions the two, and a failed must-fix lands in the
  must-fix bucket only, so the buckets never double-count. `formatUnresolvedWarning`
  emits one line per reason, and is a pure function beside `formatReviewSummary`
  rather than an inline string in the run loop — the wording was previously
  untested, which is how the mislabel shipped.
  
  `run.review` gains `unrepairedMustFixCount` and `failedActionCount`.
  `unresolvedCount` keeps its meaning as the combined headline, with its doc
  comment corrected: it had claimed to be a must-fix count.

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Fork task spawns from a warm orientation session instead of cold-starting
  every task.
  
  A cold task spawn spends its first turns rediscovering the repo — layout,
  build and test commands, conventions — and pays that again on every retry and
  every task in a `--loop`. Hench now runs that once, in a read-only orientation
  session, and spawns each task as a fork of it (`--resume <parent>
  --fork-session`), so tasks arrive already oriented and every fork presents the
  same prefix.
  
  The orientation prompt is deliberately task-free: mention one task in it and
  every fork gets a different prefix, and the first task's framing leaks into
  the rest of the loop. Orientation is also read-only three times over — stated
  in the system prompt, restated in the task prompt, and spawned in `plan` mode
  — because that transcript is inherited by everything downstream.
  
  `cliLoop` runs once per task, so the cache, not loop plumbing, is what makes
  orientation happen once per loop; it also persists across separate `ndx work`
  invocations within the TTL. `ndx work --fresh` discards it, applied once at
  the start of a run rather than per task, so a loop re-orients exactly once.
  
  Two failure modes are handled deliberately. Orientation never fails a run: a
  spawn that errors, throws, or reports no session id simply yields no parent
  and tasks spawn cold. And because a cached parent is validated against its own
  metadata rather than the vendor's session store, a parent the CLI has since
  forgotten would otherwise fail every task in the loop — so the first failed
  fork drops the cache, disables forking for the rest of the run, and re-spawns
  cold without consuming retry budget.
  
  Runs record `parentSessionId` when they forked, making the saving auditable.
  Forking requires a CLI that resumes by session id, so other vendors and
  `provider=api` continue to spawn cold.
- Updated dependencies [[`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`f0cf5d3`](https://github.com/en-dash-consulting/n-dx/commit/f0cf5d3bab556b80251a47206ad5fdc0ee587e93), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec)]:
  - @n-dx/rex@0.5.2
  - @n-dx/llm-client@0.5.2

## 0.5.1

### Patch Changes

- [#332](https://github.com/en-dash-consulting/n-dx/pull/332) [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce) Thanks [@endash-shal](https://github.com/endash-shal)! - Assisted skill runs now record what they cost, instead of zero.
  
  `hench record` writes the run entry for work driven through a skill rather than a spawned agent. Those entries carried empty token usage, on the stated grounds that "Claude Code does not expose its own token consumption to the running skill". That holds for the tool surface and not for the filesystem: Claude Code writes a JSONL transcript per session in which every assistant message carries the API's `usage` object, and it exports `CLAUDE_CODE_SESSION_ID` to the tools it runs. So the numbers were readable all along, and `ndx usage` plus the dashboard's per-item rollup were under-reporting every skill-driven task by its entire cost.
  
  Usage is now read from that transcript by default. Two things make the attribution honest rather than merely non-zero:
  
  - **Only the delta.** One session routinely completes several tasks — the session this was built in completed four — so a per-record session total would count the same tokens once per task. A watermark per session lives in `.hench/usage-cursors/`, and each record claims only what accumulated since the last one. It survives transcript compaction by falling back from message uuid to a count, and says when it did.
  - **Only after the work started.** The watermark cannot help the FIRST record in a session, which would otherwise claim everything spent before the task began. Measured against a live session: 549 messages and 127M cache-read tokens for one task. `--startedAt` now doubles as the earliest spend a record may claim, and `/ndx-work` captures it when it marks the task in progress.
  
  Precedence is explicit `--input-tokens`/`--output-tokens`/`--cache-*-tokens` flags, then the transcript, then zeros. A missing or unreadable transcript never fails the record — an unrecorded run is worse than one missing its tokens — and the command reports which happened. `--no-tokens` opts out; `--session` and `--transcript` override discovery.
  
  The `assisted` flag keeps its meaning as provenance (skill vs agent) rather than "no usage", and `turns` is now the transcript's message count, which is a real API-call count.
  
  Skills that mutate state — `/ndx-work`, `/ndx-capture`, `/ndx-plan`, `/ndx-reshape`, `/ndx-config` — record their runs as a documented step. Planning-style skills record against `skill:<name>`, which `get_token_usage` reports in its existing `orphans` bucket: work that produced many items should not be charged to one of them.
  
  Also fixes a test-isolation hazard this created. `CLAUDE_CODE_SESSION_ID` is exported to `pnpm test` as well, so the suite began reading the ambient live transcript and asserting against numbers that change between runs — green in CI, unreproducible locally. `tests/setup-session-env.js` clears it in every worker, the same shape as the existing `setup-color-env.js` and for the same reason.

- [#332](https://github.com/en-dash-consulting/n-dx/pull/332) [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce) Thanks [@endash-shal](https://github.com/endash-shal)! - Make the tests' `sh`-on-PATH dependency explicit instead of failing opaquely.
  
  `sh` is absent from a stock Windows PATH — it ships with Git for Windows, which Git Bash exposes and PowerShell/cmd.exe do not. Tests that spawn `sh -c` therefore passed from Git Bash and failed from PowerShell on the same commit, and no failure message mentioned a shell: the orphan test reported `expected false to be true` after burning a 5s wait, because the grandchild that never started also never wrote its pid. Two of these were investigated as suspected regressions during a merge before the shell was identified as the variable.
  
  The audit found more than the two files that prompted it: **28 shell-dependent cases across 5 files**, of which 21 were failing and **5 were passing vacuously** — a case asserting "nothing was written after the timeout" is trivially satisfied when nothing ever ran, and hench's `reports exit code on failure without output` is satisfied by a spawn that failed to launch. Those were green on machines where the behaviour was never exercised, which is the worse half of this bug.
  
  Each site now skips with `sh` named, via one helper per suite boundary, all delegating to the production `isExecutableOnPath` probe. The `sh` indirection itself is preserved, not removed: libuv puts every non-detached child it spawns on Windows into a global job object, so spawning `node` directly would reap the tree for free and make the tests vacuous — which is how an earlier version of the orphan test managed to prove nothing.
  
  For hench the skip says more, because there `sh` is not scaffolding: `run_command` and the post-task test runner spawn `sh -c` on *every* platform, so a machine without `sh` cannot run those tools at all. The skip records which product capability went unverified rather than implying a test artifact.
  
  Also: shell spawns in tests no longer discard their own failure. `stdio: "ignore"` is about the child's output, and with the spawn error thrown away an unresolvable shell looked identical to a surviving orphan. Full inventory and the rules for adding a new shell-spawning test are in `tests/shell-spawn-inventory.md`.

- [#341](https://github.com/en-dash-consulting/n-dx/pull/341) [`2bb6a4c`](https://github.com/en-dash-consulting/n-dx/commit/2bb6a4c240e61aa34bf0d240e7ffc26c7e5a4dab) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Route mechanical single-shot LLM calls to the light model tier. In rex, `spawnClaude()` gains an optional task-weight parameter (default `"standard"`), and sibling renames, group renames, body merges, the consolidation guard, the granularity assessment pass, guided clarify rounds, and the post-prune consolidation pass now resolve the vendor's light-tier model (e.g. haiku) when no explicit model is given. In hench, pre-run commit-message generation resolves the light tier instead of the run's standard model. An explicit `--model` flag (or a per-vendor `lightModel` config for the light tier) still overrides tier resolution, and the active tier is surfaced in vendor-header/spinner output ("light tier").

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

- [#343](https://github.com/en-dash-consulting/n-dx/pull/343) [`e02a5fe`](https://github.com/en-dash-consulting/n-dx/commit/e02a5fee539a091a456a17994fa5e8d0ba491558) Thanks [@endash-shal](https://github.com/endash-shal)! - `hench record --no-tokens` now burns the suppressed spend instead of deferring it to the next record.
  
  The `--no-tokens` branch returned before the transcript was read, so the session watermark never advanced: in one session, `record --task=A --no-tokens` followed by a normal `record --task=B` silently rolled A's entire spend into B's record and B's PRD-item rollup. The flag's plain reading — and the existing precedent of the explicit `--*-tokens` path, which advances the watermark because "that spend is now accounted for" — is that suppressed spend is attributed to nothing.
  
  Now the transcript is still read under `--no-tokens` and the watermark advances past the suppressed messages; the record keeps its zeros and its note says how many messages were discarded. A transcript problem never fails a `--no-tokens` record (the caller asked for no usage at all), and `hench record --help` states the discard semantics.

- [#332](https://github.com/en-dash-consulting/n-dx/pull/332) [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce) Thanks [@endash-shal](https://github.com/endash-shal)! - A run file that cannot be read is no longer treated as a run file that changed.
  
  Both change detectors trust mtime only once it is older than the filesystem's timestamp granularity, and inside that window compare a hash of the bytes instead. `hashFile` returns null when the read fails, and both docblocks promised the caller treats that as "no usable hash" rather than as a change. Neither caller did: the comparison guarded the *previous* hash against null but not the new one, so a previously-hashed file whose read now failed compared `"abc" !== null` and was reported modified.
  
  In the web aggregator that was the expensive direction to get wrong. "Modified" means subtract-then-re-read, and when the re-read failed too the contribution was dropped outright — so a momentarily unreadable run file silently lost its tokens from the per-task aggregate until something else touched it. Absence of evidence became a deletion. The hench detector only reports the change without mutating an accumulator, so the cost there was a spurious change flag.
  
  Both now require *both* hashes to be usable before a difference counts. mtime and size already agree at that point, so nothing suggests a rewrite — only that this scan could not check, which is not the same thing. Each side gained a test that injects the read failure (reproducing it from the filesystem is platform-specific; the branch is not) and asserts the file's tokens survive it, with a precondition check so it cannot pass vacuously when no hash was being carried.
  
  Fixed in both copies together, as the twins' shared rule requires. Note for anyone tracing this: there is no parity test between these two detectors and there was never meant to be — `incremental-task-usage.ts` explains why they are deliberately unshared and unpaired, unlike the `quoteWindowsToken` twins.

- [#343](https://github.com/en-dash-consulting/n-dx/pull/343) [`e02a5fe`](https://github.com/en-dash-consulting/n-dx/commit/e02a5fee539a091a456a17994fa5e8d0ba491558) Thanks [@endash-shal](https://github.com/endash-shal)! - `hench record` no longer silently claims a whole session when its usage window is missing or malformed.
  
  `--startedAt` doubles as the usage window: the earliest spend a record may claim. Two paths quietly widened that window to the entire transcript. An unparseable value — `--startedAt=25/08/2026`, the shape a locale-formatted `Get-Date` produces — was accepted and discarded, taking the same branch as no window at all. And omitting the flag on a session's first record (the CLI help's own first example) claimed every usage-bearing message the session had, with the total reported as plain fact; measured while building the feature, that was 549 messages and 127M cache-read tokens attributed to one PRD item.
  
  Now an unparseable `--startedAt`/`--since` is a hard error naming the flag — the precedent `--turns=abc` already set — instead of an accepted no-op. A genuinely windowless first record still writes (recording a whole session is legitimate when the whole session was the task), but warns first, naming the message count it is about to claim and pointing at `--startedAt`. `hench record --help` states both behaviors, and its first example now passes `--startedAt`.
  
  The one behavior change to scripts: a sloppy timestamp that used to be ignored now fails the command. That is the point — the silent path put wrong numbers in `get_token_usage` and `ndx usage` with nothing marking them suspicious.

- [#335](https://github.com/en-dash-consulting/n-dx/pull/335) [`1f6f17c`](https://github.com/en-dash-consulting/n-dx/commit/1f6f17c32b0ae387ab0e927688ce71ad6859fb3b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Stamp `actor` (git `user.name`/`user.email` → OS username → `"unknown"`) and `host` (`os.hostname()`) on every `RunRecord` at run start, for both agent-loop runs and assisted `hench record` runs. Both fields are additive on the v1 schema — existing run files without them still parse. `hench show`/`status` and the run-complete summary surface the actor.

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

- [#332](https://github.com/en-dash-consulting/n-dx/pull/332) [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce) Thanks [@endash-shal](https://github.com/endash-shal)! - Review follow-ups on session usage recording and the adversarial-review skill.
  
  - **The usage watermark can no longer rewind.** When the newest scanned transcript entry carried no `uuid`, the cursor kept the previous `lastUuid` while `consumed` advanced past it — and `lastUuid` wins on the next read, so everything between the two was claimed twice. The uuid watermark is now dropped when the tail has none, so the count governs and nothing is re-claimed. Latent rather than live (real transcripts stamp a uuid on every usage-bearing entry), but `uuid` is typed optional and the input is untrusted JSON parsed line-by-line, and the failure mode was silent inflation of exactly the number this module exists to make trustworthy.
  - **`CLAUDE_CONFIG_DIR` is honoured when locating the transcript.** `resolveTranscriptPath` accepted a `configDir` option but nothing outside its own test passed one, so a user who relocated their Claude config tree silently recorded zero tokens. The environment variable is now consulted between the explicit option and the `~/.claude` default.
  - **Transcript discovery probes with `stat` instead of a full read.** The existence probe read the whole file and threw the bytes away; the caller then read it again — twice the I/O on transcripts that reach tens of MB.
  - **`ndx-adversarial-review` stages only what it wrote.** Its commit step inherited the house `git add -A`, but this skill's diff mode takes the dirty working tree as its review subject, so unscoped staging swept the user's in-progress work into a commit attributed to the review. It now runs `git add .rex/prd_tree/` and scopes its porcelain check the same way; the other committing skills, which never take a dirty tree as input, keep `git add -A`.
- Updated dependencies [[`1f6f17c`](https://github.com/en-dash-consulting/n-dx/commit/1f6f17c32b0ae387ab0e927688ce71ad6859fb3b), [`a1ab6cc`](https://github.com/en-dash-consulting/n-dx/commit/a1ab6cc90d5ae171fddcc623c670a1e1c0df2a12), [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce), [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce), [`e02a5fe`](https://github.com/en-dash-consulting/n-dx/commit/e02a5fee539a091a456a17994fa5e8d0ba491558), [`2bb6a4c`](https://github.com/en-dash-consulting/n-dx/commit/2bb6a4c240e61aa34bf0d240e7ffc26c7e5a4dab), [`a7b3227`](https://github.com/en-dash-consulting/n-dx/commit/a7b3227e42f778bedb0e19343cf42443f545c167), [`e02a5fe`](https://github.com/en-dash-consulting/n-dx/commit/e02a5fee539a091a456a17994fa5e8d0ba491558), [`e02a5fe`](https://github.com/en-dash-consulting/n-dx/commit/e02a5fee539a091a456a17994fa5e8d0ba491558), [`1f6f17c`](https://github.com/en-dash-consulting/n-dx/commit/1f6f17c32b0ae387ab0e927688ce71ad6859fb3b), [`a1ab6cc`](https://github.com/en-dash-consulting/n-dx/commit/a1ab6cc90d5ae171fddcc623c670a1e1c0df2a12), [`e02a5fe`](https://github.com/en-dash-consulting/n-dx/commit/e02a5fee539a091a456a17994fa5e8d0ba491558), [`cfdd3b5`](https://github.com/en-dash-consulting/n-dx/commit/cfdd3b5d3f53ad7e6a032fa855ba66a359818be9)]:
  - @n-dx/rex@0.5.1
  - @n-dx/llm-client@0.5.1

## 0.5.0

### Patch Changes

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

- [#328](https://github.com/en-dash-consulting/n-dx/pull/328) [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4) Thanks [@endash-shal](https://github.com/endash-shal)! - Agent prompts and task briefs now reference the project's resolved CLI command name (cli.name from .n-dx.json, default "n-dx") instead of hardcoding it — system prompt Project Info names the CLI, the brief's Project section carries it, and task-selection error suggestions use it.

- [#298](https://github.com/en-dash-consulting/n-dx/pull/298) [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad) Thanks [@endash-shal](https://github.com/endash-shal)! - Deliver the Codex agent prompt via stdin instead of as a positional argv argument. The Codex CLI adapter previously passed the entire `SYSTEM:`/`TASK:` prompt (bounded at 400 KB) as the last `codex exec` argument, which exceeds the OS `ARG_MAX` for a single argv element and crashed real task briefs with `E2BIG` — a primary reason Codex runs were unusable. The adapter now appends `-` and writes the prompt to stdin, matching the Claude adapter and the `@n-dx/llm-client` Codex provider.

- [#298](https://github.com/en-dash-consulting/n-dx/pull/298) [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad) Thanks [@endash-shal](https://github.com/endash-shal)! - Make Codex quota/token reporting behave sanely under `codex login` (session auth). The quota path required `OPENAI_API_KEY` and matched usage by exact model id, which broke the primary Codex auth flow — session auth never sets an API key (the CLI provider even deletes it), so quota was silently skipped and token retrieval returned not-found for real accounts.
  
  - **Session-auth quota notice:** when Codex is the active vendor and no API key is present, `checkQuotaRemaining` now surfaces a clear `quota unavailable — codex login (session auth) — set OPENAI_API_KEY or llm.codex.api_key for quota` entry instead of silently emitting nothing. `QuotaRemaining` gains an optional `notice` field rendered by `formatQuotaLog`.
  - **Dated deployment ids:** Codex token retrieval now matches the OpenAI usage `model` field tolerantly (`modelMatches`/`stripModelDateSuffix`), so dated deployment ids such as `gpt-5-codex-2025-03-01` resolve to the configured base id `gpt-5-codex`. Matching uses equality after date-stripping, so prefix-sharing models (`gpt-4o` vs `gpt-4o-mini`) never collide.

- [#298](https://github.com/en-dash-consulting/n-dx/pull/298) [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad) Thanks [@endash-shal](https://github.com/endash-shal)! - Wire Codex text-format token accounting into the event-pipeline close path. When `config.useEventPipeline` was enabled, the two non-JSON `catch` blocks in `spawnWithAdapter`'s close handler were empty, unlike the legacy path which falls back to `parseCodexCliTokenUsage`. Because `codex --json` emits JSONL, `JSON.parse(fullStdout)` always throws, so enabling the event pipeline silently zeroed Codex token/credit accounting. Both catch blocks now recover token usage from the text-format summary line and push a `token_usage` event into the accumulator.

- [#316](https://github.com/en-dash-consulting/n-dx/pull/316) [`c5fdbed`](https://github.com/en-dash-consulting/n-dx/commit/c5fdbed684ee91e1b6ceeb77b64bbb3f12b98600) Thanks [@stevemikedan](https://github.com/stevemikedan)! - fix(hench): commit task-completion metadata on the autoCommit path, and stop dropping `fullTestCommand` from config ([#302](https://github.com/en-dash-consulting/n-dx/issues/302))
  
  On the `autoCommit` path the agent commits its own code mid-run and `performCommitPromptIfNeeded` is a no-op, so the completion/resolution metadata written to `.rex/prd_tree` by `updateCompletedTaskStatus` was never committed — it orphaned in the working tree and tripped the next run's pre-run commit gate. `finalizeRun` now calls a focused `commitCompletionMetadata` helper (autoCommit + completed only) that stages `.rex/prd_tree` and commits it in a small dedicated second commit, leaving a clean tree. The non-autoCommit path is unchanged (it already stages PRD files alongside the code), guarded by a staged-diff check so no spurious second commit is created.
  
  Separately, `HenchConfigSchema` was missing `fullTestCommand`, so Zod stripped the key on parse and `loadConfig` returned it as `undefined` — the full-suite test gate always fell back to auto-detect even when `.hench/config.json` set the command. The field is now declared in the schema.

- [#279](https://github.com/en-dash-consulting/n-dx/pull/279) [`18b36f7`](https://github.com/en-dash-consulting/n-dx/commit/18b36f73c0b18bdf508b956e3fb42e5bbf5aeabd) Thanks [@endash-shal](https://github.com/endash-shal)! - Add a pre-run commit gate to `hench run` / `ndx work`. Once per invocation (before the work loop begins, not per iteration), if the working tree has pre-existing uncommitted changes and the session is interactive, hench shows the diff stat plus an LLM-proposed commit message and prompts to **commit** (stage + commit with the standard N-DX trailers, then proceed), **stop** (abort before running), or **proceed** (start with changes left uncommitted). This keeps a user's in-progress edits from being folded into hench's own commits.
  
  Autonomous runs (`--auto`/`--loop`/`--epic-by-epic`) can't prompt without stalling an unattended loop, so a dirty working tree makes them **abort by default** rather than silently absorb the pre-existing changes. Pass the new `--allow-dirty` flag to start an autonomous run against a dirty tree anyway. Clean trees, `--yes` runs, and other non-interactive sessions proceed without prompting as before.

- [#317](https://github.com/en-dash-consulting/n-dx/pull/317) [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92) Thanks [@endash-shal](https://github.com/endash-shal)! - Make the hench pre-run commit gate size-aware with configurable thresholds.
  
  The gate now measures change magnitude (dirty file count plus lines changed vs HEAD via `git diff --numstat`, shared helper `measureChangeMagnitude`) instead of reacting only to a non-empty dirty list. Two new persisted settings under `hench.git.*` (`.hench/config.json`, editable via `ndx config`):
  
  - **`hench.git.checkpointThreshold`** (default: 200, 0 disables) — at/above this many changed lines, the interactive prompt warns about the change size and defaults to committing a checkpoint instead of proceeding. Below the threshold, behavior is unchanged.
  - **`hench.git.requireCleanTree`** (default: false) — refuse to start against a dirty tree: the interactive prompt drops the "proceed" option and non-interactive runs (`--yes`, piped) abort.
  
  Autonomous runs (`--auto`/`--loop`/`--epic-by-epic`) keep today's behavior — abort on any dirty tree unless `--allow-dirty` — but the refusal now reports the measured magnitude. `--allow-dirty` takes precedence over both config settings for a single run (flag > config > defaults). Documented in `hench run --help` and `ndx config --help`.

- [#316](https://github.com/en-dash-consulting/n-dx/pull/316) [`c5fdbed`](https://github.com/en-dash-consulting/n-dx/commit/c5fdbed684ee91e1b6ceeb77b64bbb3f12b98600) Thanks [@stevemikedan](https://github.com/stevemikedan)! - fix(hench): make parent auto-completion self-healing so cascades are no longer silently lost ([#293](https://github.com/en-dash-consulting/n-dx/issues/293))
  
  During `hench run --auto --loop`, a child task could be persisted as `completed` while the parent auto-completion cascade was silently dropped — leaving parent features stuck `pending` with every child done, and no reconciliation path to recover. The cause: in `toolRexUpdateStatus` the `status_updated` log append and the cascade shared the caller's single best-effort `try/catch`, so a log-append failure after the child's status write cancelled the cascade; and the cascade was event-driven (`findAutoCompletions` walks only the triggering item's ancestor chain), so a missed cascade was never retried.
  
  Two changes:
  
  - **rex:** add `reconcileAutoCompletions(items)` — a whole-tree, bottom-up sweep that completes every parent whose children are all terminal (`completed`/`deferred`), independent of any single trigger item. It self-heals parents whose earlier cascade was lost. Exported from `public.ts`.
  - **hench:** in `toolRexUpdateStatus`, wrap the `status_updated` append in its own try/catch so a log failure can no longer cancel the cascade, and drive the cascade with `reconcileAutoCompletions` (via `rex-gateway`) for whole-tree healing. Cascade failures in `updateCompletedTaskStatus` and the finalize path are now recorded in `run.diagnostics.notes` instead of a console-only warning.

- [#317](https://github.com/en-dash-consulting/n-dx/pull/317) [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92) Thanks [@endash-shal](https://github.com/endash-shal)! - Make the `rollbackOnFailure` revert **prompt-only** — a failed run never discards work without an express, per-run confirmation. On an interactive TTY, a failed run prompts `Revert N uncommitted file(s)? [y/N]` (defaults to **No**); only an explicit yes reverts — and even then the revert stays scoped ([#303](https://github.com/en-dash-consulting/n-dx/issues/303)): tracked changes are reverted via `git reset`/`checkout`, but untracked removal is limited to files the agent created this run (diffed against the pre-run baseline); pre-existing untracked work is never deleted. Declining preserves the working tree.
  
  Non-interactive runs — autonomous (`--auto`/`--loop`/`--epic-by-epic`), `--yes`, and non-TTY/CI — have no channel for a per-run confirmation, so they **never** revert on failure: the working tree is left exactly as-is and the uncommitted files are reported. This replaces the previous unattended auto-revert. `--no-rollback` / `hench.rollbackOnFailure: false` still suppresses the prompt entirely. PRD status reset on failure is unchanged.

- [#329](https://github.com/en-dash-consulting/n-dx/pull/329) [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop `RunChangeDetector` from missing a same-length run-file rewrite.
  
  It decided whether a run file had changed by comparing mtime + size, which misses a whole class of edit on Windows: file timestamps advance in ticks, so a rewrite of the same LENGTH inside one tick leaves both values identical. Measured on NTFS — 163 of 200 back-to-back same-size rewrites produced a byte-identical `mtimeMs`, with gaps between consecutive distinct mtimes running up to 10ms. An equal-length edit to a run record (a taskId or status swap) therefore kept its stale contribution until some later change forced a re-read. ext4 records nanoseconds, which is why Linux never showed it.
  
  mtime is now trusted only once it is older than a granularity bound. Inside that window the snapshot also carries a hash of the file's bytes and detection compares that; the hash is dropped as soon as the mtime ages out, so the steady state stays stat-only. The two new checkpoint fields are optional, so a checkpoint written by an earlier version still loads — its mtime is old by definition, so the absence of a hash correctly means "trustworthy".
  
  This is the same defect fixed in web's `IncrementalTaskUsageAggregator`. The two implementations are deliberately kept as documented twins rather than sharing a helper: no module both packages can import is an appropriate home for a filesystem utility, and — unlike the `quoteWindowsToken` twin — these two never need to agree with each other, so there is nothing for a parity test to assert. Each side carries its own `utimes`-pinned test for the hazard instead.

- [#316](https://github.com/en-dash-consulting/n-dx/pull/316) [`c5fdbed`](https://github.com/en-dash-consulting/n-dx/commit/c5fdbed684ee91e1b6ceeb77b64bbb3f12b98600) Thanks [@stevemikedan](https://github.com/stevemikedan)! - fix(hench): scope failure rollback to agent-created files and honor `--no-rollback` on review rejection ([#303](https://github.com/en-dash-consulting/n-dx/issues/303))
  
  Rollback on run failure previously ran a blanket `git clean -fd`, deleting **every** untracked file in the working tree — including the user's pre-existing scratch, `.env`, and other hidden files that git had never tracked and could not recover. It also reverted unconditionally when a reviewer rejected changes, ignoring the `--no-rollback` flag entirely.
  
  `revertChanges` now captures a baseline of untracked files before the agent runs (`captureBaselineUntracked`, mirroring `captureStartingHead`) and removes **only** the untracked files the agent created during that run, via a scoped `git clean -fd -- <paths>`. Pre-existing untracked files are never touched. When no baseline is available it deletes nothing (safe fallback). Tracked-file changes are still reverted via `git reset` + `git checkout` (recoverable from history). The review-rejection path now honors `rollbackOnFailure`/`--no-rollback` and reuses the same interactive confirmation prompt as the failure path. The baseline is threaded through both the API/Gemini (`loop.ts`) and CLI (`cli-loop.ts`) run loops.

- [#298](https://github.com/en-dash-consulting/n-dx/pull/298) [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad) Thanks [@endash-shal](https://github.com/endash-shal)! - Reconcile Codex model identifiers across the config surface. Removed the dead `gpt-5.4mini` legacy alias from `LEGACY_CODEX_MODEL_ALIASES` (its target `gpt-5.4-mini` is already a direct catalog model and the non-hyphen key was never a shipped ID). The remaining legacy brand IDs (`gpt-5-codex`, `gpt-5.1-codex-max`, `gpt-5.1-codex-mini`) now match the orchestration-tier list in `init-llm.js`, with cross-reference comments pinning the two tiers together. Updated the hench vendor-compatibility error hint from the outdated `gpt-4o, o1` to current Codex models (`gpt-5.5, gpt-5.4-mini`).

- [#328](https://github.com/en-dash-consulting/n-dx/pull/328) [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4) Thanks [@endash-shal](https://github.com/endash-shal)! - Self-heal and n-dx workflow visibility in the dashboard. The dashboard can now run and observe the full n-dx flow: self-heal with live iteration/phase progress and a stop control, full sourcevision analysis with async progress, rex fix/reshape/CI actions with dry-run previews, a Commands reference with inline run triggers, and views for the previously UI-less requirements, adaptive-optimization, and activity-log APIs. Command references throughout the dashboard and hench prompts resolve from the project's detected CLI name.

- [#330](https://github.com/en-dash-consulting/n-dx/pull/330) [`1146047`](https://github.com/en-dash-consulting/n-dx/commit/11460479eb2c3806de00fd3fb5a4e42e1164b056) Thanks [@endash-shal](https://github.com/endash-shal)! - Local-loop tasks reset to pending on infra failures (retryable instead of deferred), `--reset-deferred` documented in hench help, and single-item PATCH via the web API restores startedAt/completedAt timestamping and status validation.

- [#334](https://github.com/en-dash-consulting/n-dx/pull/334) [`4206697`](https://github.com/en-dash-consulting/n-dx/commit/42066975f4b7ffcec402df7446d2a0101ff929c6) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Security and modernization pass over all dependencies. Resolves all 45 `pnpm audit` findings (2 critical, 16 high) via updated direct dependencies and refreshed pnpm overrides (hono, @hono/node-server, fast-uri, ip-address, js-yaml, nanoid, postcss, qs, vite, ws, body-parser). Modernizes major tooling: TypeScript 6.0, vitest 4.1.10, ink 7, ora 9, jsdom 30, esbuild 0.28, @modelcontextprotocol/sdk 1.30, @anthropic-ai/sdk 0.117, changesets 3. Raises the supported Node.js floor from 18 to 22 (Node 18 and 20 are both end-of-life; CI already runs Node 22).

- [#299](https://github.com/en-dash-consulting/n-dx/pull/299) [`ab24172`](https://github.com/en-dash-consulting/n-dx/commit/ab241723f3822cca76e801d4628289b3c45b0b84) Thanks [@stevemikedan](https://github.com/stevemikedan)! - Harden CLI spawning on Windows so launching `.cmd` shims (claude, codex, rex) no longer fails. Node can't spawn a `.cmd` directly (post-CVE-2024-27980), and the previous `shell: process.platform === "win32"` workaround triggered the `[DEP0190]` deprecation and broke on paths containing spaces.
  
  - **New `spawnCli` helper** (`@n-dx/llm-client`) routes CLI binaries through `cmd.exe /d /s /c` with `windowsVerbatimArguments` and never uses `shell:true`. Argument quoting follows the Microsoft ArgvQuote / cross-spawn rules (unconditional quoting, backslash-run doubling before quotes, embedded-quote doubling) so paths with spaces and tokens with cmd.exe metacharacters (`& | < > ^ ( )`) are handled. The orchestration tier (`@n-dx/core`) carries an equivalent `win-spawn.js` twin (it cannot import `@n-dx/llm-client`), kept in lockstep by a cross-package parity test.
  - **All CLI-binary spawn sites** are routed through the helper: the claude and codex providers, the hench agent loop and its adapters, the `ndx config` CLI-path validator, `ndx pair-programming`'s reviewer, and sourcevision's `rex` invocations.
  - **Prompts are delivered via stdin** for the codex hench adapter and the pair-programming reviewer (previously passed as an argv token), preventing multi-line prompt truncation and command injection through `cmd.exe`.
  - **`diagnoseCliInvocation`** produces an actionable message when a CLI binary is missing or not invokable — distinguishing a not-found binary, a configured absolute path that doesn't exist, and a binary present on PATH but failing to run — and works from the close/non-zero-exit path on Windows (where a missing `.cmd` never raises `ENOENT`). Detection is anchored to the spawned binary so a legitimate run's own error output isn't misclassified.
  - A **regression guard test** fails CI if any CLI spawn site reintroduces the `shell:true` + args (`DEP0190`) pattern.
  
  No behavior change on macOS or Linux.
- Updated dependencies [[`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92), [`c5fdbed`](https://github.com/en-dash-consulting/n-dx/commit/c5fdbed684ee91e1b6ceeb77b64bbb3f12b98600), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`18b36f7`](https://github.com/en-dash-consulting/n-dx/commit/18b36f73c0b18bdf508b956e3fb42e5bbf5aeabd), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`1146047`](https://github.com/en-dash-consulting/n-dx/commit/11460479eb2c3806de00fd3fb5a4e42e1164b056), [`ea75b8d`](https://github.com/en-dash-consulting/n-dx/commit/ea75b8d45ea03d20a1844855a97b19c80f31a328), [`21283a2`](https://github.com/en-dash-consulting/n-dx/commit/21283a22fcd2b68d5f016fe923e49908c141ebf0), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`4206697`](https://github.com/en-dash-consulting/n-dx/commit/42066975f4b7ffcec402df7446d2a0101ff929c6), [`261c839`](https://github.com/en-dash-consulting/n-dx/commit/261c839396af3063f1d0f9a50657e86dd275a22d), [`ab24172`](https://github.com/en-dash-consulting/n-dx/commit/ab241723f3822cca76e801d4628289b3c45b0b84), [`261c839`](https://github.com/en-dash-consulting/n-dx/commit/261c839396af3063f1d0f9a50657e86dd275a22d)]:
  - @n-dx/llm-client@0.5.0
  - @n-dx/rex@0.5.0

## 0.4.6

### Patch Changes

- [#243](https://github.com/en-dash-consulting/n-dx/pull/243) [`925d9a8`](https://github.com/en-dash-consulting/n-dx/commit/925d9a846e35ca8cbd98084ff5aa0152bc486f99) Thanks [@dnaniel](https://github.com/dnaniel)! - Record `/ndx-work` task execution in hench run history ([#271](https://github.com/en-dash-consulting/n-dx/issues/271)). The `/ndx-work` skill drove tasks through Claude Code without spawning hench, so the work left no `.hench/runs/` entry and was invisible to run history and `ndx usage`. A new `hench record` command writes a lightweight run record (task id, title, status, summary, timestamps, model) marked `assisted`, and the skill now calls it as a final step. Because Claude Code does not expose its own token consumption to a running skill, assisted records carry empty token usage and an `assisted` flag so analytics can distinguish them from genuine hench runs rather than reading them as anomalies; the skill also surfaces this caveat to the user.

- [#269](https://github.com/en-dash-consulting/n-dx/pull/269) [`545d611`](https://github.com/en-dash-consulting/n-dx/commit/545d611c9a47a372ada5e9b65f2a48d034d37482) Thanks [@en-drza](https://github.com/en-drza)! - Introduced animated carolinaBlue loader and aesthetic DX improvements for long-running status and work commands.

- [#239](https://github.com/en-dash-consulting/n-dx/pull/239) [`b9570fd`](https://github.com/en-dash-consulting/n-dx/commit/b9570fd2d7528c6e315f1a1fc6b3aa33e8537da2) Thanks [@endash-shal](https://github.com/endash-shal)! - Added Google integration

- Updated dependencies [[`925d9a8`](https://github.com/en-dash-consulting/n-dx/commit/925d9a846e35ca8cbd98084ff5aa0152bc486f99), [`579d831`](https://github.com/en-dash-consulting/n-dx/commit/579d831018b949938f6ad18a0a637315a2b9b352), [`be3b1d9`](https://github.com/en-dash-consulting/n-dx/commit/be3b1d98f70e6df6b031ed023fb7f8f5a96dba6a), [`545d611`](https://github.com/en-dash-consulting/n-dx/commit/545d611c9a47a372ada5e9b65f2a48d034d37482), [`b9570fd`](https://github.com/en-dash-consulting/n-dx/commit/b9570fd2d7528c6e315f1a1fc6b3aa33e8537da2)]:
  - @n-dx/llm-client@0.4.6
  - @n-dx/rex@0.4.6

## 0.4.5

### Patch Changes

- [#222](https://github.com/en-dash-consulting/n-dx/pull/222) [`75fe836`](https://github.com/en-dash-consulting/n-dx/commit/75fe8361174f0913d21b8cb7d393dca05cf5fa0f) Thanks [@endash-shal](https://github.com/endash-shal)! - reduce code size, improve skills for claude

- Updated dependencies [[`75fe836`](https://github.com/en-dash-consulting/n-dx/commit/75fe8361174f0913d21b8cb7d393dca05cf5fa0f), [`6bdf00b`](https://github.com/en-dash-consulting/n-dx/commit/6bdf00b7af631518bbb829bb89160638b500507b)]:
  - @n-dx/llm-client@0.4.5
  - @n-dx/rex@0.4.5

## 0.4.4

### Patch Changes

- Updated dependencies []:
  - @n-dx/rex@0.4.4
  - @n-dx/llm-client@0.4.4

## 0.4.3

### Patch Changes

- [#229](https://github.com/en-dash-consulting/n-dx/pull/229) [`2a754b2`](https://github.com/en-dash-consulting/n-dx/commit/2a754b21efed8738ce798eb1cc231d34e668efa0) Thanks [@dnaniel](https://github.com/dnaniel)! - Republish via npm Trusted Publishing. 0.4.2 was bumped in source but never
  made it to the registry because the original NPM_TOKEN-based publish in
  the Release run for [#227](https://github.com/en-dash-consulting/n-dx/issues/227) returned E404. Workflow now uses OIDC; this
  changeset moves all six packages to 0.4.3 so they get published with
  provenance attestation.
- Updated dependencies [[`2a754b2`](https://github.com/en-dash-consulting/n-dx/commit/2a754b21efed8738ce798eb1cc231d34e668efa0)]:
  - @n-dx/llm-client@0.4.3
  - @n-dx/rex@0.4.3

## 0.4.2

### Patch Changes

- [#224](https://github.com/en-dash-consulting/n-dx/pull/224) [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8) Thanks [@dnaniel](https://github.com/dnaniel)! - Stop assuming every project is JS/TS during `hench init`.

  - Detect Swift projects (`Package.swift`, `*.xcodeproj`, `*.xcworkspace`) and
    apply a Swift guard profile: `allowedCommands: ["swift", "make",
"xcodebuild", "xcrun", "git"]`, Swift-aware blocked paths
    (`.build/`, `DerivedData/`, `Pods/`, `Carthage/`), and longer timeouts to
    fit Xcode build times. Adds `"swift"` to `ProjectLanguage`.
  - `autoDetectTestCommand` now prefers a Makefile `validate` target over the
    raw language toolchain — a strong "project author wrapped the full gate
    here" signal — and falls back to per-language defaults for Swift (`swift
test`), Cargo (`cargo test`), Go (`go test ./...`), and Python (`pytest`)
    before giving up.

  Net effect: on a Swift codebase with a `make validate` gate, `ndx init`
  yields a usable `.hench/config.json` with the right toolchain allowed AND
  the resolver picks up `make validate` automatically — no manual
  `hench.fullTestCommand` override needed.

- [#206](https://github.com/en-dash-consulting/n-dx/pull/206) [`d278f05`](https://github.com/en-dash-consulting/n-dx/commit/d278f0506c94ae8bce068f770caa450e07a3330e) Thanks [@endash-shal](https://github.com/endash-shal)! - Rework the PRD context graph, harden the hench run loop, and add LLM auto-failover.

  **PRD context graph (web)** — Top-down progressive-disclosure layout with folder-tree
  visual style; shape-based nodes for epic/feature/task/subtask; click-through opens the
  Rex task detail panel with subtree highlighting. Hierarchy is now driven from
  `.rex/prd_tree/` paths.

  **Hench run loop** — Per-task attempt tracking, completed tasks excluded from
  selection, and the loop advances immediately on success. The `no-plan-mode` rule is
  embedded in the agent system prompt; autonomous runs (`--auto` / `--loop` /
  `--epic-by-epic`) default to `acceptEdits`. New
  `docs/contributing/run-loop-invariants.md`.

  **LLM auto-failover** — New `llm.autoFailover` flag with vendor-specific failover
  chains; `hench run` restores the original config after a failover attempt. Model
  resolution honours top-level `llm.model` → `llm.{vendor}.model` → tier default.

  **Rex storage** — PRD tree rewritten to canonical `index.md`-per-folder layout with
  single-child compaction and atomic leaf-to-folder promotion for subtasks. Timestamped
  snapshots before structural migrations; cross-PRD duplicate detection in `reshape`.

  **CLI / DX** — New `ndx tree` command and tree-formatted `rex status`; `ndx self-heal`
  gains a pre-execution approval gate with `selfHeal.autoConfirm`. Obfuscated-code commit
  blocker added.

- Updated dependencies [[`29bd146`](https://github.com/en-dash-consulting/n-dx/commit/29bd14608135ee9b0ae1168f77226113436da67a), [`29bd146`](https://github.com/en-dash-consulting/n-dx/commit/29bd14608135ee9b0ae1168f77226113436da67a), [`d278f05`](https://github.com/en-dash-consulting/n-dx/commit/d278f0506c94ae8bce068f770caa450e07a3330e), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`29bd146`](https://github.com/en-dash-consulting/n-dx/commit/29bd14608135ee9b0ae1168f77226113436da67a), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8)]:
  - @n-dx/llm-client@0.4.2
  - @n-dx/rex@0.4.2

## 0.4.1

### Patch Changes

- [#201](https://github.com/en-dash-consulting/n-dx/pull/201) [`d512d05`](https://github.com/en-dash-consulting/n-dx/commit/d512d05fe8726aafa635f04b98275dc2520482e4) Thanks [@endash-shal](https://github.com/endash-shal)! - Adding auto-changing llm models for long runs, self-heal improvements and bug fixes.

- Updated dependencies [[`d512d05`](https://github.com/en-dash-consulting/n-dx/commit/d512d05fe8726aafa635f04b98275dc2520482e4)]:
  - @n-dx/llm-client@0.4.1
  - @n-dx/rex@0.4.1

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

### Patch Changes

- Updated dependencies [[`4de9d46`](https://github.com/en-dash-consulting/n-dx/commit/4de9d46036963129b0e962e1c9aed7e0b9d87262)]:
  - @n-dx/llm-client@0.4.0
  - @n-dx/rex@0.4.0

## 0.3.4

### Patch Changes

- [#197](https://github.com/en-dash-consulting/n-dx/pull/197) [`3aabfef`](https://github.com/en-dash-consulting/n-dx/commit/3aabfefc59c0e6246767e1af0ee4e0ddf0ce8307) Thanks [@endash-shal](https://github.com/endash-shal)! - added more documentation changes

- Updated dependencies [[`3aabfef`](https://github.com/en-dash-consulting/n-dx/commit/3aabfefc59c0e6246767e1af0ee4e0ddf0ce8307)]:
  - @n-dx/llm-client@0.3.4
  - @n-dx/rex@0.3.4

## 0.3.3

### Patch Changes

- Updated dependencies []:
  - @n-dx/rex@0.3.3
  - @n-dx/llm-client@0.3.3

## 0.3.2

### Patch Changes

- [#186](https://github.com/en-dash-consulting/n-dx/pull/186) [`015b06a`](https://github.com/en-dash-consulting/n-dx/commit/015b06ad9fde134cee0f9a45e4fb310fa7a5fddd) Thanks [@endash-shal](https://github.com/endash-shal)! - new PRD structure and smaller fixes

- Updated dependencies [[`015b06a`](https://github.com/en-dash-consulting/n-dx/commit/015b06ad9fde134cee0f9a45e4fb310fa7a5fddd)]:
  - @n-dx/rex@0.3.2
  - @n-dx/llm-client@0.3.2

## 0.3.1

### Patch Changes

- Updated dependencies []:
  - @n-dx/rex@0.3.1
  - @n-dx/llm-client@0.3.1

## 0.3.0

### Patch Changes

- [#167](https://github.com/en-dash-consulting/n-dx/pull/167) [`9ce5ee5`](https://github.com/en-dash-consulting/n-dx/commit/9ce5ee50f9c2a8f90099f2a0fed17475441d55c7) Thanks [@endash-shal](https://github.com/endash-shal)! - more documentation additions and sourcevision token optimizations

- [#168](https://github.com/en-dash-consulting/n-dx/pull/168) [`04c8310`](https://github.com/en-dash-consulting/n-dx/commit/04c8310e0ea15eb329b4839b71518d015f5f755f) Thanks [@endash-shal](https://github.com/endash-shal)! - Vendor-aware batch construction and response handling in self-heal

  - **`llm-client`**: Add `VENDOR_CONTEXT_CHAR_LIMITS` — per-vendor safe prompt size constants (claude: 640K chars, codex: 400K chars) derived from each vendor's context window.
  - **`hench/summary.ts`**: Recognise Codex CLI tool names (`shell`, `str_replace_editor`, `create_file`) in `buildRunSummary`. Fixes IC-1: file-change tracking now works for Codex runs.
  - **`hench/cli-loop.ts`**: Bound the brief text to `VENDOR_CONTEXT_CHAR_LIMITS[vendor]` before each dispatch. Uses the vendor/model resolver from `llm-gateway` rather than a Claude-specific constant.
  - **`hench/shared.ts`**: When `toolCalls` is empty in self-heal mode, fall back to `git diff --name-only HEAD` to populate `filesChanged`. Fixes IC-2: the mandatory test gate now runs for Codex (which does not emit structured tool events).

- [#165](https://github.com/en-dash-consulting/n-dx/pull/165) [`60c684e`](https://github.com/en-dash-consulting/n-dx/commit/60c684e42a97f12c22ee83a0ad299ade64c57589) Thanks [@endash-shal](https://github.com/endash-shal)! - Added more documentation, small fixes and increased base timeout

- [#168](https://github.com/en-dash-consulting/n-dx/pull/168) [`04c8310`](https://github.com/en-dash-consulting/n-dx/commit/04c8310e0ea15eb329b4839b71518d015f5f755f) Thanks [@endash-shal](https://github.com/endash-shal)! - Added more codex fixes, added full codex integration and other smaller fixes

- Updated dependencies [[`9ce5ee5`](https://github.com/en-dash-consulting/n-dx/commit/9ce5ee50f9c2a8f90099f2a0fed17475441d55c7), [`04c8310`](https://github.com/en-dash-consulting/n-dx/commit/04c8310e0ea15eb329b4839b71518d015f5f755f), [`60c684e`](https://github.com/en-dash-consulting/n-dx/commit/60c684e42a97f12c22ee83a0ad299ade64c57589), [`04c8310`](https://github.com/en-dash-consulting/n-dx/commit/04c8310e0ea15eb329b4839b71518d015f5f755f)]:
  - @n-dx/llm-client@0.3.0
  - @n-dx/rex@0.3.0

## 0.2.3

### Patch Changes

- [#155](https://github.com/en-dash-consulting/n-dx/pull/155) [`46184f2`](https://github.com/en-dash-consulting/n-dx/commit/46184f2130fef7c6394a2dba1581e3c350b3b817) Thanks [@endash-shal](https://github.com/endash-shal)! - model and quality of experience improvements

- Updated dependencies [[`46184f2`](https://github.com/en-dash-consulting/n-dx/commit/46184f2130fef7c6394a2dba1581e3c350b3b817)]:
  - @n-dx/llm-client@0.2.3
  - @n-dx/rex@0.2.3

## 0.2.2

### Patch Changes

- Updated dependencies [[`deb1b73`](https://github.com/en-dash-consulting/n-dx/commit/deb1b731a25ae3b97e833ecff82b5fa5e9045bba)]:
  - @n-dx/llm-client@0.2.2
  - @n-dx/rex@0.2.2

## 0.2.1

### Patch Changes

- [#126](https://github.com/en-dash-consulting/n-dx/pull/126) [`6c88d23`](https://github.com/en-dash-consulting/n-dx/commit/6c88d237f83594c4877f0f975b383e880fd656bf) Thanks [@dnaniel](https://github.com/dnaniel)! - Fix ndx work failing when .hench/runs/ directory is missing after a fresh clone. Add generated rex files to .gitignore on init. Exclude source map files from published packages.

- Updated dependencies [[`6c88d23`](https://github.com/en-dash-consulting/n-dx/commit/6c88d237f83594c4877f0f975b383e880fd656bf)]:
  - @n-dx/rex@0.2.1
  - @n-dx/llm-client@0.2.1

## 0.2.0

### Patch Changes

- Updated dependencies []:
  - @n-dx/rex@0.2.0
  - @n-dx/llm-client@0.2.0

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

- Updated dependencies [[`616c799`](https://github.com/en-dash-consulting/n-dx/commit/616c799ef0ef2ed9f96acadb6ba5540270a07a82), [`d940a48`](https://github.com/en-dash-consulting/n-dx/commit/d940a48af8ca288642efebf90a5786ee59bf6a88), [`9c2963f`](https://github.com/en-dash-consulting/n-dx/commit/9c2963fcb95e9e80c4702878c958f486bf5f9fbb), [`17e486a`](https://github.com/en-dash-consulting/n-dx/commit/17e486a391d85a65e62d231539bff0a2ee212dc8)]:
  - @n-dx/rex@0.1.9
  - @n-dx/llm-client@0.1.9

## 0.1.8

### Patch Changes

- Updated dependencies [[`e83e960`](https://github.com/en-dash-consulting/n-dx/commit/e83e9601f179855b69d49a3557ce1b29bdc082f9)]:
  - @n-dx/rex@0.1.8
  - @n-dx/llm-client@0.1.8
