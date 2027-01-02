# @n-dx/core

## 1.0.5

### Patch Changes

- [#1314](https://github.com/en-dash-consulting/n-dx/pull/1314) [`ab27c3a`](https://github.com/en-dash-consulting/n-dx/commit/ab27c3aa6d2c23ab16949b104e051bdec0bf9cf3) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx` commands and the dashboard server no longer stop at startup when they inherit an `NDX_PARENT_PID` naming a finished process while the program that started them is still running.
  
  This happened only to a process started with a Node IPC channel, such as through `fork()`. An open channel now proves the real starter may be alive, so the stale pid is ignored and only the channel closing stops the process. A process with such a channel whose starter died while it was still loading still stops itself and its children if the starter's pid no longer answers. If the pid still answers, it stops only when the starter also marked the channel as its own in `NDX_PARENT_CHANNEL`.

- [#1311](https://github.com/en-dash-consulting/n-dx/pull/1311) [`9dc5a9d`](https://github.com/en-dash-consulting/n-dx/commit/9dc5a9d9a8674d0e7917866d11a8f0c2ca4990f6) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx start --here --background` names the port the new dashboard really uses when it moves past another project's dashboard.
  
  Before, it could name a port that another process took before the server started, while the URL below it named the right one. The line is now printed once the server is listening. If the server fails to start, the output still says why it moved. The warning about a taken port no longer calls a port `ndx` picked itself the requested one.

- [#1311](https://github.com/en-dash-consulting/n-dx/pull/1311) [`5585a57`](https://github.com/en-dash-consulting/n-dx/commit/5585a573c319a3be63ed6168b889a5491d954b77) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx start --here --background` says which port and PID the dashboard runs on when it cannot write its PID file.
  
  The command still fails with the write error. Before, that error was all it printed, although the server was already running and `ndx start stop` could not find it.

- [#1311](https://github.com/en-dash-consulting/n-dx/pull/1311) [`5585a57`](https://github.com/en-dash-consulting/n-dx/commit/5585a573c319a3be63ed6168b889a5491d954b77) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx start --here` no longer moves the dashboard to a port that browsers refuse to open, such as 6000.
  
  With port 5999 taken, it moved to 6000, and the link it printed failed in every browser. It now takes the next free port that browsers open, here 6001. A port you choose with `--port` or `web.port` is still used as given.

- [#1314](https://github.com/en-dash-consulting/n-dx/pull/1314) [`cd1b12e`](https://github.com/en-dash-consulting/n-dx/commit/cd1b12ed2b1437a31493aa3e2e6df188931c8db0) Thanks [@ryrykeith](https://github.com/ryrykeith)! - On Windows, `ndx` now warns that the process tree may still be running when `taskkill` fails to stop a command.
  
  A `taskkill /T /F` that exits non-zero while the command is still running means the tree walk failed, and the fallback targets only the direct child. `@n-dx/llm-client`'s `terminateProcessTree` now reports that kill as incomplete, naming taskkill and its exit code, and `ndx`'s own shutdown prints the same warning. A non-zero exit after the command had already exited is taskkill's usual "process not found" race and still counts as a complete kill.

- [#1314](https://github.com/en-dash-consulting/n-dx/pull/1314) [`c6fb2ec`](https://github.com/en-dash-consulting/n-dx/commit/c6fb2ec3585a239426f5d3132d97f85240f95a5d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - On macOS and Linux, a dashboard server or its `sv analyze` run now shuts down cleanly when its starter is killed, instead of crashing the next time it prints.
  
  The starter held the reading ends of the process's stdout and stderr, so after it died a write failed with `EPIPE` and the process exited with code 1. A process that watches its starter now ignores `EPIPE` on its own two streams. The server finishes its graceful shutdown. A running analysis stops its child processes, records that it was stopped and exits with code 143. On Windows the server and the analysis are force-stopped along with their child processes, so neither shutdown runs there.
  
  The agent process (`hench`) under `ndx work` is not covered. `ndx` itself watches the dashboard and ignores `EPIPE`, but `hench` writes to the same broken pipes through inherited output and can still crash before it records the run as cancelled.
  
  Any other output error still surfaces as before, and a process that watches nothing is unchanged.

- [#1314](https://github.com/en-dash-consulting/n-dx/pull/1314) [`d714813`](https://github.com/en-dash-consulting/n-dx/commit/d714813b6218d8991d608d23237cff96ec0597ad) Thanks [@ryrykeith](https://github.com/ryrykeith)! - An `ndx work` or `sv analyze` run started by the dashboard now stops if the dashboard dies while the run is still loading, instead of sometimes running forever.
  
  A dead starter's process id can still answer: on macOS and Linux until its own parent collects it, and on Windows once another process reuses the id. The child took that as a sign the id was inherited from elsewhere and stopped watching. n-dx's own Node launchers, which give the child an IPC channel, now also mark it as theirs by setting `NDX_PARENT_CHANNEL` to the same pid as `NDX_PARENT_PID`. A marked child, a dashboard server included, treats that channel's close as the starter's death whatever the id says. Without the mark, a child whose starter died during loading keeps running if the id still answers. Servers started by hand, by `ndx start` or by the hub are unaffected.
- Updated dependencies [[`6f07567`](https://github.com/en-dash-consulting/n-dx/commit/6f075678b3a98b9462bf2005f9edf8d06b51e3ca), [`4492a71`](https://github.com/en-dash-consulting/n-dx/commit/4492a713991d2e7d33396470c8ee90fa6ea9c9a9), [`36ff7fd`](https://github.com/en-dash-consulting/n-dx/commit/36ff7fdedf526a9ddbcf190d7bc79c5e921ee90c), [`986d303`](https://github.com/en-dash-consulting/n-dx/commit/986d303cf029a56715ec02c368ca201d0c287630), [`e9b0880`](https://github.com/en-dash-consulting/n-dx/commit/e9b08808de420e68f2b8a153e0f9d4ee0d75b5a5), [`0cbde5f`](https://github.com/en-dash-consulting/n-dx/commit/0cbde5f4db3434802c03be6a77449566a419b238), [`4a28837`](https://github.com/en-dash-consulting/n-dx/commit/4a28837bb776902ebeb4d7405bc68894e66bd13f), [`9dc5a9d`](https://github.com/en-dash-consulting/n-dx/commit/9dc5a9d9a8674d0e7917866d11a8f0c2ca4990f6), [`457c887`](https://github.com/en-dash-consulting/n-dx/commit/457c887ef49bd9c1950a3862e972e77fe5f7ec31), [`ab27c3a`](https://github.com/en-dash-consulting/n-dx/commit/ab27c3aa6d2c23ab16949b104e051bdec0bf9cf3), [`cd1b12e`](https://github.com/en-dash-consulting/n-dx/commit/cd1b12ed2b1437a31493aa3e2e6df188931c8db0), [`c6fb2ec`](https://github.com/en-dash-consulting/n-dx/commit/c6fb2ec3585a239426f5d3132d97f85240f95a5d), [`d714813`](https://github.com/en-dash-consulting/n-dx/commit/d714813b6218d8991d608d23237cff96ec0597ad), [`d2ed0cd`](https://github.com/en-dash-consulting/n-dx/commit/d2ed0cd89390d71616edd1164e0bfda78a850d43), [`394bb14`](https://github.com/en-dash-consulting/n-dx/commit/394bb14f7faed419165b7628e2fcf5459dc8a7c9)]:
  - @n-dx/hench@1.0.5
  - @n-dx/llm-client@1.0.5
  - @n-dx/rex@1.0.5
  - @n-dx/web@1.0.5
  - @n-dx/graview@1.0.5
  - @n-dx/sourcevision@1.0.5

## 1.0.4

### Patch Changes

- [#1263](https://github.com/en-dash-consulting/n-dx/pull/1263) [`7681e36`](https://github.com/en-dash-consulting/n-dx/commit/7681e3625b2a2f4bc8eaba6a795210a29041fdaa) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Internal: CI warns, without failing, when the committed sourcevision analysis is more than 30 days or 1,000 commits old; the new check script is allowlisted to run `git`.

- [#1276](https://github.com/en-dash-consulting/n-dx/pull/1276) [`a75295b`](https://github.com/en-dash-consulting/n-dx/commit/a75295ba493cb0da6c0e1469a43889931390f02a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Claude now defaults to `claude-sonnet-5-6` for standard work and `claude-opus-5-6` for the heavy tier, the reviewer and the `opus` alias, at unchanged prices.
  
  Action needed: `claude-opus-5-6` requires 30-day data retention. A zero-data-retention organization pins the previous model with `ndx config llm.tiers.claude.heavy claude-opus-5-5 .` and `ndx config llm.reviewModel claude-opus-5-5 .`.
  
  Models you configured yourself are unchanged, and `claude-opus-5-5` and `claude-sonnet-5-5` stay selectable and priced. `ndx init` lists both 5.6 models, with Sonnet 5.6 recommended. Unrecorded models are now priced as Sonnet 5.6, at the same rates as before.
  
  With no `llm.effort` rule, Claude API requests send `high` effort to `claude-opus-5-6` and `claude-opus-5-5` and none to other models, so the standard tier now runs Sonnet 5.6 at its API default of `medium`. Set an `llm.effort` rule to choose another level.

- [#1305](https://github.com/en-dash-consulting/n-dx/pull/1305) [`d39d897`](https://github.com/en-dash-consulting/n-dx/commit/d39d89775fcdc549d96507fbacd1cd62fcd5de3e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work` now uses GPT-6.3 Astra by default for heavy Codex tasks and heavy reviews.
  
  Action needed: If your account lacks GPT-6.3 Astra, run `ndx config llm.tiers.codex.heavy gpt-6.2-astra .` to keep the previous heavy default.
  
  Standard work and routine reviews still use GPT-6.2 Sol. Light work still uses GPT-6 Luna. Existing model pins stay in effect.
- Updated dependencies [[`4488c78`](https://github.com/en-dash-consulting/n-dx/commit/4488c78b551e09ee9212eba7913b635c22bc2f80), [`b998cf8`](https://github.com/en-dash-consulting/n-dx/commit/b998cf8641484714f024d655632d32aba1f21c04), [`1c908ff`](https://github.com/en-dash-consulting/n-dx/commit/1c908ffd920fa6842142f3bdb6cbcc5188ebcb70), [`a75295b`](https://github.com/en-dash-consulting/n-dx/commit/a75295ba493cb0da6c0e1469a43889931390f02a), [`d39d897`](https://github.com/en-dash-consulting/n-dx/commit/d39d89775fcdc549d96507fbacd1cd62fcd5de3e), [`2cf2d13`](https://github.com/en-dash-consulting/n-dx/commit/2cf2d13fcf35003e5c6dd5e419f222ff02fdeda4), [`e03f6c6`](https://github.com/en-dash-consulting/n-dx/commit/e03f6c6363e419822810398294e57c110e3b934b), [`432d5f3`](https://github.com/en-dash-consulting/n-dx/commit/432d5f3494d6cb8ade9be0484d56f04a9ad9dfa8), [`fd2d9dd`](https://github.com/en-dash-consulting/n-dx/commit/fd2d9ddd3790a09a20cc0619126685151c0a7c64), [`16121a9`](https://github.com/en-dash-consulting/n-dx/commit/16121a9a868e2e54e6f6060aae07891135c0612c), [`e30f182`](https://github.com/en-dash-consulting/n-dx/commit/e30f18203eb84b2daca339cff4a0d845fc39c403), [`a1af654`](https://github.com/en-dash-consulting/n-dx/commit/a1af654ee903615fe0cafe9227c880b7802fcee1), [`0ced14d`](https://github.com/en-dash-consulting/n-dx/commit/0ced14d19973a1bc6d9d26f573959e1aa34bc0d5), [`0204551`](https://github.com/en-dash-consulting/n-dx/commit/0204551e947343fbf8ef048449acbc8d259ea5cc), [`a0953b9`](https://github.com/en-dash-consulting/n-dx/commit/a0953b9b218ec21a5893f78bd468c204f3b0e556), [`9ddabdb`](https://github.com/en-dash-consulting/n-dx/commit/9ddabdb463aa3d910cdf4eaa91477de989a9a873), [`147b2d2`](https://github.com/en-dash-consulting/n-dx/commit/147b2d2f828129cdae418a287a52743f3d1c333d), [`78d2ea8`](https://github.com/en-dash-consulting/n-dx/commit/78d2ea88cd00d74c7b56a2332c6c5288ad2b6570)]:
  - @n-dx/llm-client@1.0.4
  - @n-dx/rex@1.0.4
  - @n-dx/sourcevision@1.0.4
  - @n-dx/web@1.0.4
  - @n-dx/hench@1.0.4
  - @n-dx/graview@1.0.4

## 1.0.3

### Patch Changes

- Updated dependencies [[`57dabb4`](https://github.com/en-dash-consulting/n-dx/commit/57dabb4ecd7deea508cf1e9f968d349026d6871d), [`55dd59d`](https://github.com/en-dash-consulting/n-dx/commit/55dd59d81f50148dbad65b09101cafdeffd9a83e), [`ec02f6d`](https://github.com/en-dash-consulting/n-dx/commit/ec02f6dd9656a21e66ded3d48f2522e25c8b725c), [`367e742`](https://github.com/en-dash-consulting/n-dx/commit/367e74286faad5aca955b796463bd362c56622ac)]:
  - @n-dx/hench@1.0.3
  - @n-dx/llm-client@1.0.3
  - @n-dx/rex@1.0.3
  - @n-dx/sourcevision@1.0.3
  - @n-dx/web@1.0.3
  - @n-dx/graview@1.0.3

## 1.0.2

### Patch Changes

- [#1109](https://github.com/en-dash-consulting/n-dx/pull/1109) [`08e5d80`](https://github.com/en-dash-consulting/n-dx/commit/08e5d80d8c3d8900cf1ee40d05fff4599c09c82e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze --help` and `sv analyze --help` now list `--narrate` and say what the default mode, `--narrate`, `--fast` and `--deep` each send to a model.
  
  A new "Model use" section says that the default run sends code facts to the configured model: file paths and roles, the zone structure, each file's leading doc comment and the project's rule documents, but never whole source files. `--fast` sends nothing. `--deep` analyses each sub-package first and adds no model use of its own. `ndx analyze --help` also lists `--wait` now, and no longer describes `--deep` as AI enrichment.

- [#1109](https://github.com/en-dash-consulting/n-dx/pull/1109) [`ceb7b7c`](https://github.com/en-dash-consulting/n-dx/commit/ceb7b7cf8e54a0256e1f26ead099bb49072d9b7a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze` now runs in a repository `ndx init` never touched, and writes nothing outside its own output folder.
  
  The output folder is created where init would put it: `.ndx/sourcevision/`, or `.sourcevision/` beside legacy `.rex`, `.hench` or `.n-dx.json` state. `ndx status`, `ndx work` and the other commands that need init still refuse such a repository.
  
  `sv init` and `sv analyze` no longer append to the project's `.gitignore`. The machine-local `.cache/` is ignored by a `.gitignore` inside the output folder instead, and `sv reset` adds `.backup/` to that file rather than replacing it. Existing projects gain that one file on their next analysis; projects set up with `ndx init` already ignore the cache from the root.
  
  In a repository with no rex or hench state, vendor-CLI calls made during `ndx analyze` are logged to `<output folder>/.cache/claude_commands.log` rather than `claude_commands.log` at the root, unless `NDX_CLI_LOG_PATH` is set. The run no longer reports such a repository as "Project setup incomplete".

- [#1217](https://github.com/en-dash-consulting/n-dx/pull/1217) [`46011a2`](https://github.com/en-dash-consulting/n-dx/commit/46011a260ad91c033e22792aeb226a8cd0349607) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Internal: `child-lifecycle.js` documents that it reads no process table, unlike its `@n-dx/llm-client` twin, so it has no false-success path from an unread one.
  
  Its POSIX kill signals the process group only, so a child that starts a group of its own is not swept there. Adding a sweep is a separate change.

- [#1258](https://github.com/en-dash-consulting/n-dx/pull/1258) [`6b81085`](https://github.com/en-dash-consulting/n-dx/commit/6b810853aeb063200ef79fe17ec9258113b07474) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx ci` now says the docs build failed because pnpm is not on PATH, instead of printing only "docs build failed".
  
  The check asks PATH after the build fails, so it gives the same answer on Windows, where cmd.exe reports a missing command in the system's language. The step is still informational and does not fail `ndx ci`.

- [#1258](https://github.com/en-dash-consulting/n-dx/pull/1258) [`b6176da`](https://github.com/en-dash-consulting/n-dx/commit/b6176da1c946e407039a372e4325a93f6d9fbc92) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx ci` no longer crashes when `pnpm` is not on PATH; it records the docs build as failed and runs the rest of the pipeline.
  
  The docs build is informational and never fails the pipeline, so a machine without pnpm now gets the same report as one where the docs build fails for any other reason.

- [#1216](https://github.com/en-dash-consulting/n-dx/pull/1216) [`25dd0b2`](https://github.com/en-dash-consulting/n-dx/commit/25dd0b228eb424649be3885573e3b7525cc93aa9) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx config` now repairs a true/false hench setting that was saved as text, and refuses anything but `true` or `false` for one.
  
  Before, `ndx config hench.skipFullTestGate yes` saved the text `"yes"`, which hench refuses, and running `ndx config hench.skipFullTestGate false` afterwards saved the text `"false"`, so the project stayed broken while the command reported success. Every true/false hench setting, `hench.autonomous` and `hench.autoCommit` included, is now always saved as a real `true` or `false`.
  
  Action needed: if a hench command reports "expected boolean, received string", run `ndx config <setting> true` (or `false`) once to fix the file.

- [#1197](https://github.com/en-dash-consulting/n-dx/pull/1197) [`8d3cfa1`](https://github.com/en-dash-consulting/n-dx/commit/8d3cfa1874b964c432d951fb82bdae15435418e0) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Internal: the child-process allowlist names the scripts of the new private `@n-dx/desktop` package, a macOS desktop beta run from a source checkout.
  
  The desktop app is not published and no n-dx package depends on it, so `ndx` behaves as before and installs nothing new.

- [#1206](https://github.com/en-dash-consulting/n-dx/pull/1206) [`51039f1`](https://github.com/en-dash-consulting/n-dx/commit/51039f122f0fe3e7d9702b681a3ce46c696d4e39) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The `ndx` inside n-dx Desktop for macOS now refuses every `import`, `require` and worker thread whose file is outside the signed app.
  
  The standalone launcher installs Node module hooks in every n-dx process the app runs, and in each of its worker threads, before any n-dx code loads. A refused load fails with `ERR_NDX_SEALED_OUTSIDE_RUNTIME` and names the file. Only `file:` modules inside the app and Node builtins load. The app's `ndx` exits rather than run without the hooks on a Node.js older than 22.15. The plain standalone `ndx` and npm installs behave as before.

- [#1206](https://github.com/en-dash-consulting/n-dx/pull/1206) [`2193b1f`](https://github.com/en-dash-consulting/n-dx/commit/2193b1f44e8da69fb722930241a896389f689921) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The `ndx` inside n-dx Desktop for macOS runs only the runtime sealed in the signed app, never one unpacked into `~/Library/Caches/n-dx/runtime`.
  
  The standalone launcher, inside `<name>.app/Contents/MacOS/` beside `Contents/Resources/ndx-runtime/`, uses only that runtime: it ignores `NDX_EXE_CACHE`, never unpacks, refuses a missing or mismatched runtime with "download n-dx Desktop again", and runs no script from outside the bundle, so n-dx extensions and a custom `graview.bin` need your own `ndx`. The plain standalone `ndx` behaves as before on every OS. `ndx --standalone-info` also reports `sealed`.

- [#1217](https://github.com/en-dash-consulting/n-dx/pull/1217) [`72891b8`](https://github.com/en-dash-consulting/n-dx/commit/72891b8940b82a832d39db00c1d6f77be4e2a1a2) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx claim --help`, `ndx tree --help` and `ndx tree-diff --help` now print their help outside an initialised project.
  
  Before, all three failed with "not initialized" when no `.rex` folder was present, and `ndx help claim`, `ndx help tree` and `ndx help tree-diff` showed search results instead of that command's help.

- [#1201](https://github.com/en-dash-consulting/n-dx/pull/1201) [`d6e068d`](https://github.com/en-dash-consulting/n-dx/commit/d6e068dc4508d1fd29a89f6c34128b6086b291c7) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The review skill generated by `n-dx init` now explains that `verify_criteria` maps tests by default and requires an explicit request and repository trust to run them.
  
  The MCP contract tests cover task-scoped writes, held completion, reviewer permissions and session continuity. Runtime enforcement is unchanged.
  
  The managed contract specifies typed server identity slots, verified orientation confinement, ordinary self-review continuation and follow-up capture. Managed MCP verification remains mapping-only, even for trusted projects.

- [#1206](https://github.com/en-dash-consulting/n-dx/pull/1206) [`895e0a3`](https://github.com/en-dash-consulting/n-dx/commit/895e0a33851ac0029b62351f49bde60f2a42d4b9) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx hub stop --for-update --holder=<name>` and `ndx hub start` restart the hub for an update without losing signed-in tabs, the queue, or loops paused between tasks.
  
  `stop --for-update` stops the hub only while `<name>` holds new runs (`POST /api/hub/hold`) and nothing is running; otherwise it exits with code 75 and changes nothing. The hub makes the same check itself as it writes its hand-over, and from then on forwards no execute, command or MCP request, so nothing can start between the check and the stop. If the hub is not stopped after all, it returns to normal when the hold ends.
  
  The hand-over (`<ndx home>/hub-sessions.handover.json`, owner-only, deleted on read, accepted only for the same home, port and token) now carries the queue in order, its dropped entries, loops paused for the hold, and paused epic-by-epic runs. One written for an update is valid for 30 minutes instead of two. `ndx hub start` starts the hub when none runs; the new hub gives each project server back its paused runs once it is healthy, runs the queue in order, and lists an entry whose project did not come back as dropped with the reason. A plain `ndx hub stop` still discards the hand-over.
  
  `GET /api/hub/live-work` now also reports `holder`, `pausedRuns` (loops paused for the hold not yet in the hub's queue) and `forwarding`, and is not quiet while either count is above zero.

- [#1206](https://github.com/en-dash-consulting/n-dx/pull/1206) [`e4f86bc`](https://github.com/en-dash-consulting/n-dx/commit/e4f86bc59506e01553ea029145e067e7b7422a74) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx hub stop --for-update` now refuses (exit 1) a hub it finds running but cannot identify, instead of reporting that no hub runs.
  
  It exits 0 with nothing stopped only when no hub is there: no live recorded hub pid and the port free. A live recorded hub, or a port in use, that cannot be identified as this user's hub (for example with `lsof` missing) is refused, so the desktop app never installs under a running hub.
  
  If a hub hands over for an update and its hold is then released or lapses without it stopping, it withdraws that hand-over before anything queued starts, so a later start on the same port does not run the same tasks again.
  
  `GET /api/hub/live-work` reads `forwarding` both before and after asking the project servers, and is not quiet when either is above zero. A hub that fails to start because its port is taken no longer removes the running hub's `update-hold.json`.

- [#1109](https://github.com/en-dash-consulting/n-dx/pull/1109) [`56faec1`](https://github.com/en-dash-consulting/n-dx/commit/56faec11e01beab3f6db247cfccc8cffaebf7aef) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx init` now writes a short CLAUDE.md and AGENTS.md about using n-dx in your repository, instead of n-dx's own monorepo guidance.
  
  The new guidance covers what rex, sourcevision and hench are for, where the PRD and analysis live in your layout, the MCP servers and their main tools, the `ndx` commands to reach for, and that code changes go through `ndx work`. A fresh project's CLAUDE.md drops from about 260 lines to about 50.
  
  Only an n-dx checkout, recognised by its `packages/core/assistant-assets/project-guidance.md`, still gets the monorepo guidance. No config setting selects it.

- [#1109](https://github.com/en-dash-consulting/n-dx/pull/1109) [`bb86255`](https://github.com/en-dash-consulting/n-dx/commit/bb86255a2c448af06a85b31ca179c3be2f4771b1) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx init` no longer slows down when the guidance it writes to CLAUDE.md or AGENTS.md contains a very long run of spaces.
  
  It trims the end of its managed block without a regex. The text it writes is unchanged.

- [#1109](https://github.com/en-dash-consulting/n-dx/pull/1109) [`481265b`](https://github.com/en-dash-consulting/n-dx/commit/481265b5b398ee5ed0f98692b58117bd2d7bdbb5) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx init` now keeps your own text in CLAUDE.md and AGENTS.md and rewrites only its block between `<!-- ndx:begin … -->` and `<!-- ndx:end -->`.
  
  Action needed: a CLAUDE.md or AGENTS.md written by an earlier `ndx init` has no markers, so re-running init keeps that whole old file and adds the new block after it. Delete the old generated text (or the file) and run `ndx init` again.
  
  With no file, init writes just the block. A file that already has the markers gets only the text between them replaced; everything before and after stays byte-identical. A file without markers keeps all of its text and gets the block appended. Running init twice in a row changes nothing the second time. The "do not edit manually" note now sits on the begin marker, so it covers only the generated block.

- [#1109](https://github.com/en-dash-consulting/n-dx/pull/1109) [`e10441a`](https://github.com/en-dash-consulting/n-dx/commit/e10441ae91a5c17e0f639f485829675ab6a657b0) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx init` no longer writes a README; pass `--readme` to generate `README.md` (or `README.proposed.md` beside an existing README).
  
  Action needed: add `--readme` to `ndx init` if you relied on it generating a README.
  
  Without the flag, init writes neither file, its summary says nothing about a README, and its commit never includes a README the project already had. When it does generate one, the License section names the manifest's `license`, links a `LICENSE`, `LICENSE.md`, `LICENSE.txt` or `COPYING` file only when one exists, and is left out when there is neither, instead of saying "See LICENSE." regardless.

- [#1216](https://github.com/en-dash-consulting/n-dx/pull/1216) [`9ee457f`](https://github.com/en-dash-consulting/n-dx/commit/9ee457f49c14898a57e731fb137bc4d85f19f1b6) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx install-sample --help` and `ndx destroy-sample --help` print their help instead of treating `--help` as the target directory.
  
  Before, `ndx install-sample --help` installed the sample into a new `./--help` folder. Both commands now refuse any unknown flag with a usage hint, and `ndx help install-sample` describes them.

- [#1216](https://github.com/en-dash-consulting/n-dx/pull/1216) [`9ee457f`](https://github.com/en-dash-consulting/n-dx/commit/9ee457f49c14898a57e731fb137bc4d85f19f1b6) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx install-sample` gives the full test gate a test for the sample app, so `ndx work --auto` and the dashboard's Start no longer fail the gate on a project with no test command.
  
  The sample now ships `sample-app/app.test.mjs`, a smoke test of `app.js` that passes on the sample's own tasks, dark mode included, and fails when the page stops working. When the project has no test command of its own (none configured, no `package.json` test script, and no `Makefile`, `go.mod` or similar), install-sample sets `hench.fullTestCommand` to `node --test sample-app/app.test.mjs` in the machine-local config file (`.n-dx.local.json`, or `.ndx/config.local.json`), which repository trust leaves in place. `ndx destroy-sample` removes the setting while it is still the sample's. A project that has its own tests is left alone.

- [#1109](https://github.com/en-dash-consulting/n-dx/pull/1109) [`4e97acc`](https://github.com/en-dash-consulting/n-dx/commit/4e97accb8248a3366eb826006b356940e9f08aca) Thanks [@ryrykeith](https://github.com/ryrykeith)! - New `rex.attribution` setting (`full`, `name` or `none`) controls what PRD writes stamp as `lastModifiedBy`. Set it with `ndx config rex.attribution none .`.
  
  `full`, the default, keeps today's git `Name <email>` stamp. `name` writes only git `user.name`, and writes nothing when git has only an email. `none` writes no author, but `lastModified` is still stamped. The setting covers every writer: the CLI, MCP, the dashboard and the v2 `state.yaml` path. Rex reads it from `.rex/config.json`, then the `rex` section of `.n-dx.json`, then `.n-dx.local.json`, so one machine can turn it off without changing the repository. Stamps already written stay as they are. A node edited under `none` keeps its previous author. Rex refuses a write while the setting holds any other value. Entries in `execution-log.jsonl` still record the full actor.

- [#1109](https://github.com/en-dash-consulting/n-dx/pull/1109) [`74317ce`](https://github.com/en-dash-consulting/n-dx/commit/74317ce1f97742ee28f7d9cbd3ea64002a398d2a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `rex add` and `rex update` accept `--blocked-by=<id,…>`, alongside the existing `--blockedBy`. The flag takes a comma-separated list and can be repeated, and `rex update <id> --blocked-by=` clears the list. Both commands' `--help` now list it. `ndx add --help` also documents manual mode (`--title`, `--parent`, `--criterion`, `--blocked-by`), which adds an item without the smart-add model call.

- [#1258](https://github.com/en-dash-consulting/n-dx/pull/1258) [`651f08a`](https://github.com/en-dash-consulting/n-dx/commit/651f08a64a0080de30376eb7c385a7089931d096) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx` runs its own rex when your project depends on a different `@n-dx/rex` version.
  
  In an npm install, a project's direct `@n-dx/rex` is hoisted beside core and core's own copy is nested under `@n-dx/core/node_modules`. Sourcevision, when launched by `ndx`, and the PRD status read by `ndx pair-programming` used the hoisted copy. Both now resolve `@n-dx/rex` from core first, as do core's own `sv` and `sourcevision` commands. `@n-dx/sourcevision` installed without core still uses the rex beside it.

- [#1227](https://github.com/en-dash-consulting/n-dx/pull/1227) [`c1c977a`](https://github.com/en-dash-consulting/n-dx/commit/c1c977abd8469c93f910d7a46bf19401128e65c5) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Sandboxed agent commands (`ndx work`'s test gate, validation commands, typecheck and commit hooks) can now start and reach their own localhost servers, under the new default `sandbox.network: "loopback"`.
  
  Action needed: to keep denying loopback on macOS, set `sandbox.network` to `none` with `ndx config sandbox.network none .` (or `NDX_SANDBOX_NETWORK=none`; local or user config only).
  
  `loopback` allows binding, accepting and connecting on localhost and Unix sockets. Other hosts, DNS and the Docker and ssh-agent sockets stay denied. Before this, the default `none` also blocked localhost, so every test suite that starts a local server failed inside the sandbox.
  
  On macOS Seatbelt limits Unix sockets to the project and scratch directories. On Linux `loopback` is a private per-run network namespace (IP and abstract Unix sockets), so nothing on the host's loopback is reachable, and `none` is the same namespace there; pathname Unix sockets are limited only by what the sandbox's mounts make writable: the project, scratch and the host validation slot. On macOS Seatbelt can name an exact port but not a range or the run's own ephemeral listeners, so `loopback` reaches every listener on the machine's loopback, including other worktrees' dev servers and the hub. That is the accepted trade-off; set `none` to deny loopback on macOS.
  
  A repository still cannot set the value: a tracked `.n-dx.json` or a committed `.n-dx.local.json` is ignored. `ndx config sandbox.network` accepts `loopback`, and the run's posture line reads `tool network loopback` by default. The vendor CLI's network is unchanged.

- [#1258](https://github.com/en-dash-consulting/n-dx/pull/1258) [`4050e56`](https://github.com/en-dash-consulting/n-dx/commit/4050e566be3896ae6c900688f19352d57bc1b8c4) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze`, `ndx init --no-llm`, `ndx plan --no-llm`, `ndx sv pr-markdown` and the `sv` and `sourcevision` commands of `@n-dx/core` read the PRD with your n-dx install's rex, never another `rex` on `PATH`.
  
  Action needed: run sourcevision from `@n-dx/core` (`ndx sv pr-markdown .`, or core's `sv` command) when you want PRD work in its output. `@n-dx/sourcevision` installed without core, such as a project that adds `@n-dx/sourcevision` and `@n-dx/rex` itself under pnpm, no longer reads the PRD, and its PR markdown says "No rex CLI in this install".
  
  Sourcevision used to spawn `rex tree` and `rex tree-diff` by bare name, so another checkout's or a global install's `rex` could run, at another version and with its own update check. It now runs the rex script that belongs to its own install with the current Node: the rex beside it, or the one of the `ndx` that launched it: the first of `NDX_CLI_PATH` and `N_DX_CLI_PATH` whose `ndx` would load this same sourcevision. An inherited launcher from a different install is skipped, so it no longer hides a valid one in the other variable, and on Windows a launcher path that differs only in drive-letter case still counts as this install's. When no rex of its own is found, the PR markdown's errors say so instead of reporting the PRD unreadable.
  
  `ndx pair-programming` (`ndx bicker`) now reads the PRD status it hands the agent with core's own rex too, not `rex` from `PATH`.

- [#1197](https://github.com/en-dash-consulting/n-dx/pull/1197) [`2b1b6fa`](https://github.com/en-dash-consulting/n-dx/commit/2b1b6fa93592efe1e223eb25d81444866f2a8f85) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx` can run as a single standalone executable with Node.js built in, and `ndx which`, `ndx init` and the update notice now recognize that install.
  
  Build one with `pnpm build:exe` (or `node scripts/build-exe.mjs --target=all`); the Standalone executables workflow builds and smoke-tests every platform on its own runner. The executable unpacks its runtime once per version into a per-user cache (`NDX_EXE_CACHE` overrides it) and also runs n-dx's own child scripts, so every subcommand, the dashboard and both MCP servers work from the one file.
  
  Running from it, `ndx which` reports `standalone executable`, the update notice links to the release downloads instead of suggesting `npm i -g`, and `ndx init` writes `ndx` rather than `n-dx` into `.mcp.json` when the project does not name a command, because the executable is one file under one name. See docs/guide/standalone-executable.md.
  
  On Windows the build removes `node.exe`'s own Authenticode signature before adding n-dx, so the finished `ndx.exe` can be signed with `signtool`; left in place, the injected payload corrupted that signature and `signtool` refused the file. n-dx Desktop carries this executable inside the app, so the app needs neither Node.js nor n-dx installed.
  
  On macOS and Linux the executable refuses to run from a runtime cache that another user owns or that others can write to, and creates its cache readable by you alone, so an `NDX_EXE_CACHE` pointed at a shared directory such as `/tmp` cannot be used to run someone else's code as you. Point it at a directory only you can write.

- [#1197](https://github.com/en-dash-consulting/n-dx/pull/1197) [`7b933fe`](https://github.com/en-dash-consulting/n-dx/commit/7b933fe3c469f9eae1fe0cbf6dd4a753f040baba) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx init` in a terminal now works with the standalone executable on a machine without Node.js, and agent runs can use the `npm` of a Node.js found on `PATH`.
  
  The animated `ndx init` ran its file work with `node` from `PATH` and `node -e` scripts. It now runs them with n-dx's own Node.js and a script file (`packages/core/init-subprocess.js`), so the standalone executable, which has no `node` beside it and does not run `-e`, gets through `init` instead of stopping with `spawn node ENOENT`.
  
  The agent sandbox allowed reads of the Node.js install that runs n-dx. Under the standalone executable that is the executable itself, so a Node.js from nvm, Homebrew or volta was outside the sandbox and `npm test` failed to read its own files. The sandbox now also allows the install of the first `node` on `PATH`, resolved through symlinks.
  
  The standalone build also works on Node.js 26, where a single executable's `import()` loads only built-in modules: the launcher now loads n-dx through the default module loader. `scripts/build-exe.mjs` runs the executable it built for this machine before saying done, and refuses an empty `--target=`.

- [#1206](https://github.com/en-dash-consulting/n-dx/pull/1206) [`e05fc6c`](https://github.com/en-dash-consulting/n-dx/commit/e05fc6c7b53e3edea9ba04ab093915b9ac8619b4) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx start` replacing an older hub now waits for it to hand its signed-in dashboard sessions over, so tabs stay signed in even when a project server is slow to answer.
  
  It gave the old hub 1.5 seconds before stopping it, while the hand-over first collects paused runs from every project server. It now waits up to 30 seconds, as an update does. A hub too old to hand over still answers 404 and is replaced at once.

- [#1258](https://github.com/en-dash-consulting/n-dx/pull/1258) [`5feeb35`](https://github.com/en-dash-consulting/n-dx/commit/5feeb35c1cff3153cb5cae7d57170d419018e800) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: every test worker now gets its own throwaway `CLAUDE_CONFIG_DIR`, so n-dx's suites no longer read the developer's or runner's real `~/.claude.json` or `~/.claude/`.
  
  The hermetic harness used to clear the variable in the worker while keeping the real home, so in-process code resolved Claude Code's config through the home directory. The worker and the CLIs it spawns now share one directory under the worker's temp root. Tests that need the variable unset set it up themselves and restore it afterwards.

- [#1194](https://github.com/en-dash-consulting/n-dx/pull/1194) [`2761bb0`](https://github.com/en-dash-consulting/n-dx/commit/2761bb01d1f9944c7230310ae627f512796224f7) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `NDX_VALIDATION_SLOTS` lets the host validation slot (`hench.testGate.hostSlot`) admit several test runs at once on one machine, instead of queueing every worktree's gate behind one.
  
  Set it once per machine in your shell profile, a whole number from 1 to 64, for example `export NDX_VALIDATION_SLOTS=3` beside `export NDX_TEST_MAX_WORKERS=4` on a 10-core machine. Unset or empty keeps today's one run at a time. Any other value (`0`, `-1`, `2.5`, `abc`, `65`) prints a warning once and is read as 1. Hench passes the variable to the test commands it runs and to the vendor CLI session.
  
  Run 2 and up each hold a `lane-<k>/holder.json` under the slot directory; the first still holds the slot directory's own `holder.json`, so an older n-dx build on the same machine counts as one of the runs and never shares it. With more than one slot, a waiting run prints `Waiting for one of <N> validation slots, held by …` and lists every holder. `ndx config --help` documents the variable next to `hench.testGate.hostSlot`.
- Updated dependencies [[`08e5d80`](https://github.com/en-dash-consulting/n-dx/commit/08e5d80d8c3d8900cf1ee40d05fff4599c09c82e), [`ceb7b7c`](https://github.com/en-dash-consulting/n-dx/commit/ceb7b7cf8e54a0256e1f26ead099bb49072d9b7a), [`f8a66d9`](https://github.com/en-dash-consulting/n-dx/commit/f8a66d9af743e39b2c65c30ad5c09704a4a07593), [`f5391f2`](https://github.com/en-dash-consulting/n-dx/commit/f5391f22f29be1aa80e6793be5bb9b8e6060eca6), [`10866d8`](https://github.com/en-dash-consulting/n-dx/commit/10866d85214d406846e6f6dad253f904d2c278fc), [`ce31d92`](https://github.com/en-dash-consulting/n-dx/commit/ce31d92c76a39597c4fcbc064ed03f93618495b5), [`99c684b`](https://github.com/en-dash-consulting/n-dx/commit/99c684bfbf42843446e95f593b5afbfac1772692), [`99c684b`](https://github.com/en-dash-consulting/n-dx/commit/99c684bfbf42843446e95f593b5afbfac1772692), [`f8a66d9`](https://github.com/en-dash-consulting/n-dx/commit/f8a66d9af743e39b2c65c30ad5c09704a4a07593), [`51039f1`](https://github.com/en-dash-consulting/n-dx/commit/51039f122f0fe3e7d9702b681a3ce46c696d4e39), [`ec0dc4c`](https://github.com/en-dash-consulting/n-dx/commit/ec0dc4c19cbff14bc8986ed66ed4d5918295ed66), [`a7bafd9`](https://github.com/en-dash-consulting/n-dx/commit/a7bafd91a7b4ec14882a1ecc92b6f497d220ce6d), [`18657d8`](https://github.com/en-dash-consulting/n-dx/commit/18657d88d50f5942eee8c4ffa52fcbc93fe08cbb), [`3686383`](https://github.com/en-dash-consulting/n-dx/commit/368638327b006f10cf861e989ef72faa195eac58), [`8fbeca4`](https://github.com/en-dash-consulting/n-dx/commit/8fbeca4ce07d843e9e6c1265aa2f9b3f29899047), [`6e2e6b2`](https://github.com/en-dash-consulting/n-dx/commit/6e2e6b263d7b32f0e0df5ce5440adbc6b7a23b76), [`33b0f43`](https://github.com/en-dash-consulting/n-dx/commit/33b0f4344a038b1bd3700611a2e6490c1a12a750), [`dc2b3b7`](https://github.com/en-dash-consulting/n-dx/commit/dc2b3b7449141135e52a658c10b3c8d6954e0cab), [`7c1ab4b`](https://github.com/en-dash-consulting/n-dx/commit/7c1ab4b6b2f1f108496c979f0224ad2d8a147947), [`72307d8`](https://github.com/en-dash-consulting/n-dx/commit/72307d8b12f4475491573b0a3a4b445d01caa9ec), [`f36e72e`](https://github.com/en-dash-consulting/n-dx/commit/f36e72ecbbc83ecd38edf62c9e2de9dee22eabe6), [`70f90d9`](https://github.com/en-dash-consulting/n-dx/commit/70f90d96ed25af76e5ee8b26ee3baafca5558a10), [`e05fc6c`](https://github.com/en-dash-consulting/n-dx/commit/e05fc6c7b53e3edea9ba04ab093915b9ac8619b4), [`e9e02db`](https://github.com/en-dash-consulting/n-dx/commit/e9e02dbfc1a90750996ad617e65fc5f15636c724), [`895e0a3`](https://github.com/en-dash-consulting/n-dx/commit/895e0a33851ac0029b62351f49bde60f2a42d4b9), [`e4f86bc`](https://github.com/en-dash-consulting/n-dx/commit/e4f86bc59506e01553ea029145e067e7b7422a74), [`99c684b`](https://github.com/en-dash-consulting/n-dx/commit/99c684bfbf42843446e95f593b5afbfac1772692), [`0eaf19e`](https://github.com/en-dash-consulting/n-dx/commit/0eaf19ed2c240d1e87f86eb6e94a90d33a0b8510), [`cd0a6a8`](https://github.com/en-dash-consulting/n-dx/commit/cd0a6a8b0a909436308cd7ca664ebf0e03af84df), [`aef5587`](https://github.com/en-dash-consulting/n-dx/commit/aef5587aa05cd938859a83bd64d7b881e39982b9), [`2a631f3`](https://github.com/en-dash-consulting/n-dx/commit/2a631f3784074ce05cd4d75e5185d45ddc69c0da), [`2a631f3`](https://github.com/en-dash-consulting/n-dx/commit/2a631f3784074ce05cd4d75e5185d45ddc69c0da), [`2a631f3`](https://github.com/en-dash-consulting/n-dx/commit/2a631f3784074ce05cd4d75e5185d45ddc69c0da), [`57483e8`](https://github.com/en-dash-consulting/n-dx/commit/57483e83ccbbcd2a3ef7bd17d7b405101a6c7eb7), [`90da656`](https://github.com/en-dash-consulting/n-dx/commit/90da656d118777205b6efb7f83469a6042a338c5), [`9d46761`](https://github.com/en-dash-consulting/n-dx/commit/9d46761e762c93794f512cf7e6b9ce45ab8f65ff), [`953daff`](https://github.com/en-dash-consulting/n-dx/commit/953daffa9947610c2b0dfe6a8d153113e437a89c), [`1f60f98`](https://github.com/en-dash-consulting/n-dx/commit/1f60f9883ff5dad0d44d4664faad0fcd4046ba9a), [`770c274`](https://github.com/en-dash-consulting/n-dx/commit/770c274f51d2f982fc2efe0c8808ca2d2125d646), [`04763bb`](https://github.com/en-dash-consulting/n-dx/commit/04763bb6cdf3a5f0b164b95772d6c0c9026640f8), [`b813197`](https://github.com/en-dash-consulting/n-dx/commit/b8131972b843b11e09f4779b5d58a5fd78cabd48), [`4e97acc`](https://github.com/en-dash-consulting/n-dx/commit/4e97accb8248a3366eb826006b356940e9f08aca), [`74317ce`](https://github.com/en-dash-consulting/n-dx/commit/74317ce1f97742ee28f7d9cbd3ea64002a398d2a), [`79fd4d6`](https://github.com/en-dash-consulting/n-dx/commit/79fd4d6a6db38e9bc572dcd5a3317ebcc41e32d6), [`651f08a`](https://github.com/en-dash-consulting/n-dx/commit/651f08a64a0080de30376eb7c385a7089931d096), [`de685bc`](https://github.com/en-dash-consulting/n-dx/commit/de685bc5ed685b2c78c01d4431d31eefeaea0a9d), [`b202d98`](https://github.com/en-dash-consulting/n-dx/commit/b202d9860b29ebac578209df35cb1bde5e6893d9), [`e1a3bcb`](https://github.com/en-dash-consulting/n-dx/commit/e1a3bcbd2b44fb713b2f92390587e54a580d4813), [`c1c977a`](https://github.com/en-dash-consulting/n-dx/commit/c1c977abd8469c93f910d7a46bf19401128e65c5), [`09a2cd9`](https://github.com/en-dash-consulting/n-dx/commit/09a2cd9a3a152698add4eb1ce65353340def55c8), [`442dd78`](https://github.com/en-dash-consulting/n-dx/commit/442dd788d6f385d01abafd185a5ccb5d6212c024), [`442dd78`](https://github.com/en-dash-consulting/n-dx/commit/442dd788d6f385d01abafd185a5ccb5d6212c024), [`b5d2a3a`](https://github.com/en-dash-consulting/n-dx/commit/b5d2a3aab73568ca335b54b3124b279672552cfb), [`4050e56`](https://github.com/en-dash-consulting/n-dx/commit/4050e566be3896ae6c900688f19352d57bc1b8c4), [`7b933fe`](https://github.com/en-dash-consulting/n-dx/commit/7b933fe3c469f9eae1fe0cbf6dd4a753f040baba), [`c8d446a`](https://github.com/en-dash-consulting/n-dx/commit/c8d446a6eba1b476a282a2e298d3d376b0119ea8), [`2f5fba3`](https://github.com/en-dash-consulting/n-dx/commit/2f5fba3a34c2da9674f81df0622e2e55a731e205), [`6c6c2bc`](https://github.com/en-dash-consulting/n-dx/commit/6c6c2bc83ba92e1307a3364441dc36c39c9fd015), [`5feeb35`](https://github.com/en-dash-consulting/n-dx/commit/5feeb35c1cff3153cb5cae7d57170d419018e800), [`bd9f90c`](https://github.com/en-dash-consulting/n-dx/commit/bd9f90c6099e58c758721daf2872870a6c3d9b7b), [`46011a2`](https://github.com/en-dash-consulting/n-dx/commit/46011a260ad91c033e22792aeb226a8cd0349607), [`f29e08e`](https://github.com/en-dash-consulting/n-dx/commit/f29e08e855da027f36372bc00f6b70e4984e0918), [`cc6f63f`](https://github.com/en-dash-consulting/n-dx/commit/cc6f63f42e4b716fb6adf86ff4dec3e2d3d2aaf4), [`570aa35`](https://github.com/en-dash-consulting/n-dx/commit/570aa35355b0e501f92129f67e08573e8d446c1f), [`49c5845`](https://github.com/en-dash-consulting/n-dx/commit/49c58452575d704ea86631cd03be218025383b95), [`760f47e`](https://github.com/en-dash-consulting/n-dx/commit/760f47e53926ed85d5c196f49a87dd9fd35fc47f), [`ec0a723`](https://github.com/en-dash-consulting/n-dx/commit/ec0a7230cb50aa28db643e7226e892c38585f2c7), [`8fbeca4`](https://github.com/en-dash-consulting/n-dx/commit/8fbeca4ce07d843e9e6c1265aa2f9b3f29899047), [`06960f9`](https://github.com/en-dash-consulting/n-dx/commit/06960f902349775b76f2279f94b0b5b703abd201), [`06960f9`](https://github.com/en-dash-consulting/n-dx/commit/06960f902349775b76f2279f94b0b5b703abd201), [`06960f9`](https://github.com/en-dash-consulting/n-dx/commit/06960f902349775b76f2279f94b0b5b703abd201), [`06960f9`](https://github.com/en-dash-consulting/n-dx/commit/06960f902349775b76f2279f94b0b5b703abd201), [`2761bb0`](https://github.com/en-dash-consulting/n-dx/commit/2761bb01d1f9944c7230310ae627f512796224f7), [`0111262`](https://github.com/en-dash-consulting/n-dx/commit/01112620f74f0b06bc05eee06beaa0655aec9ea9), [`7b4acde`](https://github.com/en-dash-consulting/n-dx/commit/7b4acdecbe9f532e31662d912c6252f7e80da5d1), [`e467f20`](https://github.com/en-dash-consulting/n-dx/commit/e467f204119030b9e392d990bcb3ee7d7c6ac53e)]:
  - @n-dx/sourcevision@1.0.2
  - @n-dx/llm-client@1.0.2
  - @n-dx/hench@1.0.2
  - @n-dx/web@1.0.2
  - @n-dx/rex@1.0.2
  - @n-dx/graview@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies [[`a3849df`](https://github.com/en-dash-consulting/n-dx/commit/a3849dffae087dffa48c9bf9d5683a1989aef9ad), [`f346d41`](https://github.com/en-dash-consulting/n-dx/commit/f346d4148f52c71a701fe39a6721d75bd59202a2), [`7d05e61`](https://github.com/en-dash-consulting/n-dx/commit/7d05e616201b3b7809d5764980f8b310a63087b3), [`7d05e61`](https://github.com/en-dash-consulting/n-dx/commit/7d05e616201b3b7809d5764980f8b310a63087b3), [`7d05e61`](https://github.com/en-dash-consulting/n-dx/commit/7d05e616201b3b7809d5764980f8b310a63087b3), [`2a707d3`](https://github.com/en-dash-consulting/n-dx/commit/2a707d3f55debe5522d4689474f6439175e2dee3), [`2399f12`](https://github.com/en-dash-consulting/n-dx/commit/2399f12bfc37b4cfbcaeb3b413bb3d1685802f6a)]:
  - @n-dx/hench@1.0.1
  - @n-dx/rex@1.0.1
  - @n-dx/web@1.0.1
  - @n-dx/graview@1.0.1
  - @n-dx/llm-client@1.0.1
  - @n-dx/sourcevision@1.0.1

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

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`0cfeb30`](https://github.com/en-dash-consulting/n-dx/commit/0cfeb308efc47fe3504756429776581df86efe46) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx ci` now passes when a directory it cannot list is in a `ci.restrictedImports` rule's `excludeDirs`: the sourcevision step skips that directory too, instead of failing with `EACCES`.
  
  The sourcevision step receives each such directory through the new, repeatable `ndx analyze --exclude-dir=<dir>` (also `sourcevision analyze --exclude-dir=<dir>`), which keeps every file walk in that analysis out of the directory. An excluded directory is passed on when it, or any directory under it, cannot be listed, so excluding a readable `data/` that holds an unreadable `data/db/` is enough. An excluded directory whose whole tree can be listed is still analysed, so analysis output does not change for projects that merely scope an import rule.
  
  `--exclude-dir` takes a directory relative to the project root. An absolute path, a drive letter, a `..` segment or the root itself is rejected with an error before anything is written. With `--deep`, each sub-package analysis skips the excluded directories under it.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`ba5be77`](https://github.com/en-dash-consulting/n-dx/commit/ba5be77f9be652109185c848820cc2cc944bd65e) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx ci`'s gateway-imports step now checks `.js` and `.mjs` sources as well as `.ts`, so a `.js` or `.mjs` file that imports a gated package outside its gateway fails the step.
  
  This matches the file set `tests/e2e/domain-isolation.test.js` scans; declaration files (`.d.ts`) are still skipped.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`4439538`](https://github.com/en-dash-consulting/n-dx/commit/44395385112945934140cf64d754ab45a610270a) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx ci`'s architecture-policy step now fails outside a git work tree when it cannot list a source directory, naming the directory and the read error, instead of passing over its files unread.
  
  Action needed: if `ndx ci` runs outside git over a directory you cannot read (a database bind mount owned by another user, a `lost+found`), add it to a rule's new `excludeDirs` list in `ci.restrictedImports`, make it readable, or run `ndx ci` inside a git work tree. The failure message names these three ways out, and the step summary counts such directories apart from files ("1 directory could not be listed").
  
  An unreadable `test/` or `tests/` directory is still skipped, since its files are exempt from restricted-import rules anyway. Inside git the scan already reported such files.

- [#1151](https://github.com/en-dash-consulting/n-dx/pull/1151) [`d485985`](https://github.com/en-dash-consulting/n-dx/commit/d4859854c863e0425e3c677b622210d40685ba5b) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx config rex.generateShortTitles false` turns off the short titles rex has the model write; the setting is on by default and accepts only `true` or `false`.
  
  `ndx config rex.generateShortTitles` reports `true` while the key is unset. Setting any rex key now prints a note when the project config (`.n-dx.json`, where the dashboard saves rex settings) holds a different value for it, since that one wins over rex's own config file.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`beee0ca`](https://github.com/en-dash-consulting/n-dx/commit/beee0ca75cd1e1afda7e42070237d2c78294ed7d) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx config --help` now lists the Codex preflight error codes, `NDX_CODEX_PREFLIGHT_AUTH_FAILED` and `NDX_CODEX_PREFLIGHT_NO_KEY`, with what each means.
  
  It also lists `NDX_GOOGLE_PREFLIGHT_FAILED`, the Google fallback code, and a test now fails when a preflight code `config.js` emits is missing from the help.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`e849347`](https://github.com/en-dash-consulting/n-dx/commit/e8493473a1b81bbfa4c79328dc77f1489899bb6e) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx config --help` now lists every dashboard feature toggle with its default, and `web.sidecarGithubReads`.
  
  Before, it listed only `features.rex.showTokenBudget`. A test holds the list to the dashboard's registry, so a new toggle cannot ship without its help line.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`31e01b3`](https://github.com/en-dash-consulting/n-dx/commit/31e01b3d6a5f3049ca8271e35c8eb75f1558b38b) Thanks [@endash-shal](https://github.com/endash-shal)! - Internal: the config import policy catches multiline imports and explicitly documents all four permitted orchestration helpers.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`16e897a`](https://github.com/en-dash-consulting/n-dx/commit/16e897aab167e3d303a73344aeeb77c95e365516) Thanks [@endash-shal](https://github.com/endash-shal)! - While `ndx work` runs, `ndx config` and `ndx init` now wait and write when the run ends, and a dashboard settings save, or `hench config apiKeyEnv|claudePath`, is refused with a message to save again after the run.
  
  Both used to write straight away, where the run reverted the save and failed. `ndx work` now keeps a hold on n-dx's own config (`.n-dx.json`, `.n-dx.local.json`, `.mcp.json`) for as long as a task runs. `ndx config` waits for the hold to go, says so on stderr and saves after it (Ctrl-C cancels). A dashboard save answers HTTP 409 naming the run (its pid, start time and hold file); the settings page shows that error and keeps the edit unsaved, and nothing is written or kept to apply later. A hold whose process has exited, or that its run has not touched for two minutes, is ignored and removed, so a hard-killed run whose pid was reused blocks saves for two minutes at most; the messages name the hold file to remove by hand. A run that exits without unwinding (a second Ctrl-C) removes its hold on the way out.
  
  The hold only decides whether to wait or refuse. Removing or faking it cannot get a write accepted: a save that lands during the run is still reverted.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`29fddd5`](https://github.com/en-dash-consulting/n-dx/commit/29fddd5df147fccb8b9117d227a8c7c364d4719d) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx config web.sidecarGithubReads` now writes `.n-dx.local.json`, where the dashboard's Settings › Project switch saves it, instead of the shared `.n-dx.json`.
  
  A `true` in the shared file applies only once the repository is trusted, so the command did nothing in an untrusted checkout and committed the setting for every clone. A value already committed in `.n-dx.json` is the repository's own and stays; the local value overrides it.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`436d997`](https://github.com/en-dash-consulting/n-dx/commit/436d9977dbc9f7ab436132750593166fad02f20e) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx work` refuses to start when n-dx's own config changed after the last run ended and no n-dx command wrote it, naming each path and never its content.
  
  Action needed: after reviewing a hand edit to `.n-dx.json`, `.n-dx.local.json`, `.mcp.json`, `.claude/settings*.json` or `.codex/config.toml` made between runs, accept it once with `ndx config accept .` (no run is started) or `ndx work --accept-config-changes .`, or press Accept changes in the dashboard.
  
  `ndx config accept [dir]` (also `hench config accept [dir]`) takes the files as reviewed without starting a run, and is refused while a run holds the config. In the dashboard, a start refused this way is answered before anything spawns: the error lists the changed files and offers Accept changes, which performs the same accept for exactly those files (refused while a run is active, and refused with the new list when the files changed again since they were shown); press Start again afterwards. Ready to run's Start now offers it too. When a run the dashboard started is stopped the same way after it began (a later task of a loop), the job tray and the Runs page show the failure with the changed files and Accept changes. The refusal's hint names both the flag and the command, and it carries the error code `NDX_CLI_CONFIG_CHANGED_SINCE_RUN`.
  
  A process a run starts can outlive it and write those files after the run's config backstop last put them back; the next run used to take that write as its baseline and apply it unreviewed. A run now records the files as it leaves them, in the per-user ndx home (`~/.ndx/config-runs/`) where the agent's sandbox cannot write, and the next run compares; once a project has a record, a missing one refuses the run like a change. Saves through `ndx config`, `ndx init`, `hench config` and the dashboard's settings pages, and the pre-run prompt's stash or discard, move the record forward for what they write, so they are not flagged; a save on top of an unreviewed change leaves that change flagged. A file the backstop could not put back keeps the next run refused until it is accepted. Projects that have not run since this release are not checked until their first run ends.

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

- [#1094](https://github.com/en-dash-consulting/n-dx/pull/1094) [`3f1721d`](https://github.com/en-dash-consulting/n-dx/commit/3f1721dc7524d679a3a1056b93e15b17af90af0b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `hench.language: "php"` is now accepted by `hench config`, the dashboard's settings and the repository trust review.
  
  The trust review used to discard a tracked `php` value instead of reviewing it. hench's language list is now the one source for its schema, `hench config` and `hench init`; tests hold the trust review and the dashboard field to it.

- [#1101](https://github.com/en-dash-consulting/n-dx/pull/1101) [`6a9615e`](https://github.com/en-dash-consulting/n-dx/commit/6a9615ea8e5b542ec2b8a695a88f2f4891971cdf) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx start` now waits for the project's server to come up and prints the sign-in URL, instead of exiting with "registered but its server is starting".
  
  A hub that had just started answered registrations while it was still respawning the projects it already knew, so the first `ndx start` after a hub restart failed before printing the one-time sign-in link. The hub now finishes that spawn before answering, and `ndx start` keeps polling a server that is still starting until it is healthy or the registration timeout passes — which also covers a hub already running an older build.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`ae552f7`](https://github.com/en-dash-consulting/n-dx/commit/ae552f7576e5ddf896adb17fca524f985cc82a42) Thanks [@endash-shal](https://github.com/endash-shal)! - On Windows, `ndx`, the dashboard and the agent no longer run a `git`, `gh` or other program committed in the project in place of the one on PATH.
  
  Action needed: on Windows, a project command run through `cmd.exe` that starts a script in the project root by bare name, such as `gradlew test` or `build.bat`, needs a `.\` prefix (`.\gradlew test`), as it already does in PowerShell.
  
  Windows looks in the working directory before PATH when it runs a bare command name. Every n-dx entry point (`ndx`, `hench`, `rex`, `sourcevision`, the dashboard server and `ndx graview`) now sets `NoDefaultCurrentDirectoryInExePath` when it starts, so that lookup is off in the process and in every program it starts. The git helpers that answer for a working directory (HEAD, branch, worktree list and root, common git directory, tracked-file checks) also run git by the absolute path PATH gives, so they are covered when another program calls them.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`0698df7`](https://github.com/en-dash-consulting/n-dx/commit/0698df74585adf5de4bd444c8e9ce79f71275934) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx` setup and update notices use plain text when `NO_COLOR` is set or stderr is redirected.

- [#1101](https://github.com/en-dash-consulting/n-dx/pull/1101) [`b443577`](https://github.com/en-dash-consulting/n-dx/commit/b443577d69907a180f4625b2c2e3719cf95132cc) Thanks [@endash-shal](https://github.com/endash-shal)! - Saving the agent prompt no longer follows a broken symbolic link out of the project, and the run queue keeps blocked work and no longer loses concurrent changes.
  
  A prompt path that is a dangling link is judged by where it points, so a link to a missing file outside the project is refused instead of creating it. A queued task whose status is blocked or deferred keeps its place; only finished, cancelled or deleted work leaves the queue. `ndx work` and the dashboard take one lock, `run-queue.json.lock`, around every queue change, so neither overwrites the other; add `.hench/run-queue.json.lock` to your `.gitignore`, as the `ndx init` template now does. In Work › Now, a task running in another worktree opens in that worktree, where its log and Stop are.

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

- [#1158](https://github.com/en-dash-consulting/n-dx/pull/1158) [`a2546f9`](https://github.com/en-dash-consulting/n-dx/commit/a2546f90cc6bffdfc97f52372af799cb1dac1314) Thanks [@endash-shal](https://github.com/endash-shal)! - Three more settings messages now give the `ndx config` command to run, not just a key and a file name.
  
  - `ndx start`, when the dashboard token cannot be created: `ndx config web.auth false .`, and that it writes `.n-dx.local.json`.
  - `ndx start`, when the port is taken and cannot be cleared: `ndx config web.port <N> .`.
  - `rex verify`, when no test command is configured: `ndx config rex.test "<command>" .`.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`af4af3b`](https://github.com/en-dash-consulting/n-dx/commit/af4af3b41f39f51e617a3fae46d1c7e390a6333c) Thanks [@endash-shal](https://github.com/endash-shal)! - The dashboard's Analysis page and the Graview product map now mark the same zones as needing work, so the map no longer misses zones the page flags.
  
  Which analysis items need work, and which zones that marks, is one sourcevision rule (`deriveNeedsWork`). The dashboard reads it from `GET /api/sv/needs-work` for its Recommended fixes, its "!" zones and its "zones needing attention" counts, and `ndx graview` sets each zone's `needsWork` and `highlighted` from it. A zone a recommended fix touches at warning or above needs work on both, including a problem past the five recommended next steps, which Graview used to leave unmarked. The rule keeps the Problems, Suggestions and Architecture views' enrichment gates: below the pass a kind of finding needs (problems 3, suggestions 4, architecture findings 2, so all of them on a `--fast` analysis), its findings are not listed and mark no zone, and Recommended fixes says which pass unlocks them. While the set has not loaded, or its request failed, the "zones needing attention" counts read "—" rather than 0, and a failed request is retried rather than kept. `sourcevision needs-work [--json]` prints the same set from the last analysis, and `ndx export` runs it to write `api/sv/needs-work.json`, so a static dashboard marks the same zones.

- [#1101](https://github.com/en-dash-consulting/n-dx/pull/1101) [`ad726d8`](https://github.com/en-dash-consulting/n-dx/commit/ad726d86cd4085967cde80db6feaab54a777bbca) Thanks [@endash-shal](https://github.com/endash-shal)! - The sign-in link `ndx start` prints now stays valid for 30 minutes instead of about a minute, so it still works after you step away before opening it.
  
  The link is still single-use: the first browser that opens it spends the nonce, and a second visit gets the sign-in notice. Scripts and MCP clients are unaffected; they keep sending the per-user token.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`d10911f`](https://github.com/en-dash-consulting/n-dx/commit/d10911f20aba8b27e867f1fa4edb88388a4caa5d) Thanks [@endash-shal](https://github.com/endash-shal)! - A dashboard published with `ndx export` now reads its feature toggles: `api/features.json` has the shape the viewer reads, and every feature that needs a server is off.
  
  Before, the file had a shape the viewer did not read, so every toggle fell back to its built-in default. Now only the token budget display, which reads pre-rendered data, keeps the project's stored value; the Sidecar, Ask, Draft with the model, Ready next, branch health and the run verdict banner are off in a published dashboard. `ndx export` reads the toggles through the web package's new `n-dx-web features [dir] [--static-export]` command, which prints them as JSON.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`32775bc`](https://github.com/en-dash-consulting/n-dx/commit/32775bc6091015a99d671bf911683c8fd6bc295a) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx sv analyze --fast`, `ndx sourcevision analyze --fast` and `ndx plan --no-llm` no longer check the npm registry for a newer n-dx, so every form of the static-only scan makes no network request.
  
  `ndx analyze --fast` and `ndx init --no-llm` already skipped the check; the delegated `sv`/`sourcevision` form and `plan --no-llm`, which runs sourcevision with `--fast`, now match them.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`b158e31`](https://github.com/en-dash-consulting/n-dx/commit/b158e3150bbfbe54c235b9f107086951bca17dc1) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx start stop` and `ndx refresh` report permission failures and preserve PID and port files when a live server belongs to another user. A stale PID file whose process ID now belongs to another account's process (common on Windows after a crash or reboot) is still cleared, because that process is not the one listening on the recorded port. This holds when another `ndx start` has since taken the port, and when the file records no port at all.

- [#1101](https://github.com/en-dash-consulting/n-dx/pull/1101) [`1192fd1`](https://github.com/en-dash-consulting/n-dx/commit/1192fd16919f8dfa2a3ee6aabfe59def2c450206) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx work` now runs tasks from a planned run queue first, lined up from the dashboard's Run queue panel on Work › Now and Plan › Preparation.
  
  Add a ready task from the panel or from a Ready to run card's menu, reorder, or remove it. Plain autoselection (no `--task`, `--epic`, `--tags` or `--mine`) takes the queue's first item that can run before rex's own pick and takes it off; a finished or deleted item is dropped with a note, and one that is blocked, still in the Inbox or held by another worktree waits. A save from a window whose queue is out of date is refused and shows the queue as it stands. The queue is saved as `run-queue.json` in the hench directory; add `.hench/run-queue.json` to your `.gitignore`, as the `ndx init` template now does. Ready to run moved from Work › Now to the top of Work › Tune.
- Updated dependencies [[`6ab6798`](https://github.com/en-dash-consulting/n-dx/commit/6ab6798bb4d4e494ae64b4a55eb625b38353c04e), [`ca60662`](https://github.com/en-dash-consulting/n-dx/commit/ca6066271cde7ae32029b3ed926a79270d5e40d8), [`7134911`](https://github.com/en-dash-consulting/n-dx/commit/71349115660c9bf1ac45a5a29611d5dbe58d2550), [`c18d361`](https://github.com/en-dash-consulting/n-dx/commit/c18d361c2315cdeb88b59cd7340968d79c23f9fe), [`a738c14`](https://github.com/en-dash-consulting/n-dx/commit/a738c14a90e08b2dbdd42f7cc55e431ea285ab39), [`a738c14`](https://github.com/en-dash-consulting/n-dx/commit/a738c14a90e08b2dbdd42f7cc55e431ea285ab39), [`ceacb1c`](https://github.com/en-dash-consulting/n-dx/commit/ceacb1cddf5a97a7545cf9b272334267a413b5be), [`4b6a326`](https://github.com/en-dash-consulting/n-dx/commit/4b6a32629c291fe39f56587390f0afb02add3121), [`1990c06`](https://github.com/en-dash-consulting/n-dx/commit/1990c06b7c0ae2b89045bcb0c4f046ba010eb726), [`7fe98c9`](https://github.com/en-dash-consulting/n-dx/commit/7fe98c98da8d3ccd39f1401f964b2d9b43f6cb8c), [`0cfeb30`](https://github.com/en-dash-consulting/n-dx/commit/0cfeb308efc47fe3504756429776581df86efe46), [`e726a28`](https://github.com/en-dash-consulting/n-dx/commit/e726a28543dc7442118f7b9d79da80d0449afcc4), [`16e897a`](https://github.com/en-dash-consulting/n-dx/commit/16e897aab167e3d303a73344aeeb77c95e365516), [`436d997`](https://github.com/en-dash-consulting/n-dx/commit/436d9977dbc9f7ab436132750593166fad02f20e), [`2660116`](https://github.com/en-dash-consulting/n-dx/commit/26601160d86a9c0d21ccf8e838e1fb55ddbde8d3), [`3c8cc24`](https://github.com/en-dash-consulting/n-dx/commit/3c8cc247f49175ae3e341da59bfd1c9e318f90ca), [`90a371a`](https://github.com/en-dash-consulting/n-dx/commit/90a371a9aab53857d5b595fd0ce789916f13f937), [`de53735`](https://github.com/en-dash-consulting/n-dx/commit/de53735bf09d356c63da581fd52100b6eb6bc86f), [`e1f0785`](https://github.com/en-dash-consulting/n-dx/commit/e1f07852c0f1e1dd8f43a267d4eab6489d4f505c), [`4a1547b`](https://github.com/en-dash-consulting/n-dx/commit/4a1547b24ef025184089d2b16a3369ca72661115), [`d485985`](https://github.com/en-dash-consulting/n-dx/commit/d4859854c863e0425e3c677b622210d40685ba5b), [`c2e0872`](https://github.com/en-dash-consulting/n-dx/commit/c2e08724e2016a1bd47de35b0a0940d51b0afaff), [`1c2eaa2`](https://github.com/en-dash-consulting/n-dx/commit/1c2eaa2be0dceed21daaf6b48f9a003e8a794fce), [`3506b0c`](https://github.com/en-dash-consulting/n-dx/commit/3506b0ca7df0aab3d8c7eb2ee51c89b23114f13a), [`c186e03`](https://github.com/en-dash-consulting/n-dx/commit/c186e03f674c1bc27474f0633f5f65eb52465c3d), [`4e0ec4c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ec4cf2b1d84558ee4bac1602a324d262d3453), [`ea8902b`](https://github.com/en-dash-consulting/n-dx/commit/ea8902bc02b4b6e946d652bcaa73bd6add22b3df), [`abd457d`](https://github.com/en-dash-consulting/n-dx/commit/abd457d593b08ddfdbc18caab8cd6ff024ff51ff), [`c810746`](https://github.com/en-dash-consulting/n-dx/commit/c81074697b5187a95ec7e2746e038f6e1aeeef03), [`c97f235`](https://github.com/en-dash-consulting/n-dx/commit/c97f235e47ff719ecc7d0f7a59f9ff92502df2cc), [`4f16224`](https://github.com/en-dash-consulting/n-dx/commit/4f16224e9cd9e5353b20e7f0caa043e9fe0c3f92), [`85d268f`](https://github.com/en-dash-consulting/n-dx/commit/85d268fd5cc658ab27ad495cf65438630cbc85d7), [`451a0cd`](https://github.com/en-dash-consulting/n-dx/commit/451a0cd0438d6f28947da534236e819b825c969a), [`1c7524a`](https://github.com/en-dash-consulting/n-dx/commit/1c7524af012a8ce6e75444aa3d8ced10ec239d32), [`adafce2`](https://github.com/en-dash-consulting/n-dx/commit/adafce2abd6760e2ed0cd2948b852535c8ff3d90), [`17d591f`](https://github.com/en-dash-consulting/n-dx/commit/17d591f7d9cfd69e3374c7507c3b132aa6da9452), [`eeebb7d`](https://github.com/en-dash-consulting/n-dx/commit/eeebb7df167abd0a6215f5c4cfcf9ac341d9b544), [`6e6580b`](https://github.com/en-dash-consulting/n-dx/commit/6e6580b964a02ef775d00b538b9fcc21429c4b80), [`2d8f3be`](https://github.com/en-dash-consulting/n-dx/commit/2d8f3bed7091111f80d66504086bc41a380c7839), [`697fe74`](https://github.com/en-dash-consulting/n-dx/commit/697fe749cf0e9dd5c79c697c24edf76c1f43c99f), [`3f1721d`](https://github.com/en-dash-consulting/n-dx/commit/3f1721dc7524d679a3a1056b93e15b17af90af0b), [`76afcce`](https://github.com/en-dash-consulting/n-dx/commit/76afcce6734d4c240765114641925886cd106af4), [`c6d6e8a`](https://github.com/en-dash-consulting/n-dx/commit/c6d6e8a6d5b72a54051607a1c7dacccca156ad56), [`bcb13a8`](https://github.com/en-dash-consulting/n-dx/commit/bcb13a877992196930e46abfabea875552b92184), [`3a956e2`](https://github.com/en-dash-consulting/n-dx/commit/3a956e2c5bc0230474499dd27eed0f506ac83b27), [`6a9615e`](https://github.com/en-dash-consulting/n-dx/commit/6a9615ea8e5b542ec2b8a695a88f2f4891971cdf), [`8fe4db4`](https://github.com/en-dash-consulting/n-dx/commit/8fe4db43877be96ddcd3cad7f23647050520242b), [`fb16b16`](https://github.com/en-dash-consulting/n-dx/commit/fb16b1646ca6140a9331fdb9cc11e15f86226f7d), [`0207d8a`](https://github.com/en-dash-consulting/n-dx/commit/0207d8abe7b9f98931c911ea52b590386170114c), [`e8032c0`](https://github.com/en-dash-consulting/n-dx/commit/e8032c089a44e350ac20ac7220320da5f0b37079), [`294707b`](https://github.com/en-dash-consulting/n-dx/commit/294707b0c566926f47916c4edef63d05473caa45), [`7f5f726`](https://github.com/en-dash-consulting/n-dx/commit/7f5f72690837c4433877df36b165668bdb665aca), [`a315c79`](https://github.com/en-dash-consulting/n-dx/commit/a315c79c80071604479ad052435d23cd74bde1a1), [`a7cb90d`](https://github.com/en-dash-consulting/n-dx/commit/a7cb90d31c11220f57687dfa24f9a344064f7617), [`ae552f7`](https://github.com/en-dash-consulting/n-dx/commit/ae552f7576e5ddf896adb17fca524f985cc82a42), [`32f47d4`](https://github.com/en-dash-consulting/n-dx/commit/32f47d441dfd22eae76d53178071765adefd7f06), [`9925f2e`](https://github.com/en-dash-consulting/n-dx/commit/9925f2ea56c884c3abb91aae8c7c06fbcd9026d9), [`1f81f57`](https://github.com/en-dash-consulting/n-dx/commit/1f81f57f268b4c92a931a2b4699706b8cfe1f3a9), [`522d244`](https://github.com/en-dash-consulting/n-dx/commit/522d2443552b620c3b957deb6b373abb7e5807f8), [`3d61fdc`](https://github.com/en-dash-consulting/n-dx/commit/3d61fdcd625644cac0e14121e9314f4791194441), [`acf9d64`](https://github.com/en-dash-consulting/n-dx/commit/acf9d64edc7eba84a1032caa2c1e36f4684ca985), [`2c8916e`](https://github.com/en-dash-consulting/n-dx/commit/2c8916e83b33d13f6c8f89da4e3cfeb9710bd34f), [`3a8dc04`](https://github.com/en-dash-consulting/n-dx/commit/3a8dc04492f22df2d4a79ce9722407901b1a5ba9), [`9c8e3f7`](https://github.com/en-dash-consulting/n-dx/commit/9c8e3f7fb30a193772d9225ef149c1ed48759f61), [`d0f1134`](https://github.com/en-dash-consulting/n-dx/commit/d0f11344b7543f1fbaebe07548087f356d0d3b25), [`4b7204f`](https://github.com/en-dash-consulting/n-dx/commit/4b7204fd9926fbd3a41601b542f487ad1f4d9cf2), [`3cd1664`](https://github.com/en-dash-consulting/n-dx/commit/3cd1664662f71e5865e6c74b552eb70c7221b2db), [`4b7204f`](https://github.com/en-dash-consulting/n-dx/commit/4b7204fd9926fbd3a41601b542f487ad1f4d9cf2), [`7be8379`](https://github.com/en-dash-consulting/n-dx/commit/7be83796b8981605098585bce8be8268619e4678), [`7be8379`](https://github.com/en-dash-consulting/n-dx/commit/7be83796b8981605098585bce8be8268619e4678), [`7be8379`](https://github.com/en-dash-consulting/n-dx/commit/7be83796b8981605098585bce8be8268619e4678), [`59fccae`](https://github.com/en-dash-consulting/n-dx/commit/59fccae0ec65842af369807183cdd69811ddb277), [`b443577`](https://github.com/en-dash-consulting/n-dx/commit/b443577d69907a180f4625b2c2e3719cf95132cc), [`585a6aa`](https://github.com/en-dash-consulting/n-dx/commit/585a6aaa98fc688c9231323c38c1097efcc04487), [`3506b0c`](https://github.com/en-dash-consulting/n-dx/commit/3506b0ca7df0aab3d8c7eb2ee51c89b23114f13a), [`6b23fb4`](https://github.com/en-dash-consulting/n-dx/commit/6b23fb4d6dc8c32e2bb53e5cfbb73160f33dd5e5), [`0302c34`](https://github.com/en-dash-consulting/n-dx/commit/0302c34e458c49163f1dee54fca9ed9040cea9ba), [`f7d9145`](https://github.com/en-dash-consulting/n-dx/commit/f7d91459e19e7a869af31a4b991492fd6828149b), [`fde24d9`](https://github.com/en-dash-consulting/n-dx/commit/fde24d99d8e1bf07f7644906071245ac17fbe589), [`19db38a`](https://github.com/en-dash-consulting/n-dx/commit/19db38a8652f093a31bcf59440e47192f866c24e), [`bf99a38`](https://github.com/en-dash-consulting/n-dx/commit/bf99a3847b4942c64b6b8b19b4f25e0c897833ec), [`42411dd`](https://github.com/en-dash-consulting/n-dx/commit/42411dd71192597c6660f401417715e5d8d0549d), [`c186e03`](https://github.com/en-dash-consulting/n-dx/commit/c186e03f674c1bc27474f0633f5f65eb52465c3d), [`4f04ddc`](https://github.com/en-dash-consulting/n-dx/commit/4f04ddce7c213960d10c6ef4e835d7b23120afb0), [`d485985`](https://github.com/en-dash-consulting/n-dx/commit/d4859854c863e0425e3c677b622210d40685ba5b), [`ff2d75b`](https://github.com/en-dash-consulting/n-dx/commit/ff2d75b4f0b493f2e982df09c1755e204cd3fda4), [`11560a4`](https://github.com/en-dash-consulting/n-dx/commit/11560a4e5e67c01730de16c3bb54466cfca3e10d), [`17465a4`](https://github.com/en-dash-consulting/n-dx/commit/17465a49eb79275c012c09792df1e4619a598a5e), [`42e6fb4`](https://github.com/en-dash-consulting/n-dx/commit/42e6fb4f4329c023a753e6b7bad2656325acb4a6), [`c1bd269`](https://github.com/en-dash-consulting/n-dx/commit/c1bd269be939877961b5f899564e1a2f3ede672f), [`0547855`](https://github.com/en-dash-consulting/n-dx/commit/0547855004726514aedc2d387b621a9189036779), [`d2a4928`](https://github.com/en-dash-consulting/n-dx/commit/d2a4928035d155e3c9b5b0fae5df8fe04b7d0c53), [`a2546f9`](https://github.com/en-dash-consulting/n-dx/commit/a2546f90cc6bffdfc97f52372af799cb1dac1314), [`2aa69a1`](https://github.com/en-dash-consulting/n-dx/commit/2aa69a1e6dd0acc3bc595ca02c1a72d88739ea1f), [`af4af3b`](https://github.com/en-dash-consulting/n-dx/commit/af4af3b41f39f51e617a3fae46d1c7e390a6333c), [`32b0e02`](https://github.com/en-dash-consulting/n-dx/commit/32b0e0274fbf7e3c4ef542c4e1f5eb9fded0d019), [`bb2d738`](https://github.com/en-dash-consulting/n-dx/commit/bb2d73848a5de0b2ab81e3185163fb940970ac60), [`f4fd62d`](https://github.com/en-dash-consulting/n-dx/commit/f4fd62d7b66ab6428cac244c17b855318ce201cc), [`f4fd62d`](https://github.com/en-dash-consulting/n-dx/commit/f4fd62d7b66ab6428cac244c17b855318ce201cc), [`f948b1f`](https://github.com/en-dash-consulting/n-dx/commit/f948b1fc305b36c884ffd44e1daae2e5ec654a0e), [`33eadf5`](https://github.com/en-dash-consulting/n-dx/commit/33eadf52d1377cfdbcc1c4f99ead273ffa97388f), [`06d5ac8`](https://github.com/en-dash-consulting/n-dx/commit/06d5ac849adc36fbe8e77ef5d4e5652636f74a1f), [`aa03be5`](https://github.com/en-dash-consulting/n-dx/commit/aa03be54049ba6ebdc9f2ed038a89ca6df5bd503), [`381f745`](https://github.com/en-dash-consulting/n-dx/commit/381f7453cb4d66450e3cf7de2a71cad572a574e7), [`2977955`](https://github.com/en-dash-consulting/n-dx/commit/2977955ec029f4991f58b2fb51a7b4e37a1d5dae), [`05950f9`](https://github.com/en-dash-consulting/n-dx/commit/05950f9b310a919b3b7ce15229228192ab2a2cd1), [`3e9a862`](https://github.com/en-dash-consulting/n-dx/commit/3e9a862ed363b7ef562bb1505ee9830bf14fa438), [`cb21e60`](https://github.com/en-dash-consulting/n-dx/commit/cb21e60731705bad0f355db7e1280b5d8a2490b7), [`4d91a4c`](https://github.com/en-dash-consulting/n-dx/commit/4d91a4c70c4d6069849722a1763bbd69efe3b62b), [`e29888f`](https://github.com/en-dash-consulting/n-dx/commit/e29888fe9a4eb9fa46a38d2b7865ebef5cf985ad), [`ad726d8`](https://github.com/en-dash-consulting/n-dx/commit/ad726d86cd4085967cde80db6feaab54a777bbca), [`fe16f13`](https://github.com/en-dash-consulting/n-dx/commit/fe16f13c8a52c565c04323c7e308e759ef1df389), [`7bbe69f`](https://github.com/en-dash-consulting/n-dx/commit/7bbe69f7cd707d1a9cf36937dbc9379b5e12de81), [`d10911f`](https://github.com/en-dash-consulting/n-dx/commit/d10911f20aba8b27e867f1fa4edb88388a4caa5d), [`c815061`](https://github.com/en-dash-consulting/n-dx/commit/c815061178bd3e4849dfe65926ff5601db9c6090), [`23ecc8f`](https://github.com/en-dash-consulting/n-dx/commit/23ecc8f567b1d7e62cc3d4bc9b53aeff6840c9ac), [`5a1d39e`](https://github.com/en-dash-consulting/n-dx/commit/5a1d39eabc9194c2b9e3304b2ddc63e400c0b794), [`a443c57`](https://github.com/en-dash-consulting/n-dx/commit/a443c5736e01893884b8db688daed6dd2e0c6a4d), [`371d27a`](https://github.com/en-dash-consulting/n-dx/commit/371d27ada500330fa175e28abedd0ec8e050bb81), [`1270a66`](https://github.com/en-dash-consulting/n-dx/commit/1270a66b83cbc81ace5512beb8bf45562bfbb848), [`339610c`](https://github.com/en-dash-consulting/n-dx/commit/339610cbec3ae56aa7cb6da1901ab573dd1f371f), [`6e6b7a3`](https://github.com/en-dash-consulting/n-dx/commit/6e6b7a320191028ce777b57b15eef0a036f687f8), [`fd6f706`](https://github.com/en-dash-consulting/n-dx/commit/fd6f706908b42dd5b57fc038cfe21fd3254b5274), [`df3442b`](https://github.com/en-dash-consulting/n-dx/commit/df3442b6c9121420dd2b072e951d81b8672a5132), [`54331b6`](https://github.com/en-dash-consulting/n-dx/commit/54331b6b6a2a086713eb51eda00d10c2f039b0d9), [`c2e0872`](https://github.com/en-dash-consulting/n-dx/commit/c2e08724e2016a1bd47de35b0a0940d51b0afaff), [`d0f1134`](https://github.com/en-dash-consulting/n-dx/commit/d0f11344b7543f1fbaebe07548087f356d0d3b25), [`1cf392f`](https://github.com/en-dash-consulting/n-dx/commit/1cf392f9e308690adcc1bc6f1a0e0151b4ab214a), [`72b5ba2`](https://github.com/en-dash-consulting/n-dx/commit/72b5ba26543e7763f872704e27e3dc45dfcc4afb), [`4f04ddc`](https://github.com/en-dash-consulting/n-dx/commit/4f04ddce7c213960d10c6ef4e835d7b23120afb0), [`0b3466d`](https://github.com/en-dash-consulting/n-dx/commit/0b3466d7ae70299577acb93ce8b3bdc18a5c93e2), [`d0f1134`](https://github.com/en-dash-consulting/n-dx/commit/d0f11344b7543f1fbaebe07548087f356d0d3b25), [`5873368`](https://github.com/en-dash-consulting/n-dx/commit/5873368d4abdb88492521c6528df62b0f9b9474a), [`5873368`](https://github.com/en-dash-consulting/n-dx/commit/5873368d4abdb88492521c6528df62b0f9b9474a), [`5873368`](https://github.com/en-dash-consulting/n-dx/commit/5873368d4abdb88492521c6528df62b0f9b9474a), [`5873368`](https://github.com/en-dash-consulting/n-dx/commit/5873368d4abdb88492521c6528df62b0f9b9474a), [`5873368`](https://github.com/en-dash-consulting/n-dx/commit/5873368d4abdb88492521c6528df62b0f9b9474a), [`9c8e3f7`](https://github.com/en-dash-consulting/n-dx/commit/9c8e3f7fb30a193772d9225ef149c1ed48759f61), [`ae6ad13`](https://github.com/en-dash-consulting/n-dx/commit/ae6ad13e983653e488da35e9e2f31efbfcc0573b), [`1192fd1`](https://github.com/en-dash-consulting/n-dx/commit/1192fd16919f8dfa2a3ee6aabfe59def2c450206), [`c6c218e`](https://github.com/en-dash-consulting/n-dx/commit/c6c218ec38424fec1d9635413311c901631a958a), [`9c8e3f7`](https://github.com/en-dash-consulting/n-dx/commit/9c8e3f7fb30a193772d9225ef149c1ed48759f61), [`660c200`](https://github.com/en-dash-consulting/n-dx/commit/660c200c201b99b3cd257bc7c7d8b04c7a4ef411)]:
  - @n-dx/hench@1.0.0
  - @n-dx/llm-client@1.0.0
  - @n-dx/web@1.0.0
  - @n-dx/sourcevision@1.0.0
  - @n-dx/rex@1.0.0
  - @n-dx/graview@1.0.0

## 0.10.5

### Patch Changes

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`4eb161d`](https://github.com/en-dash-consulting/n-dx/commit/4eb161d14206e280d6193388f798b0a1d0108bfd) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze --fast` no longer checks the npm registry for a newer n-dx, so the static-only batch path (`ndx init --no-llm`, then `ndx analyze --fast`) makes no network request.
  
  `ndx analyze --help` now lists `--fast`. An invented legacy PHP estate fixture and an end-to-end test of that batch path cover PHP detection, include resolution, database tables, legacy construct counts, parse problems, and the absence of model calls, network requests and secret values.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`c0312ba`](https://github.com/en-dash-consulting/n-dx/commit/c0312ba073856eeda452d5b4fe969eb78fd6dc2e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx hench record` measures Codex assisted-skill usage from cumulative rollout counters and reports unavailable usage explicitly.
  
  Start with `n-dx hench usage mark --task=<id>`. Codex discovery uses `CODEX_THREAD_ID` and `CODEX_HOME`; explicit session and transcript flags support wrappers. Cached input is separated from fresh input, repeated counters are ignored, and nested records exclude previously attributed spans. Claude message accounting remains supported.
  
  Codex records retain their vendor when usage is unavailable, supplied explicitly, or disabled. A transcript from a different vendor cannot consume the selected session's marks or watermark.
  
  Action needed: use marks instead of `--since` for Codex rollouts. Missing counters, unsupported formats, and counter resets preserve the boundary for recovery and report unavailable diagnostics. Partial transcripts report partial diagnostics.
  
  Soft freeze: additive Codex transcript discovery and persisted diagnostics; existing Claude commands and record fields remain available.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`35c3d57`](https://github.com/en-dash-consulting/n-dx/commit/35c3d574f49f8e6bcbf8b6d3ad409e04a134d6e0) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx pair-programming` confines its Codex reviewer to read-only access with approvals disabled and credential masking, regardless of broader native sandbox settings.
  
  Action needed: use a Codex CLI supporting `--strict-config`. Reviewer commands cannot write files; configured test commands continue to run separately on the host.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`1d98c43`](https://github.com/en-dash-consulting/n-dx/commit/1d98c439e2ca62fa47a5dfe27894f32a1b91b39f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `llm.effort` now controls supported Codex CLI and OpenAI API reasoning effort, including agent execution and review.
  
  Codex checks the selected client's advertised model capabilities before sending an override. Unsupported settings and unavailable capability information warn clearly. OpenAI blocking and streaming requests validate effort against model support. Without an explicit rule, existing client settings and defaults remain unchanged.
  
  `n-dx config` accepts `none`, `minimal`, and `ultra` alongside the existing effort levels, and recognizes `agent.review`. Each provider still checks support for the selected model before sending the setting.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`5424d95`](https://github.com/en-dash-consulting/n-dx/commit/5424d95cff4272c252493733ced790cd198e822c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx` uses Luna, Sol 6.1 and Astra for unpinned Codex light, standard and heavy work, with matching init choices and dashboard defaults.
  
  Action needed: To retain a previous standard execution default, set `n-dx config llm.codex.model <model-id> .`. This pins standard work only. Preserve heavy work with `n-dx config llm.tiers.codex.heavy <model-id> .` and light work with `n-dx config llm.tiers.codex.light <model-id> .` (or `n-dx config llm.codex.lightModel <model-id> .`). To retain a reviewer, set `n-dx config llm.codex.reviewModel <model-id> .`. Use the previous model ID for each slot you want to keep.
  
  Routine review uses Sol 6.1; a saved heavy review tier uses Astra. Existing execution, tier, Hench, task and reviewer pins are preserved without rewriting saved settings. GPT-5.5 remains selectable with an API-key-only label reflecting its ChatGPT sign-in retirement.
  
  The heavy tier pin also retains the model for saved `run.reviewTier: heavy` reviews. Such a saved tier takes precedence over `llm.codex.reviewModel`; explicit task reviewer models and CLI reviewer overrides still win.
  
  These are workload recommendations, not n-dx benchmarks or proof of account access. Codex effort remains at client defaults pending separate effort support.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`55540e2`](https://github.com/en-dash-consulting/n-dx/commit/55540e27ad2f69222d2e24a5a7bb8aa56a289961) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze` now recognises third-party libraries copied into a repository by hand and leaves them out of zones, classification, the call graph, primary-language detection, readiness evidence and migration totals.
  
  Mark them with `sourcevision.thirdParty` globs in the project config, `--third-party=<glob>` or `--third-party-file=<path>`; well-known libraries (PHPExcel, YUI, EditArea, the AuthorizeNet SDK, TinyMCE and others) are recognised from their own headers or directory names. A `!glob` denies a match.
  
  Each such file stays in `inventory.json`, marked `thirdParty` with the reason and counted in `summary.thirdParty`, and imports into it still resolve. Analyze prints one line with the count per reason. `--include-third-party` maps them in `callgraph.json`. `sdlc-profile.json` counts their legacy constructs and dynamic code apart, under `ecosystem.<language>.thirdParty`, and an `outbound.json` call inside one is kept and marked `thirdParty`. A repository whose libraries had been read as application code gets a different, smaller zone map, by design.

- [#1030](https://github.com/en-dash-consulting/n-dx/pull/1030) [`2ce6af6`](https://github.com/en-dash-consulting/n-dx/commit/2ce6af611485d92ec0451e3705201a158795ee9e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx config hench.testGate.maxWorkers` refuses any value that is not a whole number of at least 1, such as `0`, `-1`, `2.5` or `abc`.
  
  Hench's own config schema rejects those values, so saving one would stop `hench config` and `hench record` from loading the file and make `ndx work` drop the whole `testGate` block.

- [#1037](https://github.com/en-dash-consulting/n-dx/pull/1037) [`86a02f9`](https://github.com/en-dash-consulting/n-dx/commit/86a02f9bf6258cf1bb66cfc8f432dd9b1dc78056) Thanks [@endash-shal](https://github.com/endash-shal)! - Settings › Project no longer lists eight feature toggles that nothing read: call graph, enrichment, component catalog, parent auto-complete, budget enforcement, auto-retry, guard rails and adaptive workflow.
  
  Switching them never changed anything. The call graph and component catalog are built on every analysis, enrichment follows the analyze mode, parents always auto-complete, and guard rails are always on. Budget enforcement and adaptive workflow were never built. `PUT /api/features` now refuses the eight keys as unknown, and `ndx config --help` and the static export no longer name them. A `.n-dx.json` that still stores one loads as before, and the stored value is ignored, as it always was.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`1ef17b6`](https://github.com/en-dash-consulting/n-dx/commit/1ef17b65a5f40a669b55ff0e26b9a7f9048cd591) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx config --help` and run diagnostics explain capability-gated Codex forks and identity fallbacks without denying session resume support.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`33fb91b`](https://github.com/en-dash-consulting/n-dx/commit/33fb91b99566fc200f81a2cb38bb3e52c7ab2034) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx init --no-llm` initializes a project with no model call, no vendor CLI spawn and no network request, for batch runs over many repositories.
  
  Under `--no-llm`, init skips the vendor auth check, the `claude` lookup behind MCP registration (`--mcp-scope=local` registers nothing) and the update check, and it never prompts for a provider or model. It prints one line naming what it skipped, and the summary reads `Model features  not checked (--no-llm)`. The vendor is recorded only from `--provider` or existing config, unchecked; with neither, init leaves it unset instead of stopping. No `claude_commands.log` is written. Init's analysis was already `--fast`.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`5c647ef`](https://github.com/en-dash-consulting/n-dx/commit/5c647eff4109f89137dae0e49fb6b0754bc6400c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze` now leaves minified bundles out of `callgraph.json`; `--include-minified` maps them again.
  
  A file is minified when its name is `*.min.js`, `*.min.mjs`, `*.min.cjs`, `*.min.css`, `*-min.js`, `*.bundle.js` or a JS/CSS source map, or when a JS or CSS file has a line over 2,000 characters in its first 64 KiB. The inventory gives these files role `generated` wherever they sit, and still lists them. The call graph and the component catalog no longer parse files with role `generated` or `asset`, so a committed jQuery or theme bundle no longer adds hundreds of thousands of functions to `callgraph.json`. The analyze log names how many minified files were left out. `callgraph.json` covers JavaScript and TypeScript only; PHP call facts are not in it yet.
  
  Call-cycle counting no longer overflows the stack on a call chain thousands of functions deep.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`7f7a8fe`](https://github.com/en-dash-consulting/n-dx/commit/7f7a8fe8e1140f6322efb8eaa37514001eab1eb8) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze` now detects a folder that is a near-copy of another, such as a legacy `edit/` beside `app/`, and counts its identical files once.
  
  Each identical file of the copy is marked `mirrorOf` in `inventory.json` with its counterpart's path, `summary.mirrored` counts them, and analyze prints one `[mirror]` line per pair. Those files are left out of zones, classification, the call graph and migration totals; files where the copy diverged stay first-party. `sourcevision.mirrors` in the project config sets a pair (`{ "edit/": "app/" }`) or denies one (`{ "edit/": false }`).

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`a592749`](https://github.com/en-dash-consulting/n-dx/commit/a5927499f0f28212f41c6e494490a6c617fd5511) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze` now detects PHP repositories as PHP instead of analysing them as TypeScript, and `php` is a valid `language` setting in `ndx config` and on Settings › Project.
  
  A repository is PHP when it has a root `composer.json` (weighed by source count against other markers, as for any language), or, with no other marker, a `.php` file at its root or an `index.php` in `public/`, `web/`, `htdocs/`, `www/` or `public_html/`. A TypeScript repository with a few PHP files keeps its detection. PHP files are inventoried and classified only; no PHP pack exists yet, so imports, zones and every other artifact are unchanged for them.
  
  `.inc`, `.module` and `.install` count as PHP only in a PHP repository. There, `vendor/` is skipped only beside a `composer.json`, so hand-copied libraries in a legacy `vendor/` are inventoried, and `cache/`, `tmp/` and `.phpunit.cache/` are skipped unless they directly hold a `.php` file. `.phtml`, `.php3`, `.php4` and `.php5` files are labelled PHP in every repository.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`49dee85`](https://github.com/en-dash-consulting/n-dx/commit/49dee851a3540036c873f00187b9aaedb923a723) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx init` preserves project Codex model pins, unrelated settings and operator MCP servers while refreshing n-dx-owned MCP tables.
  
  Action needed: If init reports an unsafe TOML merge, resolve duplicate definitions or express unsupported syntax using ordinary `[table]` definitions and simple keys before rerunning `n-dx init`.
  
  Unreadable, linked or unsupported existing configs are left untouched. Inline tables, array tables, dotted assignments and multiline strings require manual conversion; Claude setup is unchanged.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`d5e1f90`](https://github.com/en-dash-consulting/n-dx/commit/d5e1f90f795c8e042c56e003dfad9fd6e1a51198) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx` preserves explicit Codex model pins across configuration, task execution and review, including older IDs supported by API-key authentication.
  
  Action needed: If Codex rejects a pinned model with ChatGPT authentication, explicitly select an available model in the originating setting, or configure an API key with `n-dx config credentials.codex` and select `n-dx config llm.codex.auth api` if your API project supports that model.
  
  Model defaults no longer replace older pins. Authentication-specific model rejections explain the choice without changing settings or retrying with another model. Older IDs missing from the pricing table are reported as unknown instead of using a replacement model's rates as known prices.
  
  Long, repetitive provider errors no longer stall Codex model-rejection guidance.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`c0bb4bc`](https://github.com/en-dash-consulting/n-dx/commit/c0bb4bc31fa8c608a06434ed2a365e52fb1482d2) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx init` preserves operator MCP settings and model pins when refreshing assistant setup or switching providers.
  
  Codex config refusals leave existing bytes intact while instructions and skills still refresh. MCP launch updates retain disabled-server settings, timeouts, extra fields and adjacent comments. Interactive confirmation keeps off-catalog pins, and provider switches retain each vendor's own compatible pin. Invalid namespace pins are cleared with a diagnostic.

- [#1096](https://github.com/en-dash-consulting/n-dx/pull/1096) [`624a286`](https://github.com/en-dash-consulting/n-dx/commit/624a2866587ec56dcb72b05163566b9780cfa835) Thanks [@endash-shal](https://github.com/endash-shal)! - Internal: remove dead code without changing behaviour: empty placeholder modules, unused re-export barrels and shims, unexported helpers and exports nothing imported, and unused locals in the dashboard.
  
  Removed `hench/src/tools/pr-status-trailers.ts`, `hench/src/process/exec-shell.ts`, `hench/src/types/index.ts`, `rex/src/core/compact-single-children.ts` and `sourcevision/src/analyzers/index.ts`; none had an importer. The `./dist/*` subpaths of those files no longer exist; that export is an internal escape hatch with no stability guarantee.

- [#1085](https://github.com/en-dash-consulting/n-dx/pull/1085) [`eabf67c`](https://github.com/en-dash-consulting/n-dx/commit/eabf67c1f92168a33763dfdf1087fbc75fac206a) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx start --preview` is removed: the editable UI layout mock-up it served on port 3118 no longer ships, and the flag is now refused.
  
  Action needed: stop a preview server that is still running with `ndx start --preview stop .` before upgrading, and delete any leftover `.n-dx-preview.pid` and `.n-dx-preview.port` files from the project root. After the upgrade, `ndx start --preview` exits with an error rather than starting or stopping anything.
  
  The preview was a design surface for rearranging the dashboard's layout, not a second dashboard. The `web preview` subcommand, its `--file=` option, the `packages/web/src/preview/` documents and the `dist/preview/` copy in the published `@n-dx/web` package go with it. The flag is refused rather than ignored so that `ndx start --preview stop` cannot fall through to stopping the dashboard.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`a1cf1a2`](https://github.com/en-dash-consulting/n-dx/commit/a1cf1a29169fb953a90353e0fefc23025e5592a1) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx config` explains that `agent.review` controls effort only, and Settings shows the actual reviewer separately from model tiers.
  
  Choose the reviewer with `llm.<vendor>.reviewModel` or a task's saved `reviewTier` or `reviewModels`. Existing model precedence and effort rules remain unchanged; an `llm.routes.agent.review` entry has no effect and no longer appears as an active route override.

- [#1065](https://github.com/en-dash-consulting/n-dx/pull/1065) [`abd2b76`](https://github.com/en-dash-consulting/n-dx/commit/abd2b7619e6cd212a9a7415b431c56cc8728dafa) Thanks [@endash-shal](https://github.com/endash-shal)! - Internal: refactor packages/core and the root scripts without changing CLI output: config set and get share one validator, colour goes through cli-brand, and runExport and runWeb are split into named steps.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`2f58d1c`](https://github.com/en-dash-consulting/n-dx/commit/2f58d1c309c8ee327a9209f8bff28c67bead098f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `sv analyze --fast` now makes no model or network calls: no TypeSafe (Jev) judgment requests and no `claude_commands.log` in the project, even with a TypeSafe key set.
  
  Action needed: a run that relied on Jev judgments (move, finding, fragility, typed-finding grading) while passing `--fast` gets none now; drop `--fast` to keep them.
  
  Every judgment route resolves to none under `--fast`, and a text-model call is refused, so no phase can reach a model whatever keys or config exist. The `rex tree` and `rex tree-diff` reads behind `pr-markdown.md`, and the `ps` liveness check, are no longer written to `claude_commands.log`: they are not vendor-CLI calls. `pr-markdown.md` is unchanged. `execFileSyncCli` takes `logInvocation: false` for such calls.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`e2da44e`](https://github.com/en-dash-consulting/n-dx/commit/e2da44ecfb4c29e3aa446f8c6c93158cf3001852) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx` now warns when a project on the `.ndx/` layout also has a root `.n-dx.json` or `.n-dx.local.json`, which it never reads.
  
  Action needed: move those settings into `.ndx/config.json` (or `.ndx/config.local.json`), or set them with `ndx config`, then delete the root file.
  
  The warning names each ignored file and its top-level sections, never values, and prints once per command. Before this, a setting such as `cli.timeouts.analyze: 0` in a stray root file silently did not apply. The file is not read as a fallback: each layout has one config source.
- Updated dependencies [[`af36dc6`](https://github.com/en-dash-consulting/n-dx/commit/af36dc66cc229035cfff1814c38e06bba8e81eb3), [`c9fc650`](https://github.com/en-dash-consulting/n-dx/commit/c9fc650f18903e44ddb75c58b034bd6018340d2e), [`1ef17b6`](https://github.com/en-dash-consulting/n-dx/commit/1ef17b65a5f40a669b55ff0e26b9a7f9048cd591), [`308f160`](https://github.com/en-dash-consulting/n-dx/commit/308f160c85bc5cb15e12df3a524ab22e4c0e2901), [`c0312ba`](https://github.com/en-dash-consulting/n-dx/commit/c0312ba073856eeda452d5b4fe969eb78fd6dc2e), [`e8dec22`](https://github.com/en-dash-consulting/n-dx/commit/e8dec22113fcea939ecd660ef67e3cde3cd9df65), [`0c0a34a`](https://github.com/en-dash-consulting/n-dx/commit/0c0a34aa5a868a924123f27add587bb75a46ecc5), [`c906090`](https://github.com/en-dash-consulting/n-dx/commit/c9060900bbce00a2fdffaf02c8e865ac9dfeb1d0), [`3c39a05`](https://github.com/en-dash-consulting/n-dx/commit/3c39a05a8bffb6bd6bbaa8c87a03a5bd83270fdd), [`0915a65`](https://github.com/en-dash-consulting/n-dx/commit/0915a6527b22ed5bada412d6ef89d0dfbef30a07), [`5920d1c`](https://github.com/en-dash-consulting/n-dx/commit/5920d1c0a8cce73a8e2807152a3b4fc40af09a27), [`f2a6963`](https://github.com/en-dash-consulting/n-dx/commit/f2a6963b6fb79981bf884dedc55e971b520489b5), [`ba035fe`](https://github.com/en-dash-consulting/n-dx/commit/ba035fe67baf09e33eae03ffb66b6fc94c9384a6), [`6e42626`](https://github.com/en-dash-consulting/n-dx/commit/6e426266b307a8dc162326bfc48a6b5ead707500), [`72ff8ef`](https://github.com/en-dash-consulting/n-dx/commit/72ff8efe0997769ddca7ac02a0e3f98f0e70667d), [`35c3d57`](https://github.com/en-dash-consulting/n-dx/commit/35c3d574f49f8e6bcbf8b6d3ad409e04a134d6e0), [`8ab0fbd`](https://github.com/en-dash-consulting/n-dx/commit/8ab0fbde5cfd01b101bc52e8219c616c9efdb729), [`388ea30`](https://github.com/en-dash-consulting/n-dx/commit/388ea30de298e7db30f01f9aaf9aba2813d5dabc), [`35c3d57`](https://github.com/en-dash-consulting/n-dx/commit/35c3d574f49f8e6bcbf8b6d3ad409e04a134d6e0), [`5a62b27`](https://github.com/en-dash-consulting/n-dx/commit/5a62b2765a585347ad9e91187623817f2617c090), [`5d5d269`](https://github.com/en-dash-consulting/n-dx/commit/5d5d269b5d64866b85efbfaebddb04d234df7755), [`5a62b27`](https://github.com/en-dash-consulting/n-dx/commit/5a62b2765a585347ad9e91187623817f2617c090), [`1d98c43`](https://github.com/en-dash-consulting/n-dx/commit/1d98c439e2ca62fa47a5dfe27894f32a1b91b39f), [`66d672d`](https://github.com/en-dash-consulting/n-dx/commit/66d672d8eda9875885ff6cd48c5503f350d89edb), [`6ac371e`](https://github.com/en-dash-consulting/n-dx/commit/6ac371eb122ec2c531acbf4584146efba5061a4b), [`231b98e`](https://github.com/en-dash-consulting/n-dx/commit/231b98e2aab4c0c40dad63618137d9b5a0a1b177), [`8386e6c`](https://github.com/en-dash-consulting/n-dx/commit/8386e6c5c4c9a8b3eaaa8a3ea2cda26a9c3eb2ea), [`5424d95`](https://github.com/en-dash-consulting/n-dx/commit/5424d95cff4272c252493733ced790cd198e822c), [`6a6bb33`](https://github.com/en-dash-consulting/n-dx/commit/6a6bb3331547997eee9519a3ae5770cf9c0ad374), [`c225ddf`](https://github.com/en-dash-consulting/n-dx/commit/c225ddfcbca6a9ae128dbf93d86dc2dc58c33af3), [`f2a6963`](https://github.com/en-dash-consulting/n-dx/commit/f2a6963b6fb79981bf884dedc55e971b520489b5), [`a01e575`](https://github.com/en-dash-consulting/n-dx/commit/a01e5753f70be4774dab4e2a0bcc673e48d13d0c), [`55540e2`](https://github.com/en-dash-consulting/n-dx/commit/55540e27ad2f69222d2e24a5a7bb8aa56a289961), [`25acc43`](https://github.com/en-dash-consulting/n-dx/commit/25acc4306e0819052875cdd390c417e8e9774e8c), [`59b22c4`](https://github.com/en-dash-consulting/n-dx/commit/59b22c401d4bcc421af760f0f22f7f884a53a995), [`86a02f9`](https://github.com/en-dash-consulting/n-dx/commit/86a02f9bf6258cf1bb66cfc8f432dd9b1dc78056), [`f3d4e26`](https://github.com/en-dash-consulting/n-dx/commit/f3d4e269d52e036f1312b0734744bfb923896384), [`7c6aac8`](https://github.com/en-dash-consulting/n-dx/commit/7c6aac87a4e0b9d4d246862b477b44f4d66a1b01), [`1ef17b6`](https://github.com/en-dash-consulting/n-dx/commit/1ef17b65a5f40a669b55ff0e26b9a7f9048cd591), [`a6bf80f`](https://github.com/en-dash-consulting/n-dx/commit/a6bf80fc1daa45382635dcee48d808e2837283e7), [`4208a6a`](https://github.com/en-dash-consulting/n-dx/commit/4208a6a10e82a2b9d0507308f32795d0c16b6856), [`9593571`](https://github.com/en-dash-consulting/n-dx/commit/959357134677d6d2faddd95653eb856b9112cf7d), [`12f8590`](https://github.com/en-dash-consulting/n-dx/commit/12f85901302afb7e5aa9455cc7e2ed233681d5d4), [`e0d1d99`](https://github.com/en-dash-consulting/n-dx/commit/e0d1d99e274dae23cdbb98728b161383066490ab), [`506c354`](https://github.com/en-dash-consulting/n-dx/commit/506c354e5469d1fdef19fca2306f82f0fb298922), [`f07f977`](https://github.com/en-dash-consulting/n-dx/commit/f07f9776a0de58b274ba0c0748e975352a14caf6), [`4e8c9c3`](https://github.com/en-dash-consulting/n-dx/commit/4e8c9c3c92cc5113ae46fb0cae8d2186b5d891e7), [`cf31738`](https://github.com/en-dash-consulting/n-dx/commit/cf317382fb3db5b07ff855223eb505d8e676cd93), [`2be1521`](https://github.com/en-dash-consulting/n-dx/commit/2be15210f623e6d606e5ebdc718bf71e7161421a), [`2292ea5`](https://github.com/en-dash-consulting/n-dx/commit/2292ea556159b9fa13cf4a2dc9073f26b96a792f), [`a1cf1a2`](https://github.com/en-dash-consulting/n-dx/commit/a1cf1a29169fb953a90353e0fefc23025e5592a1), [`f4fe03f`](https://github.com/en-dash-consulting/n-dx/commit/f4fe03ffca61394ee750ba463444504f3cfee387), [`f4fe03f`](https://github.com/en-dash-consulting/n-dx/commit/f4fe03ffca61394ee750ba463444504f3cfee387), [`41e3dec`](https://github.com/en-dash-consulting/n-dx/commit/41e3dec6a7211bf7fb354d8307ec2a801dbc8253), [`ec3b1f6`](https://github.com/en-dash-consulting/n-dx/commit/ec3b1f6bf7c998e2afd430324ff3421a1f9cf587), [`a4bb77f`](https://github.com/en-dash-consulting/n-dx/commit/a4bb77fe7383886408471d587f687a2ff35fd137), [`0b2cff4`](https://github.com/en-dash-consulting/n-dx/commit/0b2cff4f72112b52261b2bb41eeaba48ff86d4e2), [`77faa2f`](https://github.com/en-dash-consulting/n-dx/commit/77faa2f5b6da92e66b22ec773fd5a1295f98214e), [`5c647ef`](https://github.com/en-dash-consulting/n-dx/commit/5c647eff4109f89137dae0e49fb6b0754bc6400c), [`7f7a8fe`](https://github.com/en-dash-consulting/n-dx/commit/7f7a8fe8e1140f6322efb8eaa37514001eab1eb8), [`966bfdc`](https://github.com/en-dash-consulting/n-dx/commit/966bfdc0227f593b9040408ed048af28a3e7c14f), [`796e7f7`](https://github.com/en-dash-consulting/n-dx/commit/796e7f7277a95c20bf9baabc6a83ec47b172da9f), [`ebcfab1`](https://github.com/en-dash-consulting/n-dx/commit/ebcfab1180b813b0482ba72b0c01ecda3485dfea), [`be3ca15`](https://github.com/en-dash-consulting/n-dx/commit/be3ca157bec442233a17495296baa6b8dd20eae1), [`144a340`](https://github.com/en-dash-consulting/n-dx/commit/144a3402adafdef7674df3f7611ea5c026eefc2b), [`f5b87db`](https://github.com/en-dash-consulting/n-dx/commit/f5b87db435673ff2b7cd145a5b97bd436d081a95), [`98a2c93`](https://github.com/en-dash-consulting/n-dx/commit/98a2c939f2081fe6c3825a5c85fcd629202bfe9e), [`e5b5f90`](https://github.com/en-dash-consulting/n-dx/commit/e5b5f90b163e340230a7b241a028bc5c5f4c432b), [`6bf5241`](https://github.com/en-dash-consulting/n-dx/commit/6bf5241853c8233ce5202eee62aefcee64ca6927), [`8aefbe2`](https://github.com/en-dash-consulting/n-dx/commit/8aefbe2a7f24f8ffc67cd1ba86e28ca93ebf33f1), [`9eddb9f`](https://github.com/en-dash-consulting/n-dx/commit/9eddb9f8bcf19d50b2de8662cf11c3e84bfc8fab), [`263d95e`](https://github.com/en-dash-consulting/n-dx/commit/263d95e1bd0d40c52b7e9bab1139a536a3b7b085), [`a592749`](https://github.com/en-dash-consulting/n-dx/commit/a5927499f0f28212f41c6e494490a6c617fd5511), [`0a55de6`](https://github.com/en-dash-consulting/n-dx/commit/0a55de6523e6ace586a206f68cec4ad1b80d4d5d), [`80bcac9`](https://github.com/en-dash-consulting/n-dx/commit/80bcac989a958219ad4d4b2ad61ba1dd68f6e72b), [`ba31076`](https://github.com/en-dash-consulting/n-dx/commit/ba31076b239493637a5fd8fff863b681d179e9ef), [`65fdd56`](https://github.com/en-dash-consulting/n-dx/commit/65fdd56f118fc85dc92bbc54516b6d9d16c47656), [`e82bf6b`](https://github.com/en-dash-consulting/n-dx/commit/e82bf6bf3df6532b800181f4d0add3b056670a22), [`fa3e4a3`](https://github.com/en-dash-consulting/n-dx/commit/fa3e4a37c721a7fc427248e2973960fb9c68c50f), [`966597b`](https://github.com/en-dash-consulting/n-dx/commit/966597bab5a972213e5a2a12edffee0092445a6d), [`1a0f47c`](https://github.com/en-dash-consulting/n-dx/commit/1a0f47c9b08862999ea1bf09628a43a35b17b883), [`f17f946`](https://github.com/en-dash-consulting/n-dx/commit/f17f94636d3a5d9ca51bb5c8615c720965bc0cc9), [`a6bf80f`](https://github.com/en-dash-consulting/n-dx/commit/a6bf80fc1daa45382635dcee48d808e2837283e7), [`f4fe03f`](https://github.com/en-dash-consulting/n-dx/commit/f4fe03ffca61394ee750ba463444504f3cfee387), [`6d42dbc`](https://github.com/en-dash-consulting/n-dx/commit/6d42dbce2a9121f03a6c4e7a4d23b2b490e5aaa1), [`d5e1f90`](https://github.com/en-dash-consulting/n-dx/commit/d5e1f90f795c8e042c56e003dfad9fd6e1a51198), [`2c9739e`](https://github.com/en-dash-consulting/n-dx/commit/2c9739e10aa95ec0d954ab9b561d5edd8ad46e45), [`3ac47f4`](https://github.com/en-dash-consulting/n-dx/commit/3ac47f47e8f81be0ac96a6386bea29beeffe3955), [`1c98c19`](https://github.com/en-dash-consulting/n-dx/commit/1c98c19d5edfcc3a8b44872c1801f6eaee9b2d73), [`68c5edf`](https://github.com/en-dash-consulting/n-dx/commit/68c5edf8a203e0c762489eb66a8f6873e32e2dc7), [`a1cf1a2`](https://github.com/en-dash-consulting/n-dx/commit/a1cf1a29169fb953a90353e0fefc23025e5592a1), [`624a286`](https://github.com/en-dash-consulting/n-dx/commit/624a2866587ec56dcb72b05163566b9780cfa835), [`0652ff9`](https://github.com/en-dash-consulting/n-dx/commit/0652ff9ab340ac5cf34ab004e066f47e988b35d1), [`eabf67c`](https://github.com/en-dash-consulting/n-dx/commit/eabf67c1f92168a33763dfdf1087fbc75fac206a), [`a1cf1a2`](https://github.com/en-dash-consulting/n-dx/commit/a1cf1a29169fb953a90353e0fefc23025e5592a1), [`56bf63e`](https://github.com/en-dash-consulting/n-dx/commit/56bf63e9000ff4142c2c1da33f35b110f54e9691), [`196c89c`](https://github.com/en-dash-consulting/n-dx/commit/196c89c94357fe21bb71f97081e60799c33eb9c1), [`9dd633b`](https://github.com/en-dash-consulting/n-dx/commit/9dd633baa14e4545b73ab5af2757beb4a3da08b1), [`c38983e`](https://github.com/en-dash-consulting/n-dx/commit/c38983e92756424a1126f8b553268b07cdcff9fc), [`0248eed`](https://github.com/en-dash-consulting/n-dx/commit/0248eed741f3e48ef39b986dc88e6a7a7fb65ab4), [`1dc0110`](https://github.com/en-dash-consulting/n-dx/commit/1dc01107170e5152c4874798bacd765fa490b8f8), [`fd9b253`](https://github.com/en-dash-consulting/n-dx/commit/fd9b2536ee201bbd236cf4d5bf1ed53f7e7199c1), [`9008d2b`](https://github.com/en-dash-consulting/n-dx/commit/9008d2b0340cdc5f8b1fccd5dcdfd05f1391c646), [`7cafacd`](https://github.com/en-dash-consulting/n-dx/commit/7cafacd93a2369e4d6375b4e1a0815b13f9f345e), [`138bbd8`](https://github.com/en-dash-consulting/n-dx/commit/138bbd81fed2c7fb2d5b7c116c03fc71e1a9c775), [`5d4fad4`](https://github.com/en-dash-consulting/n-dx/commit/5d4fad41c207e4086726d6ae571a226b69b5f997), [`d855463`](https://github.com/en-dash-consulting/n-dx/commit/d8554634a37ac5c7940c9081ffcb1989db72fdfb), [`fe25567`](https://github.com/en-dash-consulting/n-dx/commit/fe255678941fd285560d777804dfe641e442bf04), [`00722e5`](https://github.com/en-dash-consulting/n-dx/commit/00722e5341e0960ffe451f3324b63f42d180aa5e), [`d8d9f8a`](https://github.com/en-dash-consulting/n-dx/commit/d8d9f8a5c4f1696e7236f219d40bbcbfbb0f1715), [`2f58d1c`](https://github.com/en-dash-consulting/n-dx/commit/2f58d1c309c8ee327a9209f8bff28c67bead098f), [`74ae005`](https://github.com/en-dash-consulting/n-dx/commit/74ae0053aac3a2d49c8058849eb63475b7e0b931), [`d4d2866`](https://github.com/en-dash-consulting/n-dx/commit/d4d28664500af935874abbc49084703d7e28871f), [`d5a1113`](https://github.com/en-dash-consulting/n-dx/commit/d5a11132066197c0ad84ef4be705d975ef74f88f), [`a4f0ab9`](https://github.com/en-dash-consulting/n-dx/commit/a4f0ab91e1c6a69c86a296edb0e26bd831126f76), [`22150df`](https://github.com/en-dash-consulting/n-dx/commit/22150df71a60690a70be66fbfc7c7a4e239453d6), [`57ce619`](https://github.com/en-dash-consulting/n-dx/commit/57ce61952f5ed1cae0e4fb5c1c64ad4aec61a783), [`5e253e4`](https://github.com/en-dash-consulting/n-dx/commit/5e253e4a8e2043ddf5082703e307850f29e1a2ec), [`1799c93`](https://github.com/en-dash-consulting/n-dx/commit/1799c934c784eae570c14d5471432baf579fbe73)]:
  - @n-dx/hench@0.10.5
  - @n-dx/sourcevision@0.10.5
  - @n-dx/web@0.10.5
  - @n-dx/llm-client@0.10.5
  - @n-dx/rex@0.10.5
  - @n-dx/graview@0.10.5

## 0.10.4

### Patch Changes

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`eb59a53`](https://github.com/en-dash-consulting/n-dx/commit/eb59a5322c32639fdc5b9c11f964d004592d5461) Thanks [@ryrykeith](https://github.com/ryrykeith)! - On a v2 tree, `n-dx work` names runnable changes as changes and tasks as tasks.
  
  Hench prints "Change: <title> (runs as one task)" for a task-less change and "Task: <title> (in change <title>)" for a task. The adversarial reviewer says a capture lands as an Inbox change. `n-dx work` help says `--task` takes a task or a change that runs as one task and lists `--mine` and `--tags`; `rex next` help says task or change, and its empty-tree hint on v2 is `rex add --title=...`. A v1 tree keeps its words.

- [#1045](https://github.com/en-dash-consulting/n-dx/pull/1045) [`e3e12a0`](https://github.com/en-dash-consulting/n-dx/commit/e3e12a01aa2bdb24b67dcf92eb8c217e70feb0b6) Thanks [@endash-shal](https://github.com/endash-shal)! - Two `ndx start` run at once against an older hub now both succeed; the second joins the hub the first started instead of failing to register.
  
  Each `ndx start` checks the hub in several steps. When the other command stopped the old hub between two of them, `hub.pid` still named the stopped hub until the new one recorded itself, and the check read that as a hub not identified as this user's. The command then said the hub "was left running because it could not be identified as this user's hub (the recorded hub … is not running)" and failed with `Registering with the n-dx hub failed (unreachable)`. It now waits for the port to come free or for the other command's hub to answer, and judges the hub there again. The same holds while the stopped hub is still shutting down: it closes its port before it stops its projects and removes `hub.pid`, and the check now waits for it to finish instead of calling the port someone else's. Nothing is sent to the port until a listener there is identified as this user's hub.
  
  When both commands start a hub at the same moment, the one whose hub loses the port now keeps waiting for the winner to answer and joins it. Before, it gave up as soon as its own hub exited, if the winner had not yet recorded its pid.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`5a5ba25`](https://github.com/en-dash-consulting/n-dx/commit/5a5ba255744cae2a0fb68ea73a42d3df4bcd9bac) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The docs glossary defines task, runs as one task, PRD edits and track, and notes that the change kind Feature is a kind, not a v1 level.

- [#1020](https://github.com/en-dash-consulting/n-dx/pull/1020) [`9222084`](https://github.com/en-dash-consulting/n-dx/commit/9222084daa1d528329c786071b5e15afef6bb7ea) Thanks [@endash-shal](https://github.com/endash-shal)! - New `hench.projectSkills` setting names project skills that `ndx work` agents read before the work each one covers (opt-in, default none).
  
  Each name is a directory under `.claude/skills/` or `.agents/skills/`. Every run's system prompt lists the named skills by path and description and tells the agent to read the file first, because a run cannot invoke a skill by name: hench does not grant Claude's `Skill` tool, whose `allowed-tools` frontmatter could widen the run's command policy. A name with no `SKILL.md` is skipped with a warning. The setting is opt-in because the same directories hold operator workflows such as `ndx-work` that a running agent must not follow. Set it with `ndx config hench.projectSkills '["<name>"]' .`; the dashboard lists it under execution settings.

- [#1021](https://github.com/en-dash-consulting/n-dx/pull/1021) [`994117a`](https://github.com/en-dash-consulting/n-dx/commit/994117acc6ae59d1aabb6d6349770fce25f6a39f) Thanks [@endash-shal](https://github.com/endash-shal)! - Changes, tasks and subtasks take an optional plain-language `summary` that says, for a non-coder, what the work does and why it is worth doing.
  
  `add_item`, `edit_item` (an empty string removes it), `rex add --summary` and `rex update --summary` set it. Analyze proposals ask the model for one, and `/ndx-capture` and `/ndx-plan` draft one with each item.

- [#1020](https://github.com/en-dash-consulting/n-dx/pull/1020) [`0abf04f`](https://github.com/en-dash-consulting/n-dx/commit/0abf04facbc72800eec937679320d87ac43cfd2e) Thanks [@endash-shal](https://github.com/endash-shal)! - Internal: the "Changeset Versioning" section of the generated `CLAUDE.md` and `AGENTS.md` now points changeset authors at `.claude/skills/ndx-release-notes/SKILL.md`, and its two existing rules are reworded more tightly to stay inside the Codex instruction-size budget.

- [#1011](https://github.com/en-dash-consulting/n-dx/pull/1011) [`d007823`](https://github.com/en-dash-consulting/n-dx/commit/d0078230c7ada1b710f97e4cf8b7620ce5888a11) Thanks [@endash-shal](https://github.com/endash-shal)! - n-dx recovers from a stale build itself instead of telling you to rebuild. On a source-linked checkout, `ndx start` (hub, `--here` and `--preview`) rebuilds `@n-dx/web` and the workspace packages it depends on when its `dist/` is older than its source, says so, and then spawns; a command whose package `dist/` is missing builds it and runs; `ndx export` builds a missing viewer. A failed automatic build exits non-zero with the build's own output. A published install missing a built file says it is incomplete and to reinstall.
  
  `ndx start` replaces a running hub that is older than the one it would start (see below for what counts as older): it stops that hub, starts the current build on the same port and home, and brings every project from `hub.json` back on its own `/p/<id>/` URL, then prints the sign-in link as usual. When an agent run or an MCP session is live on the old hub, the replacement is deferred to the first `ndx start` after that work ends, and `--replace-hub` forces it now. Project servers answer `GET /api/live-work` with what a restart would cut off: open MCP sessions and Sidecar turns in progress, the hub-scope Sidecar's included, all of which defer a replacement. A project whose live work cannot be read (a timeout, a server error) defers it too, and the note names that project; a server too old to have the route, or a project with no running server, has none. A start that fails once the old hub is stopped is tried again, and a second failure says that `hub.json` is intact and the next `ndx start` brings every project back.
  
  A hub running in the other authentication mode than `ndx start` asked for is replaced in the requested mode the same way, instead of `ndx start` asking you to stop it: an open hub becomes a token hub, and a token hub becomes an open one only when the command asked for no token (`--no-auth`, `web.auth=false`) and passed `--replace-hub`, which the notice says. Without `--replace-hub`, such a command joins the token hub and is served with the token, so one project's setting never turns the token off for every project on the hub. With live work on it the replacement defers, and an open hub still never serves a project that wants the token.
  
  Hub-side faults no longer end in restart advice. A hub started without `--ndx-cli` finds `@n-dx/core` beside its own package; a hub with no n-dx binary looks for its own entry again before each start and health check; `/api/hub/health` reports what is still missing as `faults`, and `ndx start` replaces such a hub. A sidecar stop the hub does not confirm is a note and no longer fails `ndx extensions disable`/`enable`/`remove`/`add`.
  
  `ndx start` replaces only a hub older than itself: one with no build identity, an older `@n-dx/web` version, or an earlier build of the same checkout (`/api/hub/health` now reports the hub's package root). A newer hub, or one started from another checkout, keeps serving, with a one-line note.
  
  When the automatic rebuild of a `dist/` that is there but lags its source fails, or another process still holds the rebuild after the wait, `ndx start` warns with the build's output and goes on with the existing build, leaving an older hub serving; only a missing build is fatal.
  
  When `ndx start` replaces the hub, signed-in dashboard tabs stay signed in: the old hub hands its live sessions (as digests, in an owner-only file the new hub deletes on reading) to the new one. `ndx hub stop` still signs every tab out. `@n-dx/llm-client` exports `writeOwnerOnlyFile`.
  
  Two `ndx start` that replace the same older hub at once both succeed: the second joins the hub the first started instead of failing on the port, and never stops it — a replacement stops only the hub it judged.
  
  The automatic rebuild's lock is claimed atomically when its owner is gone, and is stale once older than any rebuild may take, so two waiters never build into one `dist/` at once.

- [#998](https://github.com/en-dash-consulting/n-dx/pull/998) [`4f85124`](https://github.com/en-dash-consulting/n-dx/commit/4f851249de2b55320a54b0f1b90952d5ba1f4c0c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The Sidecar's change set card reads `PRD edits`, and the plan queue's lanes read `track`.
  
  The track label appears in the run-plan card, Live's Ready next, `n-dx work --plan-queue` output and help, the Ready next setting and the Sidecar lens instructions. JSON keys and the plan-queue schema are unchanged.
- Updated dependencies [[`ff4a6ff`](https://github.com/en-dash-consulting/n-dx/commit/ff4a6ffc0d060b82a32d4bfea3536cf64c44f4c0), [`9e19619`](https://github.com/en-dash-consulting/n-dx/commit/9e19619d6d054b63620aeacfbe72a17f6c609c8b), [`2b427e0`](https://github.com/en-dash-consulting/n-dx/commit/2b427e0ee976dab56f40ae5846d9463918b04808), [`e075c46`](https://github.com/en-dash-consulting/n-dx/commit/e075c46829f56f696424e1f6f03a95d535e0fab6), [`4f0d484`](https://github.com/en-dash-consulting/n-dx/commit/4f0d4843b1d525756160c1b1ac6483b20fd844fc), [`ca40bbe`](https://github.com/en-dash-consulting/n-dx/commit/ca40bbef422a85a327a4fdefbeadfdeffe2f1fd0), [`0e40be1`](https://github.com/en-dash-consulting/n-dx/commit/0e40be1173141f9dda359bfef36ea59e89a12e31), [`756264a`](https://github.com/en-dash-consulting/n-dx/commit/756264a4072bc66cf817f6e158d2789e2aa90d1c), [`eb59a53`](https://github.com/en-dash-consulting/n-dx/commit/eb59a5322c32639fdc5b9c11f964d004592d5461), [`ab81666`](https://github.com/en-dash-consulting/n-dx/commit/ab81666a7198577f0d7ad48ac08986d7ef49a850), [`ae73cd2`](https://github.com/en-dash-consulting/n-dx/commit/ae73cd212bcb64ab4667f2702fbf3446348a9ba9), [`6bd923f`](https://github.com/en-dash-consulting/n-dx/commit/6bd923f35c889904e6a5caac4258857490d2f3db), [`d6b1896`](https://github.com/en-dash-consulting/n-dx/commit/d6b1896792ae0aa5af95c1d940debbf084b5fbc3), [`627f8f4`](https://github.com/en-dash-consulting/n-dx/commit/627f8f4b3158facdd176cae7d562eab8bcd9f776), [`627f8f4`](https://github.com/en-dash-consulting/n-dx/commit/627f8f4b3158facdd176cae7d562eab8bcd9f776), [`627f8f4`](https://github.com/en-dash-consulting/n-dx/commit/627f8f4b3158facdd176cae7d562eab8bcd9f776), [`d6b1896`](https://github.com/en-dash-consulting/n-dx/commit/d6b1896792ae0aa5af95c1d940debbf084b5fbc3), [`5e1246b`](https://github.com/en-dash-consulting/n-dx/commit/5e1246b96ba207d5b1626b001524f393d7a64411), [`3871254`](https://github.com/en-dash-consulting/n-dx/commit/38712542caf94c4099e9370f01f2569b9679b546), [`499490c`](https://github.com/en-dash-consulting/n-dx/commit/499490c85cb9ac06f319eb688049f7c4a97ee487), [`a6de03b`](https://github.com/en-dash-consulting/n-dx/commit/a6de03b2be31b0f40f1f15e78ce9d6f72107258d), [`235c988`](https://github.com/en-dash-consulting/n-dx/commit/235c988e6b309deaa41237a07be1fb30861e7f5d), [`9222084`](https://github.com/en-dash-consulting/n-dx/commit/9222084daa1d528329c786071b5e15afef6bb7ea), [`32e7a80`](https://github.com/en-dash-consulting/n-dx/commit/32e7a80b1d99b7a265b39f1a65d1850aa5275773), [`f663dc0`](https://github.com/en-dash-consulting/n-dx/commit/f663dc0950b5f243ddc87fbb59172b18fbfae81e), [`9885ccf`](https://github.com/en-dash-consulting/n-dx/commit/9885ccf751000a7b113d8f0921f48a4b730501f3), [`568023b`](https://github.com/en-dash-consulting/n-dx/commit/568023b74d8b42754f8426e820167f0494981e8b), [`d37f6e7`](https://github.com/en-dash-consulting/n-dx/commit/d37f6e72999ab64f1430a8cf0a6e0ffe45227866), [`6b79868`](https://github.com/en-dash-consulting/n-dx/commit/6b79868c128eb4063050ce93f73a457246c65152), [`994117a`](https://github.com/en-dash-consulting/n-dx/commit/994117acc6ae59d1aabb6d6349770fce25f6a39f), [`748d4f2`](https://github.com/en-dash-consulting/n-dx/commit/748d4f26e3aa2f5a865373215c009fb2e2821a3e), [`5312457`](https://github.com/en-dash-consulting/n-dx/commit/5312457fb08315b340cd6cf8ce377fe630e8e01d), [`c01f270`](https://github.com/en-dash-consulting/n-dx/commit/c01f2709d4b5ea41a5d6112d1dd7ea89babdef84), [`f81f106`](https://github.com/en-dash-consulting/n-dx/commit/f81f106bec5e70bcbfe8fc4386f4883863769065), [`7fc63a4`](https://github.com/en-dash-consulting/n-dx/commit/7fc63a4d31e043a2deaaa949c50db0c4a70c0fee), [`0d68772`](https://github.com/en-dash-consulting/n-dx/commit/0d68772a917d5865fa20bbea0f56985ee593ed55), [`e8d8926`](https://github.com/en-dash-consulting/n-dx/commit/e8d89269bbd37fbce284159b052cf8011043bd75), [`433f693`](https://github.com/en-dash-consulting/n-dx/commit/433f6937f745b3d54f20909a9b802c3e41e374fb), [`49a9582`](https://github.com/en-dash-consulting/n-dx/commit/49a9582896965202ac695b31eb013e20b719e3e9), [`85945fa`](https://github.com/en-dash-consulting/n-dx/commit/85945fa14d4b2d0ff0a835cb8c48998a7d5e328d), [`4577e10`](https://github.com/en-dash-consulting/n-dx/commit/4577e1002d92d5003fa931fd0d0e490a6559d18e), [`b864445`](https://github.com/en-dash-consulting/n-dx/commit/b864445c5073f7c7003e3c756be0a73c2a11e803), [`3e253b3`](https://github.com/en-dash-consulting/n-dx/commit/3e253b3246f945f126ace2dbd68c7cb8f57aeb8b), [`71684a6`](https://github.com/en-dash-consulting/n-dx/commit/71684a6d817f0ebc0c40fdf448a6ab0943c53180), [`23d9ae0`](https://github.com/en-dash-consulting/n-dx/commit/23d9ae07510be0c62f8dab8410ad7896393f4f6b), [`f0c285a`](https://github.com/en-dash-consulting/n-dx/commit/f0c285a84daa26e100cf6e1886d29e40acac8101), [`9e3a08f`](https://github.com/en-dash-consulting/n-dx/commit/9e3a08fb2fd5ab7b792d6ac79a130307f2e59776), [`17ab435`](https://github.com/en-dash-consulting/n-dx/commit/17ab435c842b4832a8a1fea46fe8ba79c73a23c8), [`d007823`](https://github.com/en-dash-consulting/n-dx/commit/d0078230c7ada1b710f97e4cf8b7620ce5888a11), [`d2e7482`](https://github.com/en-dash-consulting/n-dx/commit/d2e7482e0cefc53306c93dd684644006d10241eb), [`c96ea94`](https://github.com/en-dash-consulting/n-dx/commit/c96ea941a3be038ba6ee7ac743b87b2474010a8c), [`43bd99c`](https://github.com/en-dash-consulting/n-dx/commit/43bd99cc7e69fcfb8e589fea9d083f95686c0fd9), [`913d868`](https://github.com/en-dash-consulting/n-dx/commit/913d86826ac5929e9dbcb40173f93fc42510b37b), [`4f85124`](https://github.com/en-dash-consulting/n-dx/commit/4f851249de2b55320a54b0f1b90952d5ba1f4c0c), [`777dc18`](https://github.com/en-dash-consulting/n-dx/commit/777dc18d271a2754a70f6a1e06b759651297101d), [`1b209fd`](https://github.com/en-dash-consulting/n-dx/commit/1b209fde13acc9eea834973fecff9e53f00d84bb), [`3fdea69`](https://github.com/en-dash-consulting/n-dx/commit/3fdea694b1df9413ee02c756e4f2c1c8764cee22), [`60656be`](https://github.com/en-dash-consulting/n-dx/commit/60656be55ccf6b148d4cf79579d15e13217c8aa3), [`ea349ab`](https://github.com/en-dash-consulting/n-dx/commit/ea349ab695d08d253c7d22b0039e768a45b14381), [`ac36982`](https://github.com/en-dash-consulting/n-dx/commit/ac36982d0dfcaa6c9ef1a4c92845464ac47e4fa8), [`2b40afe`](https://github.com/en-dash-consulting/n-dx/commit/2b40afeafb0aba0f944863f7ccca1e15f3dc31c3), [`d4079b9`](https://github.com/en-dash-consulting/n-dx/commit/d4079b9587443eea2045b763992205f5be6ab816), [`f3ac44f`](https://github.com/en-dash-consulting/n-dx/commit/f3ac44f519f4c8f490dfad94a99a0b03e8f72392), [`c77f9d1`](https://github.com/en-dash-consulting/n-dx/commit/c77f9d1def487e5f2b8749df3f43721ef95f525d), [`6785ee7`](https://github.com/en-dash-consulting/n-dx/commit/6785ee73553fd4f0d5df0ade2fc0e459adb458ca), [`62ec0da`](https://github.com/en-dash-consulting/n-dx/commit/62ec0dab7a8cb18fa8306412dbb4a7b07c49e890), [`4ef69b4`](https://github.com/en-dash-consulting/n-dx/commit/4ef69b473d9c11a3fcf2fe5a934cf02a0eeb6681), [`a736bfc`](https://github.com/en-dash-consulting/n-dx/commit/a736bfca2f5e8494b08a68c1a5828e62891073fb), [`0343201`](https://github.com/en-dash-consulting/n-dx/commit/034320158ff96a8718f9580d827e860b6825ba23), [`19d4637`](https://github.com/en-dash-consulting/n-dx/commit/19d4637176c678b2bd015268304a68c554b2b335), [`c32fbda`](https://github.com/en-dash-consulting/n-dx/commit/c32fbdaa97af98358f522adff484d6b73fd525e4), [`c32fbda`](https://github.com/en-dash-consulting/n-dx/commit/c32fbdaa97af98358f522adff484d6b73fd525e4), [`c32fbda`](https://github.com/en-dash-consulting/n-dx/commit/c32fbdaa97af98358f522adff484d6b73fd525e4), [`9bde7d5`](https://github.com/en-dash-consulting/n-dx/commit/9bde7d58dfe64816d4407fb8f809b7be23b59114), [`7ac5b95`](https://github.com/en-dash-consulting/n-dx/commit/7ac5b951c882ad66ba4aa3791c4fd928b3cea822), [`5fa7dfa`](https://github.com/en-dash-consulting/n-dx/commit/5fa7dfa8e911adba826d8b0c6e91db1562357815), [`85a2dc5`](https://github.com/en-dash-consulting/n-dx/commit/85a2dc5338206c650ebbfdd2535f4b66310178cf), [`937b581`](https://github.com/en-dash-consulting/n-dx/commit/937b58110d8bec12972b55837e35d7529e2e5bbd), [`4d6354c`](https://github.com/en-dash-consulting/n-dx/commit/4d6354ce9f6826db00d7f4c3ba0b75f0edab151c), [`fa4b56e`](https://github.com/en-dash-consulting/n-dx/commit/fa4b56e2c7eb7df0e8d12e3a735f690d68c7746e)]:
  - @n-dx/web@0.10.4
  - @n-dx/hench@0.10.4
  - @n-dx/rex@0.10.4
  - @n-dx/llm-client@0.10.4
  - @n-dx/graview@0.10.4
  - @n-dx/sourcevision@0.10.4

## 0.10.3

### Patch Changes

- [#942](https://github.com/en-dash-consulting/n-dx/pull/942) [`cfdc67c`](https://github.com/en-dash-consulting/n-dx/commit/cfdc67c6c577a9543d3aebee17ebb36b5d544fc9) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Auth and key messages put the vendor CLI login first, point at `ndx config credentials.<vendor>` for a key, never suggest a key as a command-line value, and say that storing a key does not switch modes. A refused interpreter `--helper` prints one line.
  
  Soft freeze: message text only. No key, flag, exit code or MCP tool changes.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`b2c50ec`](https://github.com/en-dash-consulting/n-dx/commit/b2c50ecd8a1bbb87d81abe2ae670d949c935c044) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Under `llm.<vendor>.auth api` with no usable key, the Claude and Codex auth preflight (`ndx auth`, `ndx config llm.vendor`) reports the missing key as `NDX_<VENDOR>_PREFLIGHT_NO_KEY` instead of throwing, so `ndx init`'s `--soft-preflight` proceeds. The `--version` checks (`llm.codex.cli_path`, `--test-connection`'s cli_path test) resolve no key under `auth api`, so they pass without one and run no key helper.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`487b1f3`](https://github.com/en-dash-consulting/n-dx/commit/487b1f3110e6d483aa954d321ad7e2620f4cc0f5) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Every `codex exec` n-dx spawns (agent runs, resumed runs, the cross-vendor reviewer and the auth check) now passes `-c shell_environment_policy.set.<NAME>=''` for `OPENAI_API_KEY`, `CODEX_API_KEY` and `CODEX_ACCESS_TOKEN`, so the commands the Codex agent runs see those names empty whatever `~/.codex/config.toml` sets. Codex still authenticates with the key.

- [#942](https://github.com/en-dash-consulting/n-dx/pull/942) [`0f8ef0e`](https://github.com/en-dash-consulting/n-dx/commit/0f8ef0e138c712a97b6f2f1053a6e958b936f764) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx config llm.<vendor>.api_key <value>` (and the legacy `claude.api_key`)
  now writes the per-user credential store instead of `.n-dx.local.json`, and
  prints no value. Where `llm.<vendor>.auth` is unset in that checkout (claude
  and codex) it also writes `llm.<vendor>.auth api` to `.n-dx.local.json` and
  says so, so the key keeps switching that checkout to API mode; an explicit
  `auth`, `cli` included, is never overwritten. When git tracks
  `.n-dx.local.json`, the key is still stored but `auth` is left unset, with a
  line naming the command to set it, because the switch would reach everyone who
  checks the repository out. These writes keep `.n-dx.local.json` owner-only.
  An older copy of the key in a config file is removed once the store write
  succeeds. With no value the key
  shows its source and fingerprint, never the value.
  
  `ndx config credentials` finds API keys already in `.n-dx.local.json`: on a
  terminal it offers to move them, `--import` moves them without a prompt, and
  otherwise it names the flag. A key leaves the file only after the store write
  succeeds, and the same `auth` rule applies per vendor. A vendor whose store
  entry is a helper is skipped, never overwritten: its key stays in the file and
  one line names the vendor and the file to remove it from.
  
  Soft freeze: this is a behaviour change to an existing `ndx config` key.
  `llm.<vendor>.api_key` no longer reads back the value, and a key no longer
  lands in `.n-dx.local.json`; existing keys in that file keep working until
  moved, and `--import` is a new `ndx config` flag. No MCP tool changes shape.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`3651330`](https://github.com/en-dash-consulting/n-dx/commit/36513308b8cdb85124c126e7a7fb54c1a96f66cf) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx config llm.<vendor>.auth <mode>` writes `.n-dx.local.json` and no longer removes an auth the repository commits in `.n-dx.json`; the local value overrides it.

- [#942](https://github.com/en-dash-consulting/n-dx/pull/942) [`37e08b1`](https://github.com/en-dash-consulting/n-dx/commit/37e08b1f8d6229ef16e67ebed920dee60ba0f79b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx config credentials` shows the per-user credential store (backend, source
  in effect, fingerprint; never a value), and `ndx config credentials.typesafe`
  stores the Jev key from a hidden prompt, `--stdin`, or argv (with a warning),
  and `--unset` removes it. Other `credentials.<name>` are refused; vendor keys
  come later.
  
  Soft freeze: `credentials` and `credentials.typesafe` are new `ndx config`
  keys, and `--stdin` and `--unset` are new `ndx config` flags. Every existing
  `ndx config` key, `llm.<vendor>.api_key` included, behaves as before, and no
  MCP tool changes shape.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`3c08ac4`](https://github.com/en-dash-consulting/n-dx/commit/3c08ac425a0aad946ccc2d164c843ac6b083016e) Thanks [@endash-shal](https://github.com/endash-shal)! - Accept Swift, Python, Java and C# language overrides in ndx config, matching the analysis registry and documented help.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`6c6a749`](https://github.com/en-dash-consulting/n-dx/commit/6c6a749d10fa30fd997e93ca75d9389e3efe70b4) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx config credentials --import` (and its terminal prompt) no longer silently replaces a stored vendor key: a key the store already holds is only removed from `.n-dx.local.json`, and a different stored key is replaced only after a terminal confirmation naming both fingerprints. A git-tracked `.n-dx.local.json` is treated as repository config, so its keys are never moved into the user's store.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx config` writes `.n-dx.local.json` through an owner-only (0600) temp file renamed into place, so the file never exists at the default umask, and checks git before writing an API key: a tracked target is refused, an unignored one is warned about.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx pair-programming` reads the repository's test command and a tracked vendor `cli_path` only from a trusted checkout: `readRexTestCommand` returns undefined with the same note `verify_criteria` prints while the repository is restricted, and `resolveVendorCliPath` honours `.n-dx.local.json` always but `.n-dx.json` only once trusted. Both are now async; `ndx trust` help describes the wider digest.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx start` prints, and `--open` hands the browser, a URL carrying a single-use sign-in nonce minted by the server it started or registered with, instead of the per-user token.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`d17fd64`](https://github.com/en-dash-consulting/n-dx/commit/d17fd648df984db479553e9d8e726db4fd27025e) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx start --open` no longer passes the sign-in URL to the browser opener, whose argv every local account can read with `ps` while the browser starts. It writes an owner-only redirect page (`open-dashboard.html`) in the ndx home and opens that file instead.

- [#942](https://github.com/en-dash-consulting/n-dx/pull/942) [`00aab92`](https://github.com/en-dash-consulting/n-dx/commit/00aab92e5851881e9a1cc41c9a9da64cc8561b7b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A stored credential can be a password-manager command instead of a value: `ndx config credentials.<name> --helper "op read op://vault/item/field"`. The command is split with shell-style quoting and no expansion; `|`, `;`, `&`, `>`, `<`, `$(` and backticks are refused. When the key is needed, n-dx runs it without a shell, with stdin closed and a 10 s timeout. Its one line of output is the value, kept for the process. A failing helper counts as no key and is run again after 60 s, so a long-running hub picks the key up once the password manager is unlocked; one warning per failure streak names the command and never its output. `ndx config credentials` names each helper without running it; `--check` runs them. hench's guard refuses `security find-generic-password` and every configured helper's command even when `guard.allowedCommands` lists them, and Claude CLI runs deny them as `Bash(<command>:*)` rules, plus the double- and single-quoted spellings when a path in the command holds a space. For an interpreter helper (`node get-key.mjs`) the denied prefix runs through the script, so agents may still run `node` itself; an interpreter with inline code or no script (`bash -c`, `node -e`) is refused at `--helper` time. An allowed interpreter such as `node -e` can still read the store or run a helper.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`a1f8c38`](https://github.com/en-dash-consulting/n-dx/commit/a1f8c38c9cb36811b1ddf1bc59bb1ad90b328d6a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Credential store review nits: the landing page re-enables Initialize after a failed Google key store; the Claude scrub warning is Claude-only and no longer names GitHub tokens; a refused Windows credential-CLI spawn prints one line; `ndx config credentials --import` without a terminal exits 1 when a different stored key blocks a vendor.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`4e5e18d`](https://github.com/en-dash-consulting/n-dx/commit/4e5e18d93dd694139980d4b3fc0b40c14bd4e014) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx config credentials` and `ndx status` name a credential store n-dx refused to read (readable by other users, invalid JSON, unknown version) and its fix, instead of reporting no key. Warnings the credential CLI prints on a successful write now reach the user, and storing a key into a store others could read warns to rotate the keys it held.

- [#930](https://github.com/en-dash-consulting/n-dx/pull/930) [`e3409db`](https://github.com/en-dash-consulting/n-dx/commit/e3409db780b9f628494b8d54dd2ec644f28f44dd) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The manifest validator refuses a `projectLinks[].path` or `sidecarTab.path` with a `.` or `..` segment, raw or `%2e`, so a link cannot leave `/x/<name>/` (rule `link-dot-segment`).

- [#930](https://github.com/en-dash-consulting/n-dx/pull/930) [`8067182`](https://github.com/en-dash-consulting/n-dx/commit/8067182451baa78357ef0c7e8edfc873d6029f1f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - An extension can declare one Sidecar drawer tab with `sidecarTab: { label, path }` in its manifest (needs a `sidecar`; `apiVersion` stays 1). With `?project=<id>`, `GET /api/hub/extensions` adds `tab: { label, url } | null` to each entry. Earlier releases list an extension that uses the field as invalid, so set `ndxVersion` to this release or later.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`d84dbea`](https://github.com/en-dash-consulting/n-dx/commit/d84dbea303b556aaf934404bf144e0d28fc062f1) Thanks [@endash-shal](https://github.com/endash-shal)! - Guard MCP and dashboard bulk PRD rewrites on feature branches, and use caller-supplied file evidence for migration placement and capability specs. Correct Live task selection and Start now navigation, stack dashboard notices, preserve top bar context, and update the v2 docs and Analysis guide.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`3cdf3ce`](https://github.com/en-dash-consulting/n-dx/commit/3cdf3ce38bb8d1426a0653ad747c5322fa117f3e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The Google auth preflight (`ndx config llm.vendor google`, `ndx auth`) finds a key held in the credential store, after `llm.google.api_key` and the exported variable, so a key stored with `ndx config credentials.google` no longer fails with `NDX_GOOGLE_PREFLIGHT_NO_KEY`.

- [#972](https://github.com/en-dash-consulting/n-dx/pull/972) [`777dfa8`](https://github.com/en-dash-consulting/n-dx/commit/777dfa8f8e478c9a8bef839573dba49d769686bf) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx graview` no longer downloads graview unasked. When no binary is found through `graview.bin`, `NDX_GRAVIEW_BIN`, PATH or a face checkout, `check`, `describe`, `mcp` and `serve` with no face to run stop and say how to install it, instead of running `npx -y graview@<pinned>`, which fetched a package at command time and hung offline. `graview.allowNpx: true` in your own, untracked local config or `NDX_GRAVIEW_NPX=1` (`true`, `yes`, `on`) turns the npx fallback back on; a committed config cannot opt every clone in, and `NDX_GRAVIEW_NPX=0` (`false`, `no`, `off`) refuses it, and `ndx graview info` names the source as `none` when nothing would run. `ndx config graview.<key>` now works: `graview.bin` and `graview.allowNpx` go to the machine-local config, which is what the install hint tells you to run.

- [#972](https://github.com/en-dash-consulting/n-dx/pull/972) [`b596937`](https://github.com/en-dash-consulting/n-dx/commit/b596937d0a3aec267c2cd896372f3b228c760a38) Thanks [@endash-shal](https://github.com/endash-shal)! - The product map is ready to try in any repository. Without `--port`, the face takes 5188 or the next free port, so several projects can each run `ndx graview serve` at once; a port `--port` names, or the hub assigns, is still insisted on. Every emit writes a `.gitignore` of `*` inside the graview dir, so a project initialized before the projection existed never commits it. New read-only `/ndx-graview` skill: `info`, `check`, a background `serve`, and a walk of the face's pages, reporting what is wrong.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Raise the default `hench.maxTurns` from 50 to 200. The cap now also bounds Claude CLI sessions, where 50 cut off ordinary tasks; the named templates keep their own values.

- [#907](https://github.com/en-dash-consulting/n-dx/pull/907) [`6bc4351`](https://github.com/en-dash-consulting/n-dx/commit/6bc43510c7b90d8dc082ee5a699c4431c6dd2a7d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - New `ndx work --plan-queue [--format=json]` suggests which ready tasks of a v2 PRD can run side by side, using fixed rules and no model call. It groups up to 3 light- or standard-tier tasks of one change into a lane, in dependency order, and prints the command that runs the lane. Every command targets the current checkout, so lane 1 runs here and each later lane must run in its own worktree (lane 1 too, while a run is live in this worktree): the summary and each such lane say so, and the JSON marks those lanes `ownWorktree: true`. Lanes offered together come from changes whose `touches` do not overlap, and a change with no `touches` runs alone. Tasks tagged `review-critical`, `migration` or `cross-package` are left out. The plan never offers more lanes than `guard.maxConcurrentProcesses` minus the runs active now, counted in every worktree of the repository. Every ready task is listed once, in a lane or left out, with a one-line reason. The command only prints: it starts no run, claims no task and writes no file.
  
  A new experimental toggle, `hench.readyNext` (off by default), replaces the Up next list on Live with Ready next, which shows each lane's command, the own-worktree note on every lane after the first, and the reasons for every task in or out. Each task title opens the task, as Up next items do.

- [#907](https://github.com/en-dash-consulting/n-dx/pull/907) [`97d5819`](https://github.com/en-dash-consulting/n-dx/commit/97d5819da0c7183ebef1019c82437077cf8ffb82) Thanks [@ryrykeith](https://github.com/ryrykeith)! - New `ndx work --task=<id> --require-unblocked` refuses to start the task, and exits non-zero, while any task it is blocked by is not completed. An explicit `--task` otherwise ignores blockers. `ndx work --plan-queue` lane commands now pass it on each blocked step, so a lane stops instead of running a task on top of a blocker whose run exited 0 without completing it. `ndx work --task=<id> --require-unblocked --resolve` reports the same refusal as `blocked`, naming each open blocker, and keeps the flag in its printed command.

- [#961](https://github.com/en-dash-consulting/n-dx/pull/961) [`d2b79c3`](https://github.com/en-dash-consulting/n-dx/commit/d2b79c3a83eaeb73f4b46486f0ced7f2f385b7ae) Thanks [@ryrykeith](https://github.com/ryrykeith)! - hench finds the PRD on a project moved to the `.ndx/` layout when its config still holds the legacy default `rexDir: ".rex"`: `ndx work --task`, `--resolve` and `--plan-queue` follow the layout's rex dir, while a deliberate value still wins. `ndx migrate-layout` rewrites a legacy-default `rexDir` and verifies it; the dashboard shows the layout's rex dir as the field's default.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`8067fff`](https://github.com/en-dash-consulting/n-dx/commit/8067fff817b20840ce35f863e1db3fe5bfdd9ab8) Thanks [@endash-shal](https://github.com/endash-shal)! - Identifying the hub's listener no longer needs `lsof` on Linux: it falls back to `ss -ltnp`, then to `/proc/net/tcp` and `/proc/<pid>/fd`. A listening socket whose owner cannot be seen is refused, and when no query tool is installed the error names the missing ones. `ndx start` now says why a hub it spawned was not identified instead of only reporting that it did not start.

- [#971](https://github.com/en-dash-consulting/n-dx/pull/971) [`c51f03f`](https://github.com/en-dash-consulting/n-dx/commit/c51f03fa4b6a39592fe57a5fc19b0b93dc2d02b0) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx start` names a server older than itself instead of printing a URL with no sign-in link. `/api/hub/health` reports the hub's build (`build: { version, sourceHash }`), and `ndx start` warns when a reused hub runs another build. A source-linked install also warns before spawning when `packages/web/dist` is older than its source (a `pnpm dev` watch build does not count as stale). A missing nonce route now reads "the server is older than this ndx" with a fix that works: `pnpm --filter "@n-dx/web..." build` comes first when the `dist/` on disk is stale, because a restart alone would spawn it again, and the restart names the server's own commands (`--here`, `--preview`, `ndx web`). `ndx start status` in a directory with no recorded registration says this user's hub is running and names the command that registers it, rather than "No background server recorded" and "Port 3117 is in use by another process".

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx start`, `ndx start status`, `ndx start stop`, `ndx refresh`'s live reload and the MCP shim now send the per-user token only to a listener identified as this user's own n-dx hub or dashboard (recorded pid, alive, owned by this user, sole listener on the port). A port held by anything else is reported and gets no credentialed request.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`50f7815`](https://github.com/en-dash-consulting/n-dx/commit/50f7815abf5d5fe8ca985fcb4efaea52253a8175) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx config credentials --import` imports nothing when the credential store was not read (refused for its mode, unreadable or invalid), and names the problem and its fix, instead of replacing a stored key or helper it could not see.

- [#961](https://github.com/en-dash-consulting/n-dx/pull/961) [`6a55e1a`](https://github.com/en-dash-consulting/n-dx/commit/6a55e1a43e84cf20ea863dcf62b7edda1e28e576) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx init` now leaves a clean tree so `ndx work` can start straight after it. In an existing git repository it commits the paths it owns under the project directory that it created or changed, plus any sourcevision output, with the n-dx trailers and without running the project's commit hooks; anything else that changed meanwhile is never committed, init paths the user had already changed are left as they were and listed in the summary, a re-init commits only what it rewrote (no empty commit), and `--no-commit` skips the commit. The hub card's Initialize runs the same path. Init now gitignores the dashboard's pid, port and spend files and the analysis caches, and drops any of them an earlier commit tracked (they stay on disk). The baseline commit after `git init` now includes `.gitattributes` and `.mcp.json` and skips paths the user's global excludes ignore instead of failing.

- [#961](https://github.com/en-dash-consulting/n-dx/pull/961) [`149a0d2`](https://github.com/en-dash-consulting/n-dx/commit/149a0d298975544c7020fc0aa957c4adec8072b1) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx init` and `ndx migrate-layout` gitignore the dashboard usage ledger and pid/port markers on the `.ndx/` layout.

- [#942](https://github.com/en-dash-consulting/n-dx/pull/942) [`2947bf6`](https://github.com/en-dash-consulting/n-dx/commit/2947bf691d9891c3bd7e2f2a2e7098f6fd2681f2) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Jev availability is visible: `ndx status` prints `jev: available (env|file|helper)` or `jev: unavailable`, rex `get_capabilities` and the sourcevision manifest's `lastAnalysis` carry `jev: {available, source}`, never the key. `llm.typesafe.required: true` warns once per process when a Jev-routed call falls back to a text model, and `ndx config credentials.typesafe --test` makes one request and reports ok, rejected or unreachable with the key's fingerprint.
  
  Soft freeze: `llm.typesafe.required` and `--test` are a new `ndx config` key and flag, and `ndx status` gains a `jev` line. rex `get_capabilities` gains an additive `jev` field and the sourcevision manifest's `lastAnalysis` an optional `jev` field, so MCP output grows but no field changes or disappears.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`d64421e`](https://github.com/en-dash-consulting/n-dx/commit/d64421ee2a37c0a5102d62e36c60f944b118b57a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A TypeSafe key held behind a helper command no longer reads as available before the helper has run. `ndx status` shows `jev: unverified (helper, not run; …)` and rex `get_capabilities` reports `jev: { available: null, source: "helper" }`, and neither runs the helper. `manifest.lastAnalysis.jev` records what the run's own helper call gave: `available: false` when it failed, `null` when the run never called it. Manifests written before this still validate.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`0dfc6c6`](https://github.com/en-dash-consulting/n-dx/commit/0dfc6c6aeb422037ed2923d371a887c7c7896d92) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx ci` and Claude discovery now tell a local-config classifier failure (hench not built, its timeout, unreadable output) apart from git being unable to answer, instead of pointing every failure at `git safe.directory`. The classifier's output buffer is raised from 1 MB to 64 MB.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`db72033`](https://github.com/en-dash-consulting/n-dx/commit/db72033f058aac14532464b04e01bc80c07fdc15) Thanks [@endash-shal](https://github.com/endash-shal)! - Refuse a credential write to a machine-local config path git tracks even when nothing is on disk there (a deleted tracked file, a sparse checkout) or only a committed dangling symlink is. The local-config classifier now counts an lstat-visible entry as present, and `isLocalConfigTracked` takes `evenIfAbsent` for writers.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`6fdc51a`](https://github.com/en-dash-consulting/n-dx/commit/6fdc51a11bd947fc3cca6db9df21a15d734f8ba9) Thanks [@endash-shal](https://github.com/endash-shal)! - Printed and opened dashboard URLs, MCP registration lines, `NDX_HUB_URL` and graview's hub endpoint now use `http://127.0.0.1:<port>` instead of `http://localhost:<port>`. The hub and project servers bind only `127.0.0.1`, and `localhost` may resolve to `[::1]` first, where another local account could listen on the same port and receive the sign-in nonce or the token. Re-register HTTP MCP clients with the `127.0.0.1` URL.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`8067fff`](https://github.com/en-dash-consulting/n-dx/commit/8067fff817b20840ce35f863e1db3fe5bfdd9ab8) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx mcp <server>` bridges to a hub that requires the per-user token again: the shim identifies the listener as this user's hub, then checks health with the token, instead of reading the hub's anonymous 401 as "no hub" and always serving in-process.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`7c42fd2`](https://github.com/en-dash-consulting/n-dx/commit/7c42fd261366c7e1f6f0605d1f45a43a54b9ea1a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx ci` no longer crashes with a stack trace when the architecture-policy scan
  selects a source file it cannot read. The step fails with `cannot read <file>:
  <error>`, and the report and `--format=json` output are still produced.
  
  `ndx ci`'s gateway-imports step now also reports a dynamic `import("<pkg>")` of a
  gated package outside its gateway, matching what the domain-isolation policy test
  already enforces. On Windows it no longer flags the gateway files and allowlisted
  files themselves. A source file or directory it cannot read now fails the step
  instead of being skipped.
  
  Changes a CLI result under the soft freeze: for a selected source file it cannot read, `ndx ci`'s architecture-policy step now reports `ok: false` with a `cannot read <file>: <error>` entry in `violations`, where it previously exited with an uncaught error and no report.
  
  Changes a CLI result under the soft freeze: a file that loads a gated package with `import()` outside its gateway now makes the gateway-imports step report `ok: false` with a violation, where it previously passed.
  
  Changes a CLI result under the soft freeze: for a source file or directory it cannot read, the gateway-imports step now reports `ok: false` with a `{ file, message }` entry in `violations`, whose message is `cannot read <path>: <error>` and which has no `line`, where it previously skipped the file and passed.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`c772b48`](https://github.com/en-dash-consulting/n-dx/commit/c772b48ded3518371cf488f2f2c2806ba4bd0c59) Thanks [@endash-shal](https://github.com/endash-shal)! - Strip additional credential variable names from child environments, including PAT, key, password, JWT, DSN, session, webhook and database URL names. Named directory and desktop session plumbing still passes. Tools that require a newly filtered variable must list it in a trusted `hench.guard.env.allow` policy. An exact user deny now takes precedence over plumbing exceptions.
  
  Keep valid user environment denies when a repository policy field is malformed. Refuse credential writes to tracked or unclassifiable local config, warn for other local writes, classify CI's local-config checks through the existing trust classifier, and explain skipped Claude settings when git cannot answer without printing the configured binary.

- [#972](https://github.com/en-dash-consulting/n-dx/pull/972) [`bf3f309`](https://github.com/en-dash-consulting/n-dx/commit/bf3f309c2a68d5c9c86fc9b3856a6f5e4e92af9c) Thanks [@endash-shal](https://github.com/endash-shal)! - Servers are no longer killed by the global `cli.timeoutMs`: `ndx start`, `web`, `dev`, `mcp`, the stdio MCP servers `.mcp.json` registers (`rex mcp`, `sv mcp`), `sv serve`, `graview serve` and `graview mcp` run until stopped unless `cli.timeouts.<command>` names a limit. `ndx graview serve` used to die at the global limit (five hours on this repo) because the timeout keyed only on `graview`. The subcommand is the first word that is not a flag or a flag's value, so `ndx rex -q mcp .` and `ndx rex --format json mcp .` count as the server too. The dashboard's copy of the rules (`GET /api/cli/timeouts`, the limit it puts on the analyze, plan and add it spawns, and a Sidecar `run_command`) follows core's order, lists `mcp` with the servers and applies the same server subcommands, so `ndx graview serve` or `ndx sv serve` run from the dashboard are not cut off either.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - Document `hench.maxCostUsdPerRun`, `hench.maxCostUsdPerDay` and `hench.guard.sessionTimeout` in `ndx config` help and `hench config`, and expose them in the dashboard's hench settings.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`d8bb52d`](https://github.com/en-dash-consulting/n-dx/commit/d8bb52d286fc1f2a49cc543a70da9602e7ab918e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx config --test-connection` tests the Claude key the API provider would send: under `llm.claude.auth api` that includes a key held in the credential store. Under `cli` (or `auto` with a store-only key) it says the key is not used and does not test it. The key is never printed.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`8ebf07e`](https://github.com/en-dash-consulting/n-dx/commit/8ebf07efede4c88694de2b3545cf507ed5fc2009) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx config credentials` on a git-tracked `.n-dx.local.json` now says the file's key is used instead of the credential store's until it is removed from that file.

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

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17) Thanks [@endash-shal](https://github.com/endash-shal)! - `web.auth: false` now turns the per-user dashboard token off only from `.n-dx.local.json`, `<ndx home>/config.json` or `--no-auth`. A `false` in the tracked `.n-dx.json` is ignored, with a warning naming the file.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`c1bbf8d`](https://github.com/en-dash-consulting/n-dx/commit/c1bbf8d956a55eea30bf56ac7474e6db2ddbb4b9) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx config web.auth false` now writes `.n-dx.local.json` (and moves a copy out of `.n-dx.json`), since `ndx start` ignores `web.auth: false` in the shared file. `ndx start` also ignores `web.auth: false` from a `.n-dx.local.json` the repository commits, with a warning naming the file; `--no-auth` and `<ndx home>/config.json` still turn it off.
- Updated dependencies [[`8ecedbe`](https://github.com/en-dash-consulting/n-dx/commit/8ecedbe58e29f3b776fd2abf78ad36a72fdc4d41), [`8d4d83b`](https://github.com/en-dash-consulting/n-dx/commit/8d4d83bb232632fe1dcd91184a3baff44816b922), [`4406726`](https://github.com/en-dash-consulting/n-dx/commit/44067261f2bbedd0aaf89485ea24c0376bf686ff), [`19e1378`](https://github.com/en-dash-consulting/n-dx/commit/19e13780a04237188df9135ec5b3213ca489d20a), [`482825c`](https://github.com/en-dash-consulting/n-dx/commit/482825ca61bf1a4354ae1867cc9fe2435d52e667), [`dc7c024`](https://github.com/en-dash-consulting/n-dx/commit/dc7c0248f9989e63e7eacafb621445e2f99aab30), [`cfdc67c`](https://github.com/en-dash-consulting/n-dx/commit/cfdc67c6c577a9543d3aebee17ebb36b5d544fc9), [`a38853c`](https://github.com/en-dash-consulting/n-dx/commit/a38853c57f654025ec200ca2be0d5fc4312544b5), [`5e1ac18`](https://github.com/en-dash-consulting/n-dx/commit/5e1ac18ea0275428526d68c242435b609389a665), [`ad6d15d`](https://github.com/en-dash-consulting/n-dx/commit/ad6d15d964cd561a8d5c97125bccd13da76c8282), [`7c74c0a`](https://github.com/en-dash-consulting/n-dx/commit/7c74c0a4ae2177c037764e88250d7da8314cceca), [`1d9d42e`](https://github.com/en-dash-consulting/n-dx/commit/1d9d42eb9e68c697b185755779f1514ce123957c), [`d273ed6`](https://github.com/en-dash-consulting/n-dx/commit/d273ed6b775380b42f73fe33461ec1bb7f1e6478), [`487b1f3`](https://github.com/en-dash-consulting/n-dx/commit/487b1f3110e6d483aa954d321ad7e2620f4cc0f5), [`9819d06`](https://github.com/en-dash-consulting/n-dx/commit/9819d060a940af8643aca5a75d56e8f33c282df8), [`6f1b90a`](https://github.com/en-dash-consulting/n-dx/commit/6f1b90afc44693d83c1ae0630c7ca589a0cf8a55), [`cc0e8b2`](https://github.com/en-dash-consulting/n-dx/commit/cc0e8b27bb8d9cb93b25d5624cb2b52f6eded390), [`c2174eb`](https://github.com/en-dash-consulting/n-dx/commit/c2174eb79742ec3745b94fdfc30a79604928339f), [`2028e89`](https://github.com/en-dash-consulting/n-dx/commit/2028e891305cee5c0c2f35e01a967dd9da87f329), [`664654e`](https://github.com/en-dash-consulting/n-dx/commit/664654e083a48a3906446179f104596d072c8e24), [`3f86d19`](https://github.com/en-dash-consulting/n-dx/commit/3f86d19bd60d18d32606765af080391445f77d70), [`60ffd68`](https://github.com/en-dash-consulting/n-dx/commit/60ffd68e8b82b2fb7eb2a661cd78cd8b32f7be8e), [`3584ca9`](https://github.com/en-dash-consulting/n-dx/commit/3584ca98cf9c49e8350e39c1867c0c70ee4f8c67), [`d4a909a`](https://github.com/en-dash-consulting/n-dx/commit/d4a909a69e44682235f417b87777eadfbc7826b2), [`6048b9c`](https://github.com/en-dash-consulting/n-dx/commit/6048b9c4f5d53cd883ba0025dcbc4f984b9e8ae7), [`6315a41`](https://github.com/en-dash-consulting/n-dx/commit/6315a419d41166ae1a4caac39f519ed665de814d), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`00aab92`](https://github.com/en-dash-consulting/n-dx/commit/00aab92e5851881e9a1cc41c9a9da64cc8561b7b), [`a1f8c38`](https://github.com/en-dash-consulting/n-dx/commit/a1f8c38c9cb36811b1ddf1bc59bb1ad90b328d6a), [`0e1a76c`](https://github.com/en-dash-consulting/n-dx/commit/0e1a76cec65ce9dc65ec3631ff8a2e5357ac6e30), [`18f73d1`](https://github.com/en-dash-consulting/n-dx/commit/18f73d1adc74e9270393af01bd8bc08a00d58f31), [`aa24773`](https://github.com/en-dash-consulting/n-dx/commit/aa24773abcc085275cf75aee2969695500b437cf), [`c5c0b9c`](https://github.com/en-dash-consulting/n-dx/commit/c5c0b9cff96aa682dda19250eb1f9a65385ea1e0), [`4e5e18d`](https://github.com/en-dash-consulting/n-dx/commit/4e5e18d93dd694139980d4b3fc0b40c14bd4e014), [`61a54a3`](https://github.com/en-dash-consulting/n-dx/commit/61a54a3fd1958375e2d2749001aea0f1329be578), [`d9cd523`](https://github.com/en-dash-consulting/n-dx/commit/d9cd523d706f3955cbe3afffe10abc068a84eec9), [`b867958`](https://github.com/en-dash-consulting/n-dx/commit/b867958eaa61590ca55c8a58bd385841e5aba012), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`56a78de`](https://github.com/en-dash-consulting/n-dx/commit/56a78de119d40fa2086328b0d9f05009799dd450), [`dd33072`](https://github.com/en-dash-consulting/n-dx/commit/dd330723761b893924236b57770cf9ef27f078a9), [`8067182`](https://github.com/en-dash-consulting/n-dx/commit/8067182451baa78357ef0c7e8edfc873d6029f1f), [`24484aa`](https://github.com/en-dash-consulting/n-dx/commit/24484aa4151dfacc6a0a2ecc64dac02d94262512), [`d84dbea`](https://github.com/en-dash-consulting/n-dx/commit/d84dbea303b556aaf934404bf144e0d28fc062f1), [`a9c55b0`](https://github.com/en-dash-consulting/n-dx/commit/a9c55b066b061b08fe862bdf987d44e2bc421246), [`c01c1cf`](https://github.com/en-dash-consulting/n-dx/commit/c01c1cfdd02e8140e19816cdc7532a14536b691d), [`9a4849c`](https://github.com/en-dash-consulting/n-dx/commit/9a4849cf42095997f4c35ac3df1c7d5af05c2b4d), [`d1fcc37`](https://github.com/en-dash-consulting/n-dx/commit/d1fcc379503db427770fc33590a2040748d64f78), [`3269970`](https://github.com/en-dash-consulting/n-dx/commit/3269970b069b13914e4787c06225f72bd0bb0d3c), [`56b1f56`](https://github.com/en-dash-consulting/n-dx/commit/56b1f566fb172b753cdb9533a5f9d97b58a93af7), [`b3c5865`](https://github.com/en-dash-consulting/n-dx/commit/b3c5865f723aa1987ee06af7c14cbccb97598f6f), [`1e15277`](https://github.com/en-dash-consulting/n-dx/commit/1e1527735f30c89049e26dffcc3eefc30e713019), [`777dfa8`](https://github.com/en-dash-consulting/n-dx/commit/777dfa8f8e478c9a8bef839573dba49d769686bf), [`b596937`](https://github.com/en-dash-consulting/n-dx/commit/b596937d0a3aec267c2cd896372f3b228c760a38), [`663017e`](https://github.com/en-dash-consulting/n-dx/commit/663017eaa1836f7fe5a61b18d24993e43f632240), [`ebdf148`](https://github.com/en-dash-consulting/n-dx/commit/ebdf148946e26e1f73ecfeb61e3a3bd85182a36d), [`663f720`](https://github.com/en-dash-consulting/n-dx/commit/663f720592394e96ce01d1271f18377e07004fba), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`3192fad`](https://github.com/en-dash-consulting/n-dx/commit/3192fad33eaf8d44285eaa3234f10f826a1fbfc9), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`6bc4351`](https://github.com/en-dash-consulting/n-dx/commit/6bc43510c7b90d8dc082ee5a699c4431c6dd2a7d), [`39b24ad`](https://github.com/en-dash-consulting/n-dx/commit/39b24ad6f363c7b0384e5072501b7e3ee6ede6eb), [`72dccbd`](https://github.com/en-dash-consulting/n-dx/commit/72dccbdd72ac68287087aa6b639b87c03b7ba027), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`d7654a1`](https://github.com/en-dash-consulting/n-dx/commit/d7654a1ce10076b5a9043f50e86e1874be0b3366), [`97d5819`](https://github.com/en-dash-consulting/n-dx/commit/97d5819da0c7183ebef1019c82437077cf8ffb82), [`d2b79c3`](https://github.com/en-dash-consulting/n-dx/commit/d2b79c3a83eaeb73f4b46486f0ced7f2f385b7ae), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`8bff582`](https://github.com/en-dash-consulting/n-dx/commit/8bff582e801e99c91823a6077927309125e8d19b), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`ff58ff2`](https://github.com/en-dash-consulting/n-dx/commit/ff58ff2fcf464a1cab7e40c499a534d3c9e454ae), [`e934190`](https://github.com/en-dash-consulting/n-dx/commit/e934190a5fe921630418cf5c20454f84835665d3), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`158f1dd`](https://github.com/en-dash-consulting/n-dx/commit/158f1dd23a0952ecbf322a8601e80cbf76c5b29a), [`0da19fe`](https://github.com/en-dash-consulting/n-dx/commit/0da19fecbed7e3437e185e38f51ff3f12b77e805), [`e73ff8a`](https://github.com/en-dash-consulting/n-dx/commit/e73ff8a585a879955edd40c5c42fddfcb8f5918c), [`ca44099`](https://github.com/en-dash-consulting/n-dx/commit/ca440998dd9fcd64665e34ba44e3a3cbca375be9), [`601a8c3`](https://github.com/en-dash-consulting/n-dx/commit/601a8c34a8b68bcbdacb24fec670bf9cfb122131), [`ef8700f`](https://github.com/en-dash-consulting/n-dx/commit/ef8700fd7d4cfebcfd29d874d8862af5d0c35989), [`2aab084`](https://github.com/en-dash-consulting/n-dx/commit/2aab0847b780317392d6ea47035af87914f6c882), [`d4aa86f`](https://github.com/en-dash-consulting/n-dx/commit/d4aa86f338fd67ca240a74f55b5aca7a4364dc64), [`c51f03f`](https://github.com/en-dash-consulting/n-dx/commit/c51f03fa4b6a39592fe57a5fc19b0b93dc2d02b0), [`55a18e2`](https://github.com/en-dash-consulting/n-dx/commit/55a18e2b1656c6740d9b95545fb8c7fcce2c34c0), [`ad316ce`](https://github.com/en-dash-consulting/n-dx/commit/ad316ce86affc10a946d873c3a3463ac952d1f50), [`7b964d4`](https://github.com/en-dash-consulting/n-dx/commit/7b964d4c4aaeea78589bfe4ce63d0e1989bc7f27), [`6a55e1a`](https://github.com/en-dash-consulting/n-dx/commit/6a55e1a43e84cf20ea863dcf62b7edda1e28e576), [`bde174f`](https://github.com/en-dash-consulting/n-dx/commit/bde174f31e44a73474f102bba7b633d399c892eb), [`2947bf6`](https://github.com/en-dash-consulting/n-dx/commit/2947bf691d9891c3bd7e2f2a2e7098f6fd2681f2), [`d64421e`](https://github.com/en-dash-consulting/n-dx/commit/d64421ee2a37c0a5102d62e36c60f944b118b57a), [`aa502f6`](https://github.com/en-dash-consulting/n-dx/commit/aa502f6a067ba2cb77c8922f875ba01b235e526c), [`c516b7d`](https://github.com/en-dash-consulting/n-dx/commit/c516b7ddc95c8e66bd657772bfe3bd65c4d08022), [`f5c8c0a`](https://github.com/en-dash-consulting/n-dx/commit/f5c8c0ae7e84740dde94851f4f73e77905a66c2a), [`1874369`](https://github.com/en-dash-consulting/n-dx/commit/18743694c32650c13593ab0671778ebae70240f9), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`a3c5b79`](https://github.com/en-dash-consulting/n-dx/commit/a3c5b794609a0801e17abc192c1531399a1bc3dd), [`db72033`](https://github.com/en-dash-consulting/n-dx/commit/db72033f058aac14532464b04e01bc80c07fdc15), [`6fdc51a`](https://github.com/en-dash-consulting/n-dx/commit/6fdc51a11bd947fc3cca6db9df21a15d734f8ba9), [`c3f2890`](https://github.com/en-dash-consulting/n-dx/commit/c3f2890665a93ca1f839ff2be367be76e5be2f86), [`98d7af6`](https://github.com/en-dash-consulting/n-dx/commit/98d7af68cb7e0b93e341cf8068df11c06b1fd281), [`7164c2e`](https://github.com/en-dash-consulting/n-dx/commit/7164c2edb6bcd78314e510c81de676a6c9980fbd), [`ef609cd`](https://github.com/en-dash-consulting/n-dx/commit/ef609cd0da43997004aaacde525d01adea1a8307), [`23c56ac`](https://github.com/en-dash-consulting/n-dx/commit/23c56ac0dcb60322bd065a3cda0c654fd1672439), [`dde29c1`](https://github.com/en-dash-consulting/n-dx/commit/dde29c1a66fe3bce7df4c005aed56337c46e0df0), [`38283ac`](https://github.com/en-dash-consulting/n-dx/commit/38283ac4b6acc20e7609d4211c90d4fdbb4bcf99), [`d20b14e`](https://github.com/en-dash-consulting/n-dx/commit/d20b14edf1237173842c7178da786d526ae24af3), [`453a780`](https://github.com/en-dash-consulting/n-dx/commit/453a78098d42133e23402664560f6944931d5135), [`5315b4e`](https://github.com/en-dash-consulting/n-dx/commit/5315b4e11e668d7333e894cd8bbfb586129b0b94), [`307ee83`](https://github.com/en-dash-consulting/n-dx/commit/307ee835e5fb504360140fc9b61ac83b513bad38), [`232ae93`](https://github.com/en-dash-consulting/n-dx/commit/232ae937ff030d36f653ba5ad7cbb0c5df925b1e), [`597c8da`](https://github.com/en-dash-consulting/n-dx/commit/597c8dad786883a46d60017d018a832c4f9cccee), [`6964973`](https://github.com/en-dash-consulting/n-dx/commit/69649738a729197cc775b7ac4b3a6b67f0f742f6), [`934527f`](https://github.com/en-dash-consulting/n-dx/commit/934527f210f57710738080c3ed3f6b337c8f901e), [`934527f`](https://github.com/en-dash-consulting/n-dx/commit/934527f210f57710738080c3ed3f6b337c8f901e), [`3340ad5`](https://github.com/en-dash-consulting/n-dx/commit/3340ad5ebe88a87b346a0c177d293ff642f8ccaa), [`6ad002a`](https://github.com/en-dash-consulting/n-dx/commit/6ad002afc68dd0582a229a22f3c36f9247bafdc6), [`641a93b`](https://github.com/en-dash-consulting/n-dx/commit/641a93b48a8dc1a54e16da7c7eee4ab02cf08ff0), [`17cef29`](https://github.com/en-dash-consulting/n-dx/commit/17cef29c97c2b3018af0e5af931d8ba1ce459a05), [`0b3e173`](https://github.com/en-dash-consulting/n-dx/commit/0b3e17370430671fcf014f379534e3046eff49c9), [`52d8828`](https://github.com/en-dash-consulting/n-dx/commit/52d8828fb29763f8796e006685332bc88bd8ae8a), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`3f117d9`](https://github.com/en-dash-consulting/n-dx/commit/3f117d98366e4ece1bcf0ecc2d24008050b9c347), [`c5eeb43`](https://github.com/en-dash-consulting/n-dx/commit/c5eeb4363905ccd2c76e887345d4368b0d2bb72d), [`b662b3a`](https://github.com/en-dash-consulting/n-dx/commit/b662b3a19989f9d16d7d3827fb452da57ef04dd5), [`b69d079`](https://github.com/en-dash-consulting/n-dx/commit/b69d079f2af71df65b3e00a5ff18a6db0dec7b6c), [`a18de95`](https://github.com/en-dash-consulting/n-dx/commit/a18de952f314153ab4a04eb353ab4b60eb702f66), [`43ae12a`](https://github.com/en-dash-consulting/n-dx/commit/43ae12ac004803765dd6a4871f81d80805367a52), [`7b964d4`](https://github.com/en-dash-consulting/n-dx/commit/7b964d4c4aaeea78589bfe4ce63d0e1989bc7f27), [`79ad886`](https://github.com/en-dash-consulting/n-dx/commit/79ad88697a378d559e39fa4768ebcb14bf9553d8), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`406be68`](https://github.com/en-dash-consulting/n-dx/commit/406be68f562d7bbbd85eb7a5e910acf2fdef1885), [`f6c12eb`](https://github.com/en-dash-consulting/n-dx/commit/f6c12ebcb425c16368e54f763dfab6cc024b0ef7), [`91d5b85`](https://github.com/en-dash-consulting/n-dx/commit/91d5b857fd888e1fbf76a6f995aba0662be65493), [`c772b48`](https://github.com/en-dash-consulting/n-dx/commit/c772b48ded3518371cf488f2f2c2806ba4bd0c59), [`bf3f309`](https://github.com/en-dash-consulting/n-dx/commit/bf3f309c2a68d5c9c86fc9b3856a6f5e4e92af9c), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`286973d`](https://github.com/en-dash-consulting/n-dx/commit/286973dd0c146bf7553b6807d2eb911f2e55f3f2), [`59f8bb5`](https://github.com/en-dash-consulting/n-dx/commit/59f8bb54a2b22d65f854d3fe517969497e74aa50), [`6007d12`](https://github.com/en-dash-consulting/n-dx/commit/6007d12641198276fab76d3f5abcccf86ad47896), [`a386fd5`](https://github.com/en-dash-consulting/n-dx/commit/a386fd552cfe0861c40b5f730c29c2468efaf8df), [`9bf175e`](https://github.com/en-dash-consulting/n-dx/commit/9bf175e02e152c44d1366fbe955cf793b9a73372), [`f39df51`](https://github.com/en-dash-consulting/n-dx/commit/f39df5196292ee1846d381517f2152cf0a307047), [`6b85fc5`](https://github.com/en-dash-consulting/n-dx/commit/6b85fc5b41832cd420a2c99a3efed3f7ab98baa5), [`9e99597`](https://github.com/en-dash-consulting/n-dx/commit/9e995974527693f7552e5bd87fc9ce6375aa7c37), [`daf18c9`](https://github.com/en-dash-consulting/n-dx/commit/daf18c9a70db2e72281c09c0af58bc5f0fca264a), [`74448a5`](https://github.com/en-dash-consulting/n-dx/commit/74448a57fe95f07ee33336d38ec649d3d67d5373), [`ef48918`](https://github.com/en-dash-consulting/n-dx/commit/ef48918d29b8f9d2638fe923c49c0b37e8d930c0), [`4cd7d38`](https://github.com/en-dash-consulting/n-dx/commit/4cd7d380375fd396c42e6309022d83f8d9988469), [`3584ca9`](https://github.com/en-dash-consulting/n-dx/commit/3584ca98cf9c49e8350e39c1867c0c70ee4f8c67), [`47dc74c`](https://github.com/en-dash-consulting/n-dx/commit/47dc74cfca23e0288dbe17b8509a803f657105ad), [`6ade936`](https://github.com/en-dash-consulting/n-dx/commit/6ade93699652bcd8b969df739b5cfd290a60dc0e), [`268356d`](https://github.com/en-dash-consulting/n-dx/commit/268356d3aaf9a415568144c31303879c7ffe77f1), [`e051bb9`](https://github.com/en-dash-consulting/n-dx/commit/e051bb9ab168aaffa03ddf0a5d089a4512e5935f), [`a6ef368`](https://github.com/en-dash-consulting/n-dx/commit/a6ef3687b5d9c644c5d102e27da1e1440edde6bc), [`91b289e`](https://github.com/en-dash-consulting/n-dx/commit/91b289e9968c8318ff062e3f8d330f35b96fbcd5), [`e99002b`](https://github.com/en-dash-consulting/n-dx/commit/e99002b6ff0144a18685719b45c5bf487d5af2b7), [`56f79cc`](https://github.com/en-dash-consulting/n-dx/commit/56f79cc1115e0abf38446cb4729e5f16c962f143), [`e8abbbd`](https://github.com/en-dash-consulting/n-dx/commit/e8abbbd2175c9bdceb9ca71a5021724a5c6b4093), [`b01d2d5`](https://github.com/en-dash-consulting/n-dx/commit/b01d2d5f3751ec0f44f75957bebb167338b5d295), [`b84f6d0`](https://github.com/en-dash-consulting/n-dx/commit/b84f6d01a3886003f1f8a0ec3ddc0eb2dce90ec9), [`65df2de`](https://github.com/en-dash-consulting/n-dx/commit/65df2de305f0e69d152a94a5c60b5f63868089b0), [`3884dc8`](https://github.com/en-dash-consulting/n-dx/commit/3884dc83b7d2b5ee1e54dd832e89cea26f106d72), [`6ac6a9f`](https://github.com/en-dash-consulting/n-dx/commit/6ac6a9fd71b1b841145b7a31d4c14dd7cdb8138b), [`68f1dd7`](https://github.com/en-dash-consulting/n-dx/commit/68f1dd72c2b6122df674c1a193e078180e392c54), [`347acef`](https://github.com/en-dash-consulting/n-dx/commit/347acefab94802fde4c0bad99938f3a68a2cb925), [`a3342f7`](https://github.com/en-dash-consulting/n-dx/commit/a3342f7a780e84a35676ded62bbc2835ceebe72b), [`408cbbc`](https://github.com/en-dash-consulting/n-dx/commit/408cbbc3c4092572b76b23f7a24749aaad4ea9aa), [`9562a2d`](https://github.com/en-dash-consulting/n-dx/commit/9562a2dbb62d9c9ee460bd5f99b7d293f1e33e6a), [`f266b20`](https://github.com/en-dash-consulting/n-dx/commit/f266b20becac5196100c9442625d1875c56b2578), [`fe857f1`](https://github.com/en-dash-consulting/n-dx/commit/fe857f1c07d21df8676b894960256e59aef881a5), [`456dc8b`](https://github.com/en-dash-consulting/n-dx/commit/456dc8b042b9d7ab9f075e7600d55dfc1542d3a8), [`da55609`](https://github.com/en-dash-consulting/n-dx/commit/da556098000dd99f2f0b6f81343535ca4a852096), [`c38e6d2`](https://github.com/en-dash-consulting/n-dx/commit/c38e6d2861e39b2c34be0e9ae2d9c6df4c720a2b), [`b29c7b1`](https://github.com/en-dash-consulting/n-dx/commit/b29c7b111fa12a8ef8caad43a3805e7f0a0b30bb), [`ac988d0`](https://github.com/en-dash-consulting/n-dx/commit/ac988d0b53bfd30de7a55728720ef0248213a0df), [`9f83044`](https://github.com/en-dash-consulting/n-dx/commit/9f83044fc2f1b13d743642585e0f9f405f9fd615), [`953ec71`](https://github.com/en-dash-consulting/n-dx/commit/953ec71697c023f82e8625120094788ac1d9c1d0), [`1520680`](https://github.com/en-dash-consulting/n-dx/commit/1520680897aac2c1f1e3638393868fe50b3b7ec0), [`b93a4db`](https://github.com/en-dash-consulting/n-dx/commit/b93a4dbc02616f55a7e0f0d0920a251d7505696d), [`da2f23f`](https://github.com/en-dash-consulting/n-dx/commit/da2f23f525635655315503408c1aa53c498edef8), [`a545c96`](https://github.com/en-dash-consulting/n-dx/commit/a545c96e51ff6dd0200744f45c9ba787f8582d6f), [`f1b41dc`](https://github.com/en-dash-consulting/n-dx/commit/f1b41dc389d50716424882a1c4a034375806ed87), [`f0bb098`](https://github.com/en-dash-consulting/n-dx/commit/f0bb0987751ca63b8b8d77ff839da1e448a2a7a0), [`1811a0d`](https://github.com/en-dash-consulting/n-dx/commit/1811a0d8417abc61db457f98235bbbce2d66a3f5), [`e3ffcc3`](https://github.com/en-dash-consulting/n-dx/commit/e3ffcc391fca579363d329b5dfaac2b5cb91f0a0), [`a3f71a2`](https://github.com/en-dash-consulting/n-dx/commit/a3f71a23b25cce01f42c3731eea2c209d61fbd0d), [`3ef2ef4`](https://github.com/en-dash-consulting/n-dx/commit/3ef2ef4b41a95aa4e92df368a2ecd9cc040f2eaa), [`5fbe852`](https://github.com/en-dash-consulting/n-dx/commit/5fbe85262403018d315c77d85e8520dd91bc2264), [`679f72c`](https://github.com/en-dash-consulting/n-dx/commit/679f72cb3c6a8ef69ad90a7eb94ea775e23ce85d), [`9a5b110`](https://github.com/en-dash-consulting/n-dx/commit/9a5b110b45e759c92a9ddb38ceef8f2c1120484f), [`23e58ef`](https://github.com/en-dash-consulting/n-dx/commit/23e58ef5da7b75c18689f72708375609a804f710), [`6591aeb`](https://github.com/en-dash-consulting/n-dx/commit/6591aeb8e0f97f849afad07176e113ea8b415ade), [`3ed8c4d`](https://github.com/en-dash-consulting/n-dx/commit/3ed8c4d08b3a76724ccc8a5aabfddd35fd68715e), [`4802078`](https://github.com/en-dash-consulting/n-dx/commit/4802078bbfd1c2378d49727bfe7c29e5c2bb9cd9), [`e6fed0a`](https://github.com/en-dash-consulting/n-dx/commit/e6fed0aa99ca27cbc779463387b5383f1d259f2a), [`b640e8c`](https://github.com/en-dash-consulting/n-dx/commit/b640e8c1a54a04101455b9fedec4dd9665294c25), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`7026107`](https://github.com/en-dash-consulting/n-dx/commit/702610753ae21620fc294a6f5e042759825a8b4e), [`47d69d7`](https://github.com/en-dash-consulting/n-dx/commit/47d69d7d426917a650f32034a7f97ae85253f2c1), [`a08c885`](https://github.com/en-dash-consulting/n-dx/commit/a08c8851cc868a7a239ff55072961e827598b71c), [`7f4b19c`](https://github.com/en-dash-consulting/n-dx/commit/7f4b19c169b09298e5105e8daba15b44512177cc), [`83e32ac`](https://github.com/en-dash-consulting/n-dx/commit/83e32ace9dd3a612243015dfc1085b5b20ec0368), [`674186a`](https://github.com/en-dash-consulting/n-dx/commit/674186a290c5d6ff3068a6ba59e06ef18dac769e), [`e4f700c`](https://github.com/en-dash-consulting/n-dx/commit/e4f700cbf516f7c44724f8d0fda59e026bfac7b6), [`a41a7a2`](https://github.com/en-dash-consulting/n-dx/commit/a41a7a21a5f2d39b08e5b163bd47d2bfb859284b), [`c9d31de`](https://github.com/en-dash-consulting/n-dx/commit/c9d31de348ac067418328632f1b12da450e7ff45), [`401166b`](https://github.com/en-dash-consulting/n-dx/commit/401166bce49465f4de5e7a9f9049a4f553b68b5f), [`da7f88a`](https://github.com/en-dash-consulting/n-dx/commit/da7f88aadc29f92a69553a6d15b7e81a44230d4a), [`d297890`](https://github.com/en-dash-consulting/n-dx/commit/d29789088706744bf03f5439b60e57df71e40ce0), [`fc0e78c`](https://github.com/en-dash-consulting/n-dx/commit/fc0e78cdb4fb656a4c4aa493b38a224447ebb807), [`1acc3d3`](https://github.com/en-dash-consulting/n-dx/commit/1acc3d3df1d28d561ac599ce40ae5436e07d705c), [`00b5b49`](https://github.com/en-dash-consulting/n-dx/commit/00b5b49abae50859f6370e75c985ad937da94dc0), [`f8c74bd`](https://github.com/en-dash-consulting/n-dx/commit/f8c74bd22fe4a0ffcd6e662ae9c969f289576267), [`aea1719`](https://github.com/en-dash-consulting/n-dx/commit/aea171997663b03f968fcb3c80444f4ac4ad47f2), [`36e7735`](https://github.com/en-dash-consulting/n-dx/commit/36e773577a78e2135e46a439cf171b2c973b01cf), [`b6875b5`](https://github.com/en-dash-consulting/n-dx/commit/b6875b56f22ca88f72402b60309d4ae052c068ce), [`a98d239`](https://github.com/en-dash-consulting/n-dx/commit/a98d239bb4e1d6f6a8e8b75c1dc922f2e22b37db), [`e614cfb`](https://github.com/en-dash-consulting/n-dx/commit/e614cfbcf6e5e1ce9ed1093dddea87da07b6e2d2), [`2e5bb10`](https://github.com/en-dash-consulting/n-dx/commit/2e5bb10d7c4e4acf0b9cd25aa23d419148447abe), [`f82130e`](https://github.com/en-dash-consulting/n-dx/commit/f82130e1d1552764f20c8db102dc758f0ad11a4c), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`e32b5b1`](https://github.com/en-dash-consulting/n-dx/commit/e32b5b1c264d97a0704a58291d60ab16d93d178e), [`e54d54c`](https://github.com/en-dash-consulting/n-dx/commit/e54d54cf8fe5eb37a43e21b18e78a91364ff3e60), [`b37827c`](https://github.com/en-dash-consulting/n-dx/commit/b37827c501cc3489d46e1bb2584b138f4d2c1131), [`7a6db4f`](https://github.com/en-dash-consulting/n-dx/commit/7a6db4fcdcb642aa20d8c45331d603dd88f00bf0), [`5e5adad`](https://github.com/en-dash-consulting/n-dx/commit/5e5adadad35efd9703aa01706182bb71a6ae1911), [`5318d0a`](https://github.com/en-dash-consulting/n-dx/commit/5318d0a6c865d8b4dd03b8e86be40ae9531df491), [`10d7de8`](https://github.com/en-dash-consulting/n-dx/commit/10d7de85894165d300b68a1ca76521c861715cd3), [`a80b5e0`](https://github.com/en-dash-consulting/n-dx/commit/a80b5e0780fa7b7609192e8685fc4e80ed422760), [`f1391bb`](https://github.com/en-dash-consulting/n-dx/commit/f1391bbd8aa881a649b6e71a078a2dc8499b7f70)]:
  - @n-dx/rex@0.10.3
  - @n-dx/web@0.10.3
  - @n-dx/hench@0.10.3
  - @n-dx/llm-client@0.10.3
  - @n-dx/graview@0.10.3
  - @n-dx/sourcevision@0.10.3

## 0.10.2

### Patch Changes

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

- [#891](https://github.com/en-dash-consulting/n-dx/pull/891) [`b3a95bb`](https://github.com/en-dash-consulting/n-dx/commit/b3a95bb3c1cd3f6861b5f9359055ec5268ee75cc) Thanks [@endash-shal](https://github.com/endash-shal)! - Retry a transient Windows EPERM, EACCES or EBUSY when reading `extensions.json` while another `ndx` process replaces it, as the rename already does, so concurrent approvals and discovery no longer fail.

- [#931](https://github.com/en-dash-consulting/n-dx/pull/931) [`e147a8f`](https://github.com/en-dash-consulting/n-dx/commit/e147a8fd658bb12dd687592b9d983a88697ebdfc) Thanks [@endash-shal](https://github.com/endash-shal)! - API and local agents edit files without rewriting them whole. hench's tool set for the API, local and Gemini loops gains `edit_file` (replace an exact `old_string` with `new_string`; it must match once unless `replace_all` is set, the error names the count, and CRLF files keep their line endings), and the system prompt tells those agents to use it for existing files. `write_file` now refuses to replace an existing file larger than `hench.guard.writeShrinkMinBytes` (default 1024) with content under `hench.guard.writeShrinkRatio` of its size (default 0.5, 0 disables) unless the call passes `rewrite: true`, and points the model at `edit_file`. Livelock, plan-only and completion checks, run summaries and run events count `edit_file` as a file change. Both keys are documented in `ndx config --help`, offered by `hench config` and the dashboard, and checked by the repository trust review.

- [#931](https://github.com/en-dash-consulting/n-dx/pull/931) [`c5a6067`](https://github.com/en-dash-consulting/n-dx/commit/c5a6067cfe5db0239e428ecb218a0dc8f92c3a98) Thanks [@endash-shal](https://github.com/endash-shal)! - Local-model runs survive a dropped LM Studio connection. A refused or dropped connection to the local server (`fetch failed`, `ECONNREFUSED`, `ECONNRESET`, `UND_ERR_SOCKET`, …) is retried with capped exponential backoff on the provider's blocking and streaming paths and in hench's local tool loop, configured by the new `llm.local.maxRetries` (default 6), `llm.local.retryBaseDelayMs` (default 2000) and `llm.local.retryMaxDelayMs` (default 60000) — about two minutes, long enough for a model reload. When those run out the error is a retryable `ClaudeClientError` with the new reason `"network"`, naming the server, the attempts made and the settings to raise, and hench's local loop retries the turn again on `hench.retry.*` before failing the task. A request that hits `llm.local.timeoutMs` still fails without a retry. The settings are listed and validated by `ndx config`.

- [#931](https://github.com/en-dash-consulting/n-dx/pull/931) [`95875df`](https://github.com/en-dash-consulting/n-dx/commit/95875df8e3ddd5fb6a931df791fa6891c1c0fc07) Thanks [@endash-shal](https://github.com/endash-shal)! - Local-model runs no longer die on a slow turn or a malformed reply. Node's fetch waits at most 300 s for response headers, and LM Studio sends none for a non-streamed completion until generation finishes, so a slow model's turn failed with `UND_ERR_HEADERS_TIMEOUT` whatever `llm.local.timeoutMs` said — and the connection retries then resent the same slow request. Local completions (the provider's blocking path, and hench's local tool loop, context summarizer and verifier) are now requested with `stream: true` and `stream_options.include_usage`, so the headers arrive at once, and the server-sent chunks are assembled back into the non-streamed response — content and reasoning concatenated, tool calls merged by index, the finish reason and the usage chunk — so tool-call parsing and token accounting read the same shape as before. `llm.local.timeoutMs` still bounds the whole request (0 = no limit), and a connection dropped mid-stream is retried like a refused one. No new dependency. A 400/500 from the local server saying the model produced malformed output (LM Studio: "The model produced output that does not match the expected … format", and similar) — or the same error arriving inside the stream as an error event — is now resent up to the new `llm.local.maxFormatRetries` times (default 3; 0 disables), one log line per resend; ordinary 400s such as a context-length error, streamed or not, are not resent. When the resends run out the error says what happened and names the setting. `parseLmStudioError` reads LM Studio's string-valued `error`. `ndx config` validates and documents `llm.local.maxFormatRetries`, and the dashboard's Local server settings gain a Retries row for it and the three connection-retry settings.
- Updated dependencies [[`19816b7`](https://github.com/en-dash-consulting/n-dx/commit/19816b719a347f36cb8c96831089836cc62584f7), [`e022268`](https://github.com/en-dash-consulting/n-dx/commit/e022268d6a518617edd5edd48e672b6228434f25), [`e288e41`](https://github.com/en-dash-consulting/n-dx/commit/e288e419d950d53f3e8266c3a4b6b2e0a94e854e), [`0e063a2`](https://github.com/en-dash-consulting/n-dx/commit/0e063a218622a3aa856c3d854fbbcc2552459b81), [`75005d4`](https://github.com/en-dash-consulting/n-dx/commit/75005d43e70d932c1e298906604aba6979fd81bd), [`e147a8f`](https://github.com/en-dash-consulting/n-dx/commit/e147a8fd658bb12dd687592b9d983a88697ebdfc), [`c5a6067`](https://github.com/en-dash-consulting/n-dx/commit/c5a6067cfe5db0239e428ecb218a0dc8f92c3a98), [`95875df`](https://github.com/en-dash-consulting/n-dx/commit/95875df8e3ddd5fb6a931df791fa6891c1c0fc07), [`2f058c3`](https://github.com/en-dash-consulting/n-dx/commit/2f058c31d7d95ff2703709872cb7ec2d83757685)]:
  - @n-dx/sourcevision@0.10.2
  - @n-dx/web@0.10.2
  - @n-dx/hench@0.10.2
  - @n-dx/llm-client@0.10.2
  - @n-dx/rex@0.10.2
  - @n-dx/graview@0.10.2

## 0.10.1

### Patch Changes

- [#881](https://github.com/en-dash-consulting/n-dx/pull/881) [`d2f6dbe`](https://github.com/en-dash-consulting/n-dx/commit/d2f6dbe8afe47f3bdbb5455e50660fff5dd8fdde) Thanks [@endash-shal](https://github.com/endash-shal)! - Generated assistant instructions point extension authors at the new `docs/extensions/` guide. The shared guidance removes repeated PRD write-root notes.
  
  Generated command-effect tables escape extension placeholders in prose so the documentation site builds correctly.

- [#881](https://github.com/en-dash-consulting/n-dx/pull/881) [`683cc8c`](https://github.com/en-dash-consulting/n-dx/commit/683cc8cd2ded7fcf57311576d4d878229789963e) Thanks [@endash-shal](https://github.com/endash-shal)! - Give each extension its own config section, `extensions.<name>`, in `<ndx home>/config.json` and `.n-dx.json`, merged project over user. `ndx config extensions.<name>.<key> <value>` reads and writes it (`--user` writes the user config) and checks the result against the extension's `configSchema`; `--force` skips the check. For a command, the merged section is the file `NDX_EXTENSION_CONFIG` names (a sidecar gets the user section alone), and a run whose section breaks the schema, a missing required key included, is refused with exit 2. `paths` is now a reserved extension name, because the user config's `extensions.paths` lists dev paths.
  
  Config writes preserve numeric-looking strings in nullable, map and composed schemas and coerce typed array items. Each command receives its own temporary merged config, cleaned up on exit; sidecar config stays separate. Malformed user config is never overwritten.

- [#881](https://github.com/en-dash-consulting/n-dx/pull/881) [`0584cf7`](https://github.com/en-dash-consulting/n-dx/commit/0584cf764110a8b864a1eecbbba0e4b13080f7db) Thanks [@endash-shal](https://github.com/endash-shal)! - Add extension discovery: find `ndx.extension` packages in the project, the user extensions folder (`<ndx home>/extensions`), the global install and `extensions.paths` dev checkouts, in that precedence. Only `package.json` files are read. A package found in several sources keeps the highest copy and names the others; two packages claiming one name are both refused. Results are cached in `<ndx home>/extensions.json` and recomputed when a source folder changes.
  
  Linked manifests are watched even before they declare an extension, and cache entries stay project-bound without replacing approval or disable state. Global package-manager paths are compared through symlinks on macOS and Windows.

- [#881](https://github.com/en-dash-consulting/n-dx/pull/881) [`a0ba39b`](https://github.com/en-dash-consulting/n-dx/commit/a0ba39bb27a3b5a7891d50e1c6c23d45c978ffe7) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx <name>` now runs an enabled extension's command when no built-in owns the name. The command's `bin` runs on n-dx's own Node with the remaining arguments and inherited stdio, sharing the terminal so Ctrl+C reaches it directly. SIGTERM, and on POSIX SIGHUP, sent to `ndx` are passed on to it, and its exit code becomes `ndx`'s. Built-in commands always win. An unapproved extension, or one whose `bin` is missing, exits 2 with one line naming the fix. A disabled or incompatible extension's name still reports "Unknown command", now with a hint saying why it can't run.
  
  Commands share the terminal, forward termination signals, preserve exit codes and run without built-in command timeouts or update notices. An interrupted approval runs no code.

- [#881](https://github.com/en-dash-consulting/n-dx/pull/881) [`455b12e`](https://github.com/en-dash-consulting/n-dx/commit/455b12e1548b8ec72d7d4660994c06c09436e0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Extension commands now run with the environment contract set: `NDX_EXTENSION_API`, `NDX_VERSION`, `NDX_BIN` (this install's `cli.js`, run with Node), `NDX_HOME`, `NDX_EXTENSION_NAME`, `NDX_EXTENSION_STATE_DIR` (`<ndx home>/ext/<name>/`, created on first run) and `NDX_EXTENSION_CONFIG`. `NDX_HUB_URL` and `NDX_TOKEN_FILE` are added when a hub is running. The token itself is never put in the environment.

- [#881](https://github.com/en-dash-consulting/n-dx/pull/881) [`265cd71`](https://github.com/en-dash-consulting/n-dx/commit/265cd7187cb7901ec072e40837a63da310cf6cc8) Thanks [@endash-shal](https://github.com/endash-shal)! - The first `ndx <name>` of an unapproved extension shows its package, version, source, commands and sidecar and asks before running it. A yes records the approval, the same as `ndx extensions enable`. Without a terminal, or on a no, the command exits 2 and names `ndx extensions enable <name>`.

- [#881](https://github.com/en-dash-consulting/n-dx/pull/881) [`cbee558`](https://github.com/en-dash-consulting/n-dx/commit/cbee55892198447ba47b13663512d81d122c1a89) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx --help` lists the commands of enabled extensions, with their summaries, under an EXTENSIONS heading. `ndx <name> --help` is passed through to the extension.

- [#881](https://github.com/en-dash-consulting/n-dx/pull/881) [`60611e5`](https://github.com/en-dash-consulting/n-dx/commit/60611e592433cd1bf2ce259fb2dca1693725bbd9) Thanks [@endash-shal](https://github.com/endash-shal)! - Add the `ndx.extension` v1 manifest contract: a JSON Schema (`extension-manifest.schema.json`) for extension publishers, and the validator n-dx runs on it. Each problem is reported as one line naming the package, the JSON path, the rule and the fix. A manifest for an `apiVersion` this n-dx does not speak is reported as incompatible, not invalid.
  
  Manifest paths reject drive-relative escapes and diagnostics escape control characters.

- [#881](https://github.com/en-dash-consulting/n-dx/pull/881) [`3668341`](https://github.com/en-dash-consulting/n-dx/commit/3668341ec83e50ded68f9697fb5880833235d8fc) Thanks [@endash-shal](https://github.com/endash-shal)! - The hub's `/x/<name>/` proxy now keeps the per-user token away from extension sidecars: the `X-Ndx-Token` header, the `ndx_token` cookie and a bearer carrying the token are removed from forwarded HTTP and WebSocket requests, and `X-Ndx-Base-Path: /x/<name>/` is added. The bare `/x/<name>` redirects to `/x/<name>/`. A disabled or unapproved extension answers 404 with the reason, as an unknown one does. `x` is reserved as a project id: the hub refuses to register it, and a repository named `x` gets a hashed id.
  
  The proxy strips the hub token from query parameters as well as headers and cookies, preserves redirects already under the mount, and replaces client-supplied sidecar credentials. Each hub launch uses a separate random NDX_SIDECAR_SECRET checked by the sidecar on HTTP, health and WebSocket requests. Running sidecars revalidate approval, stop on revocation even with open sockets, and exit when the hub lifetime pipe closes. The hub accounts for cold-request disconnects, stopped-instance connections, health-port races and crash backoff.

- [#881](https://github.com/en-dash-consulting/n-dx/pull/881) [`fd0913b`](https://github.com/en-dash-consulting/n-dx/commit/fd0913b4cae9d925f39ed90b9479bdf99b974e1e) Thanks [@endash-shal](https://github.com/endash-shal)! - The hub now runs extension sidecars at `/x/<name>/`. The first request starts the sidecar on an ephemeral loopback port and waits up to 20 s for its `health` path; past that it answers 503 naming the log file under `<ndx home>/ext/<name>/logs/`. A sidecar with no request and no open WebSocket for `idleStopMinutes` is stopped, and `ndx hub stop` stops every one. A crashed sidecar restarts on the next request, backing off after three crashes in five minutes. None starts while available memory is at or below the hub's memory floor. The hub learns how to start each one from the new `ndx extensions sidecar <name> --json`, so discovery, approval and the config check stay in n-dx. `spawnManaged` gains a `logFile` option that appends a child's output to a file.

- [#881](https://github.com/en-dash-consulting/n-dx/pull/881) [`651c8da`](https://github.com/en-dash-consulting/n-dx/commit/651c8da591c1988dc75e33ba80028411cc847cbd) Thanks [@endash-shal](https://github.com/endash-shal)! - Add `ndx extensions list | add | remove | enable | disable | info | doctor`. `add` installs into `<ndx home>/extensions` with npm and install scripts off, never into a project. `enable` shows what is being approved and asks (`--yes` approves without a prompt); the approval is tied to the package version and a hash of its manifest, and a project's extensions are approved per project path. `disable` keeps the approval. `remove --purge` also deletes the extension's state folder. `list --json` gives each extension's state (enabled, disabled, unapproved, incompatible, invalid, conflict) and reason. `doctor` prints one line per problem with its fix and exits 1 when there is any.
  
  Local folders and tarballs resolve against the caller directory. Approval is bound to the real installed copy; disabling and removal stop its running sidecar. Purge preserves state still used by another copy, and doctor reports malformed listings alongside other problems.

- [#881](https://github.com/en-dash-consulting/n-dx/pull/881) [`880364e`](https://github.com/en-dash-consulting/n-dx/commit/880364ecf2ae30529d9230116c6935217ead2642) Thanks [@endash-shal](https://github.com/endash-shal)! - The Graview product face is an n-dx extension. `@n-dx/graview-face` declares an `ndx.extension` block with the `graview-face` sidecar, and `ndx graview serve` runs the launch plan `ndx extensions sidecar graview-face --json` prints instead of looking for the face itself. The flags and environment the face gets are unchanged. Run `ndx extensions enable graview-face` once to approve the face; until then `serve` exits 2 naming that command, and `--no-face` serves the bare store. A disabled or missing face gets the bare store. `graview.app` is retired: list a face checkout under `extensions.paths` in `<ndx home>/config.json` instead. The face honours the hub's `PORT` when no `--port` is given. A sidecar launch plan now includes the extension's `dir`, and a refusal includes its `state`.
  
  The hub-only mount has no project binding: it explains how to run ndx graview serve <project-directory>, rather than loading absent or stale data. The project-bound command serves the fresh projection. Hub launches require the per-launch secret and exit when their stdin lifetime pipe closes. See packages/graview/AGENTS.md for one-time checkout registration.

- [#881](https://github.com/en-dash-consulting/n-dx/pull/881) [`834749c`](https://github.com/en-dash-consulting/n-dx/commit/834749c9c2f00c85b544359cb754dbad7f4cf2f7) Thanks [@endash-shal](https://github.com/endash-shal)! - Add the versioned hub extension API. `GET /api/hub/extensions[?project=<id>]` lists installed extensions with their manifest, state, compatibility and sidecar state. Given a project, it also returns that project's dashboard links. `POST /api/hub/extensions/:name/stop` stops a sidecar. These two endpoints, plus `GET` and `POST /api/hub/projects`, are now experimental under the current `apiVersion` 1 contract, and every answer carries `apiVersion`. `ndx extensions list --json` now includes each extension's `manifest`.
  
  Hub cards distinguish incompatible API versions, and project links resolve correctly for worktrees and the single-project root alias. Extension surfaces remain experimental until explicitly promoted.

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

- [#877](https://github.com/en-dash-consulting/n-dx/pull/877) [`82be3e6`](https://github.com/en-dash-consulting/n-dx/commit/82be3e6b8bc057b9b4069cae613414e21078a127) Thanks [@endash-shal](https://github.com/endash-shal)! - Describe the v2 product and change layers, committed state, write roots and
  concurrency rules consistently in generated assistant guidance. Publish the
  v2 schema and public-surface freeze policy, retain the v1 schema as a legacy
  reference, and document host-neutral attribution and merge requirements.
- Updated dependencies [[`55a126d`](https://github.com/en-dash-consulting/n-dx/commit/55a126d77e6a5c16d359eccba0d35a8024d85bcc), [`3668341`](https://github.com/en-dash-consulting/n-dx/commit/3668341ec83e50ded68f9697fb5880833235d8fc), [`fd0913b`](https://github.com/en-dash-consulting/n-dx/commit/fd0913b4cae9d925f39ed90b9479bdf99b974e1e), [`880364e`](https://github.com/en-dash-consulting/n-dx/commit/880364ecf2ae30529d9230116c6935217ead2642), [`834749c`](https://github.com/en-dash-consulting/n-dx/commit/834749c9c2f00c85b544359cb754dbad7f4cf2f7), [`1d546ce`](https://github.com/en-dash-consulting/n-dx/commit/1d546ce84dd7e084bcc46733f58ad3cfc9474679), [`1c4c217`](https://github.com/en-dash-consulting/n-dx/commit/1c4c217dc1204b32fe3732fe256b221a49f0af88), [`de8bc93`](https://github.com/en-dash-consulting/n-dx/commit/de8bc939849ed25a4376dca29ec18646cc906954), [`e8d2ad2`](https://github.com/en-dash-consulting/n-dx/commit/e8d2ad2ce54a19505dccf38a8b8f33d1a40cc4e4), [`8ad160a`](https://github.com/en-dash-consulting/n-dx/commit/8ad160a1c836062a06ad70eeb3fbf726f9081942), [`5b22c31`](https://github.com/en-dash-consulting/n-dx/commit/5b22c3129a3bb1d5e17efb16e0ba0a44301567ce), [`c101993`](https://github.com/en-dash-consulting/n-dx/commit/c101993d87650ef58470c03e85584a0ecc3a4481), [`916ed4e`](https://github.com/en-dash-consulting/n-dx/commit/916ed4e7925e23a5f0bd2c059340f733f0a975ab), [`65c8b1c`](https://github.com/en-dash-consulting/n-dx/commit/65c8b1c21dbfd31d2314185669521ed4df78a100), [`b513f57`](https://github.com/en-dash-consulting/n-dx/commit/b513f579b72d013fc1f696686172a00446956f2c), [`ef50c66`](https://github.com/en-dash-consulting/n-dx/commit/ef50c66f576a4978e7739d15a7d95f531d61313c), [`7f6674f`](https://github.com/en-dash-consulting/n-dx/commit/7f6674ffabc0a6163e0cca24de621f771488af3b), [`dffaf8b`](https://github.com/en-dash-consulting/n-dx/commit/dffaf8bfaaf5031703171dbd4a8c559127313a76), [`1df7e27`](https://github.com/en-dash-consulting/n-dx/commit/1df7e2744f2424cef8293290bcc04a901b138d41)]:
  - @n-dx/web@0.10.1
  - @n-dx/llm-client@0.10.1
  - @n-dx/graview@0.10.1
  - @n-dx/hench@0.10.1
  - @n-dx/rex@0.10.1
  - @n-dx/sourcevision@0.10.1

## 0.10.0

### Minor Changes

- [#749](https://github.com/en-dash-consulting/n-dx/pull/749) [`27d1f51`](https://github.com/en-dash-consulting/n-dx/commit/27d1f51604a5cf662c74fb3ce46d67c618b65b4a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - 0.10.0 is the v2 migration release. `ndx migrate` moves a v1 PRD (`prd_tree/`) to the v2 product and change layers, `ndx init` starts new projects on v2, and rex commands on a v1 PRD print one deprecation line naming `ndx migrate`; the release after this one refuses v1 PRDs. Every `@n-dx/*` package is versioned together, so they all move to 0.10.0.

### Patch Changes

- [#846](https://github.com/en-dash-consulting/n-dx/pull/846) [`3ee673a`](https://github.com/en-dash-consulting/n-dx/commit/3ee673a8ffbf033f459f7306b1863880f02414cc) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx config` skips `__proto__`, `constructor` and `prototype` keys while merging `.n-dx.json` and `.n-dx.local.json`. A literal `"__proto__"` key in either file used to set the merged object's prototype, so every reader of the project config saw fields the file never wrote as settings.

- [#846](https://github.com/en-dash-consulting/n-dx/pull/846) [`aa7886f`](https://github.com/en-dash-consulting/n-dx/commit/aa7886f0b4069fb6a06a0043d94f1b79b3afa709) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx config <pkg>.<key> <value>` refuses a key with a `__proto__`, `constructor` or `prototype` segment. `ndx config llm.__proto__.polluted x` followed `configs.llm["__proto__"]` onto `Object.prototype` and assigned there, in the CLI's own process; the write was never persisted, but the command now exits non-zero naming the segment and leaves every config file untouched. hench's `setConfigValue` applies the same guard behind its `CONFIG_FIELDS` allowlist.
  
  The `ndx work` command that `ndx work --resolve` prints is now correct on Windows for a path that ends in a backslash or contains a quote: backslashes before a `"` or the closing quote are doubled, as the argv rules every Node program decodes with require, so `C:\My Repo\` prints as `"C:\My Repo\\"` rather than `"C:\My Repo\"`.
  
  Four regular expressions that were quadratic on hostile input scan linearly: the `icacls` ACE parser behind owner-only config files (the same result on every icacls line; it now rejects a line with a `(` inside a flag group or a `:(` inside an identity, which icacls never prints), the trailing-separator trim in the MCP shim's workspace key, and the project-id slug in `ndx start` and its twin in the hub's new-project page (the same result on every input). `ndx ci`'s data-layer check now escapes every regex metacharacter in a layout directory name rather than only the dot.

- [#838](https://github.com/en-dash-consulting/n-dx/pull/838) [`0f98b3e`](https://github.com/en-dash-consulting/n-dx/commit/0f98b3e0aa53d34e30cdd497538aa2778b4d3677) Thanks [@endash-shal](https://github.com/endash-shal)! - The Analyze dashboard and the Overview page gain a Delivery & infrastructure panel. It shows the SDLC readiness score from `readiness.json`, with each practice's score (tests, CI, CD, rollback, migrations, feature flags, quality gates, observability, agent safety), and the resources in `infrastructure.json` counted by kind. Opened, it lists each practice's evidence and gaps and every resource with the file that declares it. When an analysis has not written either file, it says to run `ndx analyze`. `ndx export` now copies both files, so a static dashboard shows the panel too.

- [#846](https://github.com/en-dash-consulting/n-dx/pull/846) [`166e33f`](https://github.com/en-dash-consulting/n-dx/commit/166e33fc06eee3b00482fa5283eb0e3731af6efe) Thanks [@endash-shal](https://github.com/endash-shal)! - One host and port shape rule for the local LLM endpoint. `@n-dx/llm-client` exports `isPlausibleLlmHost`, `isValidPort` and `describeLocalEndpointProblem`, and the local inference provider refuses a saved `llm.local.host` or `llm.local.port` that fails them before building its URL — a hand-edited `.n-dx.json` used to reach `fetch` unchecked. The dashboard imports the rule instead of carrying a copy, and reports a saved port written as a string as invalid rather than silently probing 1234. `ndx config llm.local.host` (and `llm.local.verifier.host`) refuses a host carrying a path, credentials, a second port or whitespace, and accepts `localhost`, `127.1`, `[::1]` and a LAN name — `127.1` was previously coerced to a number and refused. A parity test holds core's inline copy equal to llm-client's.

- [#749](https://github.com/en-dash-consulting/n-dx/pull/749) [`a827aaa`](https://github.com/en-dash-consulting/n-dx/commit/a827aaa8d854d328271ff4411ba0fe6158c3195d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx migrate --apply [--plan=<path>] [--dry-run]` (`rex migrate-apply --plan=<path.json>`) applies a reviewed `ndx migrate --plan` plan, reading `./migration-plan.json` by default, where `ndx migrate --plan` writes. It writes `product/` and `changes/` and removes `prd_tree/` and `tree-meta.json` under one hold of the PRD lock, so the two layouts never sit side by side. Every v1 id is checked by count and id before anything is written and again on the tree read back. Changes the rules placed land on their capability; held changes, and items made after the plan, land in the Inbox, with any model pick recorded as a suggestion only. Release epics become no node, and a `blockedBy` ref to one is repointed at the changes it split into. A `blockedBy` ref to a capability, constraint or area names that node's open changes (a change held for the Inbox counts as open on the product node its v1 parent became, for this rewrite only), a product node's own `blockedBy` moves onto its open changes, and a ref with no open change to name is dropped as met; the cut change lists every rewrite and drop. The first change, "Product map and change layer", records the cut. A held change completed at or before the cut cannot be placed, so `rex health` reports its `change-placed-at-close` as a warning, not an error. So is v1 work completed between plan and apply, which the cut change lists; a held change completed in v2 after apply is still an error. Apply refuses a plan whose model pass stopped, and refuses while `.rex/prd.md`, `.rex/prd.json` or a branch-scoped PRD file sits beside the tree. On a v2 tree it reports so and exits zero. A `prd_tree/` left beside the v2 tree is removed only when it is what an interrupted apply left (it matches the plan's source or, with no plan, every id it holds is in the v2 tree); any other is refused and kept, naming the ids to re-capture, and `--dry-run` says which.
  
  `--dry-run` runs apply's checks, including the staged write and read-back, and prints per v1 kind how many items become each v2 type, how many are held for the Inbox and how many metadata values are dropped (`droppedMeta`, `droppedLog`), and each `blockedBy` rewrite and drop with its old and new refs; it writes nothing in the project.
  
  Soft freeze: `rex migrate-apply` is a new rex command and `--apply`, `--plan=<path>` and `--dry-run` are new `ndx migrate` flags; the `--plan` and `--out` behaviour of `ndx migrate --plan` and `rex migrate-plan` is unchanged.
  
  The v2 writer refuses to turn a folder into a leaf while its `state.yaml` holds top-level keys other than `schema` and `items`, naming the folder and the keys, instead of dropping them. `rex migrate-to-folder-tree` renames a converted `prd.json` to `prd.json.migrated`.

- [#749](https://github.com/en-dash-consulting/n-dx/pull/749) [`be77a84`](https://github.com/en-dash-consulting/n-dx/commit/be77a847e3b0805b8e76c0d0ea89bcc0e099d538) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx migrate [dir]`, with neither `--plan` nor `--apply`, runs every migration step the project still needs, in order: the layout move into `.ndx/`, the `prd.md` / `prd.json` conversion to the folder tree, then `rex migrate-plan` (to `--out`, default `./migration-plan.json`) and `rex migrate-apply`. A step already done is skipped, so a failed run resumes where it stopped; `--dry-run` rehearses each step that can.
  
  rex commands on a v1 PRD (`prd_tree/` and no `product/`) keep working and print one deprecation line on stderr naming `ndx migrate`; the next release refuses v1 PRDs. The line is dropped under `--quiet`, and `NDX_LEGACY_NOTICE=off` silences it. `ndx ci`, `status`, `plan`, `add`, `recommend`, `refresh`, `work`, `analyze`, `self-heal`, `start`, `web` and `pair-programming` print it once per command, not once per rex process they spawn.
  
  Agents are never told to migrate and cannot: every hench run that `ndx work`, `ndx self-heal` and `ndx pair-programming` spawn gets `NDX_AGENT_RUN=1` and `NDX_LEGACY_NOTICE=off`, and `ndx migrate` (bare, `--plan` and `--apply`) refuses while `NDX_AGENT_RUN` is set: an operator runs the migration from their own shell.
  
  Soft freeze: bare `ndx migrate` used to exit 1 asking for `--plan`; it now runs the chain. `--plan` and `--apply` are unchanged. `NDX_LEGACY_NOTICE` (`off`) and `NDX_AGENT_RUN` are new environment variables read by rex and core.

- [#749](https://github.com/en-dash-consulting/n-dx/pull/749) [`2b00932`](https://github.com/en-dash-consulting/n-dx/commit/2b00932c9219ba7eb18f446493e2549170aafe48) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx migrate --plan` shows the preflight banner and a run summary that lists the `--out` plan as written and says model calls are not counted. `llm.routes` for `prd.migrate.judge` (or `*`) turns the Jev review off.
  
  Adds a config key under the soft freeze: `llm.routes` accepts `prd.migrate.judge` (the migration's Jev review), and a route to a tier turns that review off. `ndx migrate --plan` prints the preflight banner and run summary. No flag or MCP tool changes shape.
  
  On Windows, the guard that keeps `rex export`, `rex migrate-plan --out`/`--summary` and `rex tree-diff` from writing inside the rex directory now sees through 8.3 short-name aliases such as `RUNNER~1`. It resolved paths with `fs.realpathSync`, which leaves short names unexpanded, so a project or output path written in short form slipped past the check. It now uses `realpathSync.native`; macOS and Linux behave as before.
  
  Fixes a CLI guard under the soft freeze (Windows only): the same commands refuse a path they already meant to refuse. No flag or MCP tool changes shape.

- [#749](https://github.com/en-dash-consulting/n-dx/pull/749) [`582752e`](https://github.com/en-dash-consulting/n-dx/commit/582752ec5bda44987ab8d9614ec19620e84f3140) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx install-sample` on a v2 project adds the sample as a change with two tasks through `rex add`, instead of writing a `prd_tree/` beside `product/`; `ndx destroy-sample` removes it. A v1 project is unchanged.
  
  Changes what a CLI command writes under the soft freeze: on a v2 project `ndx install-sample` and `ndx destroy-sample` write the change layer (`{rex}/changes/`), not `prd_tree/`. No flag changes shape.
  
  `rex remove <id>` now works on a v2 PRD, removing a change, task or subtask inside the PRD lock. `ndx destroy-sample` on a v2 project uses it instead of deleting change folders itself, and fails naming the lock holder when another writer holds the lock.
  
  Widens a CLI command under the soft freeze: `rex remove` accepts v2 change, task and subtask ids (it refused v2 trees before). No flag or MCP tool changes shape.
  
  The first `/api/rex/prd` read after `ndx start` no longer answers 404 on a folder tree: the boot PRD cache is written before the server listens, so a request cannot beat it.
  
  Changes a v2 rule under the soft freeze: `change-placed-at-close` is a warning, not an error, for a change the migration held for placement that completed in v1, at or before the plan's cut or between the plan and apply (the cut change lists the latter). A held change that completes in v2 after apply is still an error. A `blockedBy` ref to a product node whose pending work is held in the Inbox now names the held changes instead of being dropped as met.
  
  The apply-side fixes on this layer (blockedBy rewrites onto open changes, the guarded `prd_tree/` leftover removal, the dry run listing each rewrite) are described in the `ndx migrate --apply` changeset, migrate-apply.md.

- [#749](https://github.com/en-dash-consulting/n-dx/pull/749) [`7fa688f`](https://github.com/en-dash-consulting/n-dx/commit/7fa688f0127249893d469e67716780ab8c1bb15d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `rex migrate-plan`, `rex migrate-apply --dry-run` and `rex migrate-apply` refuse a v1 tree with an item file the parser cannot read, such as unclosed front matter left by a hand edit or a merge conflict. The refusal names each file. Before this, the store's load dropped the parser's warning, so the plan and the dry run left the item out without saying so, and apply then removed `prd_tree/` along with that item's file. The v1 parser now marks a warning `skipped` when it drops an item, as the v2 reader already did.
  
  `rex migrate-apply` and its `--dry-run` print the v2 rule findings on the migrated tree, counted by rule (errors and warnings), as `rex health` then reports them. They are reported, not refused. A test now pins apply's refusal when the tree reads back without a v1 id.
  
  `rex migrate-apply` keeps a dissolved release epic's description and acceptance criteria under its line in the cut change's body, and moves its own `blockedBy` onto its open children, so a release's work still waits for the release it depended on.
  
  `migrate --apply`: when removing `prd_tree/` or `tree-meta.json` fails after the v2 tree is switched in (a handle held on Windows), apply now says the v2 tree is in place, names the leftovers and the underlying error, and gives the manual step to clear them, instead of throwing the raw error.
  
  `migrate --apply`: every leftover `prd_tree/` message now names the leftover and the same manual step (check the v2 tree holds everything in it, then delete it by hand). A failed removal after the switch no longer promises a re-run finishes the job, and a failed removal on an already-v2 apply says the v2 tree is in place instead of throwing the raw error.
  
  A migration plan's `metAt` now follows a capability's spec when a later pass redrafts it, instead of keeping the rules-stage draft's hash.
  
  `ndx migrate` (the bare chain) now shows the preflight banner, and its `--dry-run` runs no model unless `--with-models` is given
  
  `rex migrate-plan`, `rex migrate-apply` and `ndx migrate-layout` refuse inside an agent run (`NDX_AGENT_RUN` set), as `ndx migrate` already does.
  
  `rex migrate-to-folder-tree` keeps the PRD title
  
  The command wrote the tree but not `.rex/tree-meta.json`, so a migrated project
  read back as "PRD". It now writes the sidecar with the source document's title.
  
  `rex migrate-slugs` on a v2 tree now says slugs are frozen there and applies to v1 trees only, instead of pointing at the v1 `rex migrate-to-folder-tree` command.
  
  Placing an Inbox change (`rex change place`) carries the non-tree files in its folder into `changes/<slug>/` with it, and removes the empty Inbox folder; a name clash refuses before anything is written.
  
  The v2 writer keeps a moved folder node's extra top-level `state.yaml` keys (keys a newer rex wrote) in its new folder. A node that moves and loses its last child in the same write is refused, naming its old folder and the keys, instead of dropping them.
  
  Writes on a v2 tree now stamp `lastModified` and `lastModifiedBy` on every
  node they change, create or move, as v1 writes do. Before, `update_task_status`,
  `edit_item`, `add_item` and `move_item` left a node's old stamp in place and
  gave a new change none, so remote sync and the dashboard read v2 writes as
  stale. A write that changes nothing stamps nothing. The stamp lands in the
  node's `state.yaml` row, so a write now also rewrites that file.
  
  The rex MCP `get_capabilities` tool now reports `"schemaVersion": "rex/v2"` on a
  v2 tree. It answered `"rex/v1"` beside `"adapter": "v2-change-layer"`, so a
  client that reads `schemaVersion` took the tree for v1. A v1 tree still reports
  `rex/v1`. The change layer store declares its version through the new optional
  `schemaVersion` on `StoreCapabilities`.
  
  `get_product` now answers with a summary by default: each area with its counts
  of capabilities and constraints by status, defective nodes and open changes.
  Pass `area` (an id or display id) for that area's capabilities and constraints,
  or `full: true` for the whole map, the previous default. On a large v2 tree the
  whole map exceeded what an MCP client accepts and was refused. The
  `/ndx-capture`, `/ndx-plan`, `/ndx-reshape` and `/ndx-adversarial-review`
  skills read the summary, then the areas they need.
  
  The preflight banner and the dashboard's command effects name `changes/` and `product/` for the PRD on a v2 project instead of `prd_tree/`, which a v2 project does not have.
  
  The dashboard server turns off rex's v1-layout deprecation notice for the commands it spawns, so a failing rex spawn on a v1 project shows its real error and not the notice first.
  
  `rex next` labels v2 work by type (`[change]`, `[task]`, `[subtask]`), never `[epic]`. On a v2 tree, `level` in MCP and JSON payloads is the v1 projection of `type` and nesting: it stays for compatibility in this release and is deprecated. `type` is authoritative; the release that refuses v1 PRDs removes `level` from every v2 payload.
  
  Changes under the soft freeze:
  - `ndx migrate --dry-run` (the bare chain) runs no model unless the new `--with-models` flag is given.
  - `rex migrate-plan`, `rex migrate-apply` and `ndx migrate-layout` refuse inside an agent run.
  - `rex migrate-plan`, `migrate-apply` and its dry run refuse a v1 tree with an item file the parser skipped.
  - MCP `get_capabilities` reports `schemaVersion: rex/v2` on a v2 tree.
  - MCP `get_product` answers with a per-area summary by default; `area` and `full: true` reach the detail, and `full: true` is the previous default.
  - v2 writes stamp `lastModified` / `lastModifiedBy`.
  - `level` is deprecated on v2 payloads (kept in this release); `rex next` text labels v2 work by type.
  - The preflight banner and command effects name `changes/` and `product/` on a v2 project.

- [#846](https://github.com/en-dash-consulting/n-dx/pull/846) [`2471bd7`](https://github.com/en-dash-consulting/n-dx/commit/2471bd7263746886671f0c29cb8abe94bf28b8c1) Thanks [@endash-shal](https://github.com/endash-shal)! - The Windows spawn guard now refuses what cmd.exe would actually expand. [#790](https://github.com/en-dash-consulting/n-dx/issues/790) refused a `%NAME%` token only when `NAME` was in the environment, but cmd.exe also expands variables it computes itself (`%CD%`, `%RANDOM%`, `%CMDCMDLINE%`, the undocumented `%__APPDIR__%` and `%__CD__%`, …) and reads the name before a `:~` or `:a=b` modifier, so `%CMDCMDLINE:~-1%` slipped through and expanded to a bare `"` that ended the argument. A token carrying a line break is refused too, since cmd.exe silently drops everything after it. Every cmd.exe invocation passes `/v:off`, and sourcevision's `execFileSyncCli` is llm-client's, so there is one recipe. Those sourcevision spawns (`rex tree`, `ps`) now appear in `claude_commands.log` like every other spawn through these helpers.

- [#839](https://github.com/en-dash-consulting/n-dx/pull/839) [`0e03074`](https://github.com/en-dash-consulting/n-dx/commit/0e0307419bbbf9a6a8a0222908f523ebdfac06ea) Thanks [@endash-shal](https://github.com/endash-shal)! - Windows: no more console windows from n-dx's child processes. `exec()` and `spawnCli` in llm-client gain a `windowsHide` option that defaults to true, and every other production spawn in the monorepo passes it; a new root policy test (`windows-hide-policy`) fails any spawn that does not. The vendor-CLI log `claude_commands.log` is now gitignored by `ndx init` and discounted by hench's uncommitted-work gate, so a fresh project's first agent run no longer refuses completion over it. The Overview page's isometric hero shows its Options button again.
- Updated dependencies [[`aa7886f`](https://github.com/en-dash-consulting/n-dx/commit/aa7886f0b4069fb6a06a0043d94f1b79b3afa709), [`27b5833`](https://github.com/en-dash-consulting/n-dx/commit/27b583370e486993ec1760d169db8f4461e0f9ef), [`0f98b3e`](https://github.com/en-dash-consulting/n-dx/commit/0f98b3e0aa53d34e30cdd497538aa2778b4d3677), [`ef16b52`](https://github.com/en-dash-consulting/n-dx/commit/ef16b523939f3f33dca5122b52130339cc303b40), [`96bc0a4`](https://github.com/en-dash-consulting/n-dx/commit/96bc0a4bddc1d5c6446e094d29a1b081801b257a), [`2022063`](https://github.com/en-dash-consulting/n-dx/commit/2022063541e100ab26bf82d122eee011216b686d), [`3234e51`](https://github.com/en-dash-consulting/n-dx/commit/3234e51ae4bb72169538bfeb55fcf80e54e9af74), [`0fc868e`](https://github.com/en-dash-consulting/n-dx/commit/0fc868e8884455bb11755ee0c1f72ba4508cc1dc), [`a5c696f`](https://github.com/en-dash-consulting/n-dx/commit/a5c696f3acc9e63a7f5228bc499e64b5c95bd0eb), [`331e040`](https://github.com/en-dash-consulting/n-dx/commit/331e04027029afc39db9b66722fbc1d155d538f3), [`f0547c4`](https://github.com/en-dash-consulting/n-dx/commit/f0547c402f756734ecf85a26365141d6bc806d03), [`a76c462`](https://github.com/en-dash-consulting/n-dx/commit/a76c4623ca1c9917fd5ebcfdd718ca448b36500e), [`1c9ca5e`](https://github.com/en-dash-consulting/n-dx/commit/1c9ca5e4cfcc161657a9958887463b2f8cd37a2a), [`f47ebc5`](https://github.com/en-dash-consulting/n-dx/commit/f47ebc52247e319e1f61e6a77b13701da2c06a8e), [`9ff58a3`](https://github.com/en-dash-consulting/n-dx/commit/9ff58a316861865c0cfe0237b95cbca755375f74), [`380dd67`](https://github.com/en-dash-consulting/n-dx/commit/380dd67fce4a3a4dea57b06681fc9ad3842e0e2f), [`295506c`](https://github.com/en-dash-consulting/n-dx/commit/295506cedd33d8d0d7ddaabf9b453b33a5b71413), [`24e4dba`](https://github.com/en-dash-consulting/n-dx/commit/24e4dba1b2278c4ed2d6309e7fa6a808c5f0ffb0), [`bcb494a`](https://github.com/en-dash-consulting/n-dx/commit/bcb494a54b15ba96c66083129f9191426bcb2b6b), [`6144a9c`](https://github.com/en-dash-consulting/n-dx/commit/6144a9cd36eb62a872b0578dda68016c01f314e9), [`4443ec0`](https://github.com/en-dash-consulting/n-dx/commit/4443ec08e1432dd0648c5e1c8f972408d3bff5c9), [`166e33f`](https://github.com/en-dash-consulting/n-dx/commit/166e33fc06eee3b00482fa5283eb0e3731af6efe), [`a827aaa`](https://github.com/en-dash-consulting/n-dx/commit/a827aaa8d854d328271ff4411ba0fe6158c3195d), [`be77a84`](https://github.com/en-dash-consulting/n-dx/commit/be77a847e3b0805b8e76c0d0ea89bcc0e099d538), [`2b00932`](https://github.com/en-dash-consulting/n-dx/commit/2b00932c9219ba7eb18f446493e2549170aafe48), [`240579c`](https://github.com/en-dash-consulting/n-dx/commit/240579c9200b144629a6069cf9a752d4eaaa1492), [`9e18581`](https://github.com/en-dash-consulting/n-dx/commit/9e185812cb4ec52603e67d6c295568ea5334b4ec), [`6095466`](https://github.com/en-dash-consulting/n-dx/commit/6095466c148ea9437f3263ebf4923c4484037799), [`b0b8e32`](https://github.com/en-dash-consulting/n-dx/commit/b0b8e32d5595265bd257a6f7f2d11587d189fef3), [`b7ae2e1`](https://github.com/en-dash-consulting/n-dx/commit/b7ae2e13d965735747f01d882f6a96d54318bc93), [`1bb77bf`](https://github.com/en-dash-consulting/n-dx/commit/1bb77bf3a8e6935295bcc59686fe79990f7a2a73), [`22a8d63`](https://github.com/en-dash-consulting/n-dx/commit/22a8d632eb780c0ba39340970e990d84c934bc39), [`bf141e2`](https://github.com/en-dash-consulting/n-dx/commit/bf141e29a91a42da1b2b6c184c291650f088ef92), [`f901248`](https://github.com/en-dash-consulting/n-dx/commit/f9012480fce7578a73592eeddc371f472026fed6), [`7e3cded`](https://github.com/en-dash-consulting/n-dx/commit/7e3cdedf02eb5ac2ef6daeaa11e02e20ef8c8725), [`4ce8d35`](https://github.com/en-dash-consulting/n-dx/commit/4ce8d35c2939007e44995d3fc0334863965a0b4c), [`60c910a`](https://github.com/en-dash-consulting/n-dx/commit/60c910a463e935bf6af6715f31a416e2ba1d7050), [`7c12c18`](https://github.com/en-dash-consulting/n-dx/commit/7c12c182e92139a5201affc48343ce00eb442f55), [`a4476cb`](https://github.com/en-dash-consulting/n-dx/commit/a4476cbe72bcc08c2a739d3eb30a68434e6369b9), [`1ce57b0`](https://github.com/en-dash-consulting/n-dx/commit/1ce57b0a9f991d118247806e8f4b1a07bc6561da), [`5036736`](https://github.com/en-dash-consulting/n-dx/commit/5036736f9c2ac584d09bab8cba121f8b531a3f3f), [`8e49fb7`](https://github.com/en-dash-consulting/n-dx/commit/8e49fb7984f76c5efc30a2b0d423e02be55aec92), [`100afd3`](https://github.com/en-dash-consulting/n-dx/commit/100afd3d1de9bbbecf2212e35c3f45ae50fffe1b), [`6becaf1`](https://github.com/en-dash-consulting/n-dx/commit/6becaf1a9863ea1dd585835b1755270501be5a64), [`796c395`](https://github.com/en-dash-consulting/n-dx/commit/796c395e3607c53378572e4af25bfe853537fa60), [`ee61f46`](https://github.com/en-dash-consulting/n-dx/commit/ee61f46e39a4fa763cf44bb20acbd6a8a831fdae), [`bb5c3a8`](https://github.com/en-dash-consulting/n-dx/commit/bb5c3a8242af4d0672e1abffdb2929704af8317b), [`1e68e16`](https://github.com/en-dash-consulting/n-dx/commit/1e68e164223627e1d987ed2a4488a4df6f47a1db), [`94eaddd`](https://github.com/en-dash-consulting/n-dx/commit/94eaddd9b6bb7652033934bb1296f62ac64446b3), [`7806b8b`](https://github.com/en-dash-consulting/n-dx/commit/7806b8bca81d6b776f016f5ac1e98ae255867450), [`c8e9543`](https://github.com/en-dash-consulting/n-dx/commit/c8e9543d95de373d92e0b5ab109317c870b33fc1), [`763f08f`](https://github.com/en-dash-consulting/n-dx/commit/763f08f1b0b76322a17901d4eb00af2b39653728), [`0625c57`](https://github.com/en-dash-consulting/n-dx/commit/0625c57081759d7195798af283a18dc14cc8bee3), [`334737b`](https://github.com/en-dash-consulting/n-dx/commit/334737bd41f40251a6217bfc409e7558509177e1), [`6d20bd4`](https://github.com/en-dash-consulting/n-dx/commit/6d20bd4e52f04a469ba11da408c9cbdba5bf16b6), [`d29704c`](https://github.com/en-dash-consulting/n-dx/commit/d29704ccf8729095614409dddbc354afde1a4bfa), [`5059d70`](https://github.com/en-dash-consulting/n-dx/commit/5059d70192fcb3a313dda6d829c66e7e39bca88f), [`1c042fb`](https://github.com/en-dash-consulting/n-dx/commit/1c042fb2f764c7153fa035c46361413b1fef94c5), [`af2fe02`](https://github.com/en-dash-consulting/n-dx/commit/af2fe02832e7ac2e9a601a3b6983c137ab17a3ef), [`953c449`](https://github.com/en-dash-consulting/n-dx/commit/953c449983359a3ffc0e94d5c1e4e969c897b9ae), [`7c2324e`](https://github.com/en-dash-consulting/n-dx/commit/7c2324e728bd5fed0b34e0a9a0b005f072d6db4f), [`faf4d18`](https://github.com/en-dash-consulting/n-dx/commit/faf4d183cfdb0d3191c688f99e8ea7d2aaf8fcad), [`51e3582`](https://github.com/en-dash-consulting/n-dx/commit/51e35829bb4bcca200d775418daa6fad09b70ec3), [`df60182`](https://github.com/en-dash-consulting/n-dx/commit/df601824a2589d91c43f469cdffcf777cfb9270e), [`c92eb9c`](https://github.com/en-dash-consulting/n-dx/commit/c92eb9ca7114170beda601782aecae71992d40da), [`582752e`](https://github.com/en-dash-consulting/n-dx/commit/582752ec5bda44987ab8d9614ec19620e84f3140), [`6957df6`](https://github.com/en-dash-consulting/n-dx/commit/6957df6c10ddb5a49cc74d82a452470fc4b492f8), [`7fa688f`](https://github.com/en-dash-consulting/n-dx/commit/7fa688f0127249893d469e67716780ab8c1bb15d), [`dd7c1ed`](https://github.com/en-dash-consulting/n-dx/commit/dd7c1ed4fd2f34039b3b11b3416a34fc57d5a82f), [`fb704d4`](https://github.com/en-dash-consulting/n-dx/commit/fb704d4c972b75ab3d5f64e45175d8def66c9a32), [`08de1ee`](https://github.com/en-dash-consulting/n-dx/commit/08de1eeb483ed2429189d3670ea47898b705c301), [`b6a6231`](https://github.com/en-dash-consulting/n-dx/commit/b6a62314c60727282da817354d42ddd1bc0a308b), [`a956d1f`](https://github.com/en-dash-consulting/n-dx/commit/a956d1faca55705049d1e1f8c86f658faaeda5e4), [`92161a4`](https://github.com/en-dash-consulting/n-dx/commit/92161a4b72c443a60f677c1e30892d10dbac636b), [`8ead882`](https://github.com/en-dash-consulting/n-dx/commit/8ead882b2bf9d64e9f982f1d6de582f30e3e6494), [`2471bd7`](https://github.com/en-dash-consulting/n-dx/commit/2471bd7263746886671f0c29cb8abe94bf28b8c1), [`0e03074`](https://github.com/en-dash-consulting/n-dx/commit/0e0307419bbbf9a6a8a0222908f523ebdfac06ea)]:
  - @n-dx/hench@0.10.0
  - @n-dx/web@0.10.0
  - @n-dx/rex@0.10.0
  - @n-dx/sourcevision@0.10.0
  - @n-dx/llm-client@0.10.0
  - @n-dx/graview@0.10.0

## 0.9.1

### Patch Changes

- [#737](https://github.com/en-dash-consulting/n-dx/pull/737) [`1376e60`](https://github.com/en-dash-consulting/n-dx/commit/1376e6070399f5921431f24f2e6d88550b2b3800) Thanks [@endash-shal](https://github.com/endash-shal)! - Shrink the generated `AGENTS.md` so Codex reads all of it
  
  Codex concatenates `AGENTS.md` from the repository root down to the working
  directory and stops at `project_doc_max_bytes`, dropping the rest with no
  error. The root file had grown to 27 KB of a ~32 KiB budget, so a session
  under a package with its own `AGENTS.md` lost most of that package's
  guidance.
  
  The shared guidance now keeps the rules and sends the reasoning to
  `docs/architecture/`: the spawn-versus-gateway signal table and the
  command-pair concurrency table (both already in the architecture overview),
  the PRD lock's enforcement detail and the two export carve-outs (already in
  the PRD write-concurrency page), and the derived-file rows of Key Files,
  which move to a new `docs/architecture/generated-files.md`. Nothing is
  dropped — each cut leaves the rule in place and links to the fuller text.

- [#787](https://github.com/en-dash-consulting/n-dx/pull/787) [`26d68a9`](https://github.com/en-dash-consulting/n-dx/commit/26d68a9c6bdbe1de498b43a777d517e75e1caecf) Thanks [@endash-shal](https://github.com/endash-shal)! - `assignee` can now be written, not only read. The field has been on the item schema and honoured by task selection for some time — `matchesAssignee` inherits it down the parent chain and `ndx work --mine` filters on it — but nothing exposed a way to set it, so hand-editing frontmatter was the only route.
  
  `rex update <id> --assignee="<name>"` sets it and `--assignee=` removes it, matching how `--source` behaves. MCP `edit_item` and `add_item` both take an `assignee` parameter, and on `edit_item` an empty string removes it so an item can be unassigned without touching files by hand. The value is trimmed on the way in, because selection matches it exactly.
  
  The v2 layout is covered too: `addChangeNode` carries `assignee` onto changes, tasks and subtasks, so a v2 PRD is not left with the same read-only field the v1 one had.
  
  No storage change was needed — the folder-tree serializer already round-tripped the field as an unknown extra, and v2 already routed it into `state.yaml` from `ItemStateSchema`.

- [#747](https://github.com/en-dash-consulting/n-dx/pull/747) [`0e674d5`](https://github.com/en-dash-consulting/n-dx/commit/0e674d5b49ce61ea0c8979faf0e99c58bdbc936d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx ci` lets any project opt in to restricted-import rules. Set
  `ci.restrictedImports` in `.n-dx.json` to a list of
  `{ "module": "node:child_process", "allow": ["src/lib/exec.ts"] }` rules: the
  architecture-policy step fails on a file that imports the module outside its
  allow list, naming the file, the module, the rule and how to allow it. With no
  rule the step reports skipped. On the n-dx monorepo the step still enforces
  `child-process-allowlist.json`, now as one instance of the same rule.
  
  The scan covers every JS and TS module flavour (`.js .mjs .cjs .jsx .ts .mts
  .cts .tsx`) and, inside a git work tree, only the files git would commit, so
  gitignored build output and agent worktrees are not flagged. A `.n-dx.json` or
  `.n-dx.local.json` that is not valid JSON fails the step instead of reading as
  "no rule configured".

- [#675](https://github.com/en-dash-consulting/n-dx/pull/675) [`c286985`](https://github.com/en-dash-consulting/n-dx/commit/c286985d3c05cbc18746ca7c854835e1a89f2acc) Thanks [@endash-shal](https://github.com/endash-shal)! - The three `.claude/rules` files are pointers now, so each seam registry and the
  web gateway boundary have one copy — the `packages/<pkg>/AGENTS.md` section
  every assistant reads — instead of two.
  
  `tests/e2e/instruction-alignment.test.js` no longer pins the rule files against
  their AGENTS.md copies row for row. It holds every file in `.claude/rules/` to
  being a pointer instead, whatever the file is named: no table row, a named
  `packages/<pkg>/AGENTS.md`, a title that matches a section in the file it names,
  and no instruction to create another rule file. A new
  `.claude/rules/rex-zone-policy.md` carrying a policy table now fails; previously
  only `*-injection-seams.md` names were checked, so any other name slipped
  through with content Claude Code alone could read.

- [#653](https://github.com/en-dash-consulting/n-dx/pull/653) [`115ce81`](https://github.com/en-dash-consulting/n-dx/commit/115ce81c49b2e88f9704c11038e49a20dfb4197c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The README's Rex MCP tool list now names `claim_task`, `release_task` and `get_token_usage`.

- [#647](https://github.com/en-dash-consulting/n-dx/pull/647) [`c044be1`](https://github.com/en-dash-consulting/n-dx/commit/c044be1a0c74959c8642cde6215c9c00a982ef97) Thanks [@dnaniel](https://github.com/dnaniel)! - The Graview declaration n-dx emits now carries a design, as data: a glance and page groups on every kind, computed fields (open changes and zones per capability, open tasks, runs and tokens per change, components per zone), a brand from one accent with a hue per kind and the n-dx mark, a home written as blocks, card, row and page blocks for capabilities, changes, zones and runs, and seven titled places: changes by status, runs by outcome, where capabilities live in code, what binds what, when changes closed, needs attention, and spend. `graview check` is clean on it.
  
  `ndx graview serve .` emits and runs the product face on the fresh projection, with `NDX_GRAVIEW_DIR` pointing at the files, instead of the bare `graview serve`, which is the store's wire and draws nothing. The face is `@n-dx/graview-face`, published on its own and depended on by no other n-dx package (a shell, home and record pages in n-dx's own words over the derived ones); it is found beside the adapter or installed, or named by `graview.app` in the project config. `--no-face` keeps the bare store.

- [#647](https://github.com/en-dash-consulting/n-dx/pull/647) [`9667351`](https://github.com/en-dash-consulting/n-dx/commit/96673514addc91bf03a280b83bb895d9b0e4100b) Thanks [@dnaniel](https://github.com/dnaniel)! - `ndx graview emit` projects every source file by default (`--no-files` or `graview.includeFiles: false` leaves them out), and ties each one to the work: a commit to the files it changed (`changed`) and a capability to the files its realizing commits changed (`livesIn`), from the same commit-file read that already placed capabilities in zones. A capability's page lists the files it lives in, and a file's page lists its zone, the capabilities living there and the commits that changed it.

- [#647](https://github.com/en-dash-consulting/n-dx/pull/647) [`2cd2e40`](https://github.com/en-dash-consulting/n-dx/commit/2cd2e40b5927eb23a9633aaddc37bbce559c3101) Thanks [@dnaniel](https://github.com/dnaniel)! - New package `@n-dx/graview`: a read-only projection of an n-dx project into [Graview](https://graview.dev). `ndx graview emit .` writes a `graview-document` declaration (the kinds area, capability, constraint, change, task, release, zone, component, run and commit, with every stored and derived rex relation as a typed edge, five titled lenses and two rules) and a `{nodes, edges}` seed snapshot built from the rex PRD model, sourcevision's zones and components, and hench's run records. `ndx graview check|describe|serve|mcp .` re-emit and spawn the `graview` CLI on the files, so the graph is never older than the tree on disk; `serve` is the store's HTTP and live WebSocket wire that a Graview face connects to, and `mcp` is read-only.
  
  No n-dx package depends on `@graview/*`: the binary is a peer tool resolved from `graview.bin` in the project config, `NDX_GRAVIEW_BIN`, PATH, the installed product face's own `graview`, then `npx -y graview@0.1.20`. Output lands under the layout's new `graviewDir` (`.ndx/graview` or `.graview`), which `ndx init` now gitignores; nothing is written under the rex, sourcevision or hench directories, and the N-DX-Item trailer cache `computeRealizedBy` keeps goes under the graview dir too. File nodes are opt-in (`--files`).
  
  Commits and releases come from git for every tree, v1 included: each commit on main whose `N-DX-Item` trailer names a change or task is a `commit` node (subject, author, date) that `landedFor` it, and a finished change with no stamped `shippedIn` ships with the first release tag containing its landing, so each `release` is dated by its tag and counts what it shipped. The caches go under the graview dir.
  
  A v1 tree projects the product layer rex's migration plan proposes (the plan's rules stage, pure and deterministic): an epic is an area, a feature with completed work a capability with a template statement, a constraint-shaped feature a constraint, the work under them changes placed on them, the rest in the Inbox. Every product node from the plan says `proposed`, and `graview.proposeProductLayer: false` projects the tree as changes only.

- [#647](https://github.com/en-dash-consulting/n-dx/pull/647) [`9e5fc39`](https://github.com/en-dash-consulting/n-dx/commit/9e5fc3965b81d5d3d78949ed33c67b118add8c99) Thanks [@dnaniel](https://github.com/dnaniel)! - The Graview projection carries rex's `lastModified` and `lastModifiedBy` on every change and task: the version a two-way sync agrees on. `ndx graview info .` names where the projection lands, which graview binary runs, and the hub's per-project rex MCP endpoint a product face writes back through; `ndx graview serve .` hands that face `NDX_REX_MCP_URL`, `NDX_TOKEN_FILE`, `NDX_PROJECT_ROOT` and `NDX_GRAVIEW_CLI` beside `NDX_GRAVIEW_DIR`. The sync loop itself runs in the product face (`@n-dx/graview-face`), because Graview's `SyncEngine` is a Graview interface and no n-dx package depends on `@graview/*`; rex stays the single PRD writer, and every push is a rex MCP write under the file lock and the execution log.

- [#623](https://github.com/en-dash-consulting/n-dx/pull/623) [`090e111`](https://github.com/en-dash-consulting/n-dx/commit/090e111efc45edac8a0bcdf420fd55b2baabc117) Thanks [@mikemikimike](https://github.com/mikemikimike)! - Filter credential-shaped environment variables before launching vendor CLIs,
  including retries and cross-vendor reviewers, while retaining the active
  vendor's authentication, including Claude's active Bedrock and Vertex modes.
  An explicit `hench.guard.env.allow` entry permits the matching variables to
  reach hench runs and the cross-vendor reviewer; projects that need additional
  credentials for tests or MCP servers must opt in there. One-shot completions
  from rex, sourcevision and the dashboard always use the default filter.

- [#616](https://github.com/en-dash-consulting/n-dx/pull/616) [`17257ac`](https://github.com/en-dash-consulting/n-dx/commit/17257acdcd976fae362ee09488bc2ddebebe2992) Thanks [@ryrykeith](https://github.com/ryrykeith)! - On a v2 tree, `rex health` exits 1 when a tree rule reports an error or the reader skipped a node; warnings alone exit 0. `ndx ci`'s structure-health step gates on that exit code and shows error, warning and skipped-node counts instead of "score: undefined". v1 is unchanged.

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

- [#715](https://github.com/en-dash-consulting/n-dx/pull/715) [`3e6c353`](https://github.com/en-dash-consulting/n-dx/commit/3e6c353d31a11130b1bef37419b45c6458080e76) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx migrate --plan` writes the v1 → v2 migration plan out for review.
  
  The classification, data and model passes already existed and were wired to
  nothing. `rex migrate-plan` (which `ndx migrate --plan` spawns) now reads the
  PRD under the store lock, runs the pipeline over it, and writes two files to an
  operator-chosen path: the JSON plan keyed by v1 item id, which the apply step
  will read, and a Markdown summary listing every v1 item with its target, the
  proposed areas with their notes, the proposed constraints, the dissolved
  release epics and the review queue.
  
  Nothing is written to the PRD — planning is a pure read. Both output paths are
  refused anywhere inside the rex directory, under the same rule `rex export`
  applies: a JSON document at `.rex/prd.json` would be read *as* the PRD on a
  checkout without the tree.
  
  Re-planning reads the plan already at `--out` and reuses every model answer
  whose item, question and model still match, and reuses its cut time unless
  `--cut-at` overrides it — so an unchanged tree re-plans into a byte-identical
  file without asking anything. That is also the retry path after a seam error:
  the pass is recorded incomplete, the answers already paid for are kept, and the
  next run continues from them.
  
  `--rules-only` runs the rules alone, free and fully deterministic. Otherwise
  `rex.placement.models` chooses the placement tiers (text by default) and Jev
  reviews the plan unless `--no-jev-review`. A text-only placement suggests
  rather than places: under `autoAccept: agree` a held change stays held with the
  suggestion recorded for a reviewer.

- [#616](https://github.com/en-dash-consulting/n-dx/pull/616) [`65731af`](https://github.com/en-dash-consulting/n-dx/commit/65731afcf429ea011d2bb1ee4e5f537a6739b0e4) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The v2 migration plan can have Jev review it. Review runs when `rex.placement.models` is `jev` or `both`, or the `jevReview` option is set, and needs a TypeSafe key. Without a key the pass is skipped with one warning. Each item gets one Jev request (task class `prd.migrate.judge`) that batches its questions: a held item's kind and placement, whether an area's title names a job a user does, whether each criterion states product behaviour, and whether each linked test exercises its criterion. Each judged entry records its lowest confidence. The plan summary gains a review queue (held items first, then entries by ascending confidence) and counts of what Jev flagged and dropped. A test link Jev judges irrelevant is dropped only under `autoAccept: confident`. Otherwise it is flagged. A different kind or a process criterion is flagged, never applied. After Jev drops a link, review is re-checked against the approved spec hash, as after any redraft. Migrations may define `summarize`, which rebuilds the summary after every pass.

- [#800](https://github.com/en-dash-consulting/n-dx/pull/800) [`d3a5d3b`](https://github.com/en-dash-consulting/n-dx/commit/d3a5d3b37e906d7bc5e43be8706f2ca5fd966086) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx move <id> [dir]` acts on the directory it names
  
  `handleMove` checked `process.cwd()` for `.rex` and then forwarded its
  arguments unchanged, so the trailing `[dir]` its own help documents was never
  used for the precondition. Run from anywhere that is not itself a project, the
  command refused with `NDX_CLI_NOT_INITIALIZED` naming the current directory
  even though the argument named a real one — the same defect fixed for
  `ndx log`, which the log fix recorded as still open here.
  
  Both handlers now share one `resolveTrailingDir` helper, which takes the
  second positional rather than the last: with no directory given the last
  positional is the item id or the event name, so `ndx move abc --parent=def`
  would otherwise look for a project at `./abc`. Delegation to `rex` is
  unchanged — its `move` and `log` cases already read the same shape.

- [#662](https://github.com/en-dash-consulting/n-dx/pull/662) [`7948ccd`](https://github.com/en-dash-consulting/n-dx/commit/7948ccd08e32444fc7fc43c8dd4570d3fe2a83c8) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx pair-programming` now reviews with the configured reviewer. It takes the
  vendor from `hench.review.vendor` (an invalid or primary-vendor value warns and
  keeps the default), passes `llm.<reviewer>.reviewModel` then `llm.reviewModel`
  to the reviewer CLI as `--model`, and runs up to `hench.review.rounds` (default
  2) review and remediation cycles instead of one. Each round prints the reviewer
  and model it used.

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

- [#747](https://github.com/en-dash-consulting/n-dx/pull/747) [`4824bd7`](https://github.com/en-dash-consulting/n-dx/commit/4824bd7c8bc9919a24918a68a31441c3f3be3d03) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `/ndx-capture`, `/ndx-plan`, `/ndx-reshape`, `/ndx-work` and
  `/ndx-adversarial-review` now find the PRD layout first (`get_prd_status`
  answers `"layout": "v2"` on a v2 tree) and branch on it, for Claude and Codex
  alike. On a v2 tree they pass `type` to `add_item`, never `level`, and create
  changes rather than epics or features; a capture left in the Inbox shows its
  suggested placement from `place_change`; `/ndx-reshape` restructures with
  `place_change`, `move_item` and `merge_items` and never asks `edit_item` for a
  level change; the overlap checks and commit steps cover `.rex/changes/` and
  `.rex/product/`, `state.yaml` files included. On a v1 tree every skill behaves
  as before. `tests/e2e/skill-prd-layout.test.js` pins both branches.
  
  `/ndx-reshape`'s description now reads "Restructure the PRD — regroup,
  reparent, merge overlaps and place changes", without the level changes a v2
  tree refuses, and the skills guide no longer says the PRD skills are v1-only.

- [#627](https://github.com/en-dash-consulting/n-dx/pull/627) [`00e7462`](https://github.com/en-dash-consulting/n-dx/commit/00e74627b65fe3bcc453d4330ef5d9969b82d177) Thanks [@dependabot](https://github.com/apps/dependabot)! - Production dependencies bumped: zod 4, ink 8, react 19.3, @anthropic-ai/sdk 0.131, @modelcontextprotocol/sdk 1.32.1 and pdfkit 0.20. TypeScript stays on 6.x because sourcevision parses source with its compiler API, which TypeScript 7 does not ship, and preact stays on 10.x until its web test and leave-guard changes are worked through. Schemas move to zod 4's two-argument `z.record`; reserved and loosely-typed state keys are declared optional, since zod 4 no longer treats a missing `z.unknown()` key as optional; and the SDLC evidence list keeps its at-least-one rule as a tuple so it still infers the non-empty type.

- [#800](https://github.com/en-dash-consulting/n-dx/pull/800) [`4023e36`](https://github.com/en-dash-consulting/n-dx/commit/4023e36454b4cadb6f48e08bfe3cd17a2272e622) Thanks [@endash-shal](https://github.com/endash-shal)! - Register `ndx iso` in the command registry
  
  `cli.js` dispatched `iso` and `help.js` carried its help entry, but
  `COMMAND_REGISTRY` had no row for it, so `getOrchestratorCommands()` omitted
  it and every registry-driven check was blind to the command. Typing `ndx is .`
  suggested `ndx ci, ndx fix, ndx sv` and never the command actually meant.
  
  `iso` now has a registry row, a `COMMAND_EFFECTS` declaration, and a row in
  both command references. `ndx is .` suggests `ndx iso` first.

- [#751](https://github.com/en-dash-consulting/n-dx/pull/751) [`404a454`](https://github.com/en-dash-consulting/n-dx/commit/404a4541b7a9a461b1bdcca7d8b7e692e724f079) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The release workflow's verify step no longer skips when npm has not caught up.
  It decides whether the run published from the changesets action's `published`
  output, waits with a bounded backoff for every package to appear on npm, and
  fails with a clear error if one never does. `child-process-allowlist.json` lists
  the new `scripts/verify-release-sync.mjs`, which drives `npm`, `git` and `gh`.

- [#662](https://github.com/en-dash-consulting/n-dx/pull/662) [`57698aa`](https://github.com/en-dash-consulting/n-dx/commit/57698aa879627bb15c0d889595501198137c1a86) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The cross-vendor reviewer path now respects repository trust: in an untrusted
  checkout the repository's `hench.guard.env.allow` entries are ignored (with a
  one-time warning) until `ndx trust accept .`. It also reads `llm.<vendor>.cli_path`
  from `.n-dx.local.json` before `.n-dx.json`, where `cli_path` is actually written.

- [#800](https://github.com/en-dash-consulting/n-dx/pull/800) [`61954d9`](https://github.com/en-dash-consulting/n-dx/commit/61954d9dcdbf09d5d9f1899e4059ef22e0f657f1) Thanks [@endash-shal](https://github.com/endash-shal)! - Close the rex log follow-ups: `[dir]`, `--item`, `--format=json`, rotation race
  
  `ndx log <event> <dir>` refused when the current directory was not a project,
  although the help documents the trailing `[dir]` and `rex log` has always read
  it. The orchestrator checked `process.cwd()` for `.rex` before delegating, so
  the documented form failed exactly where it was needed — a run from outside
  the project. It now resolves the directory from the second positional, which
  is where `rex log` reads it too.
  
  `ndx log --help` lists `--format=json`, which the command already forwarded.
  
  The workflow step and the `ndx-work` skill now show
  `ndx log <event> --item=<task-id> --detail="..."`; without `--item` an entry
  written through the CLI route is not tied to the task.
  
  Execution-log rotation took a stat and then a rename with nothing in between.
  Every `rex log` / `ndx log` call is its own short-lived process, so two that
  both saw an over-size log would both rename it: the first moved a megabyte of
  history to `.1` and appended, then the second's rename overwrote that `.1`
  with the single line the first had just written. The size is now re-read under
  a lock, so the second writer sees the rotated file and does nothing. Appends
  stay outside the lock, and a lock that cannot be taken appends without
  rotating rather than failing.

- [#616](https://github.com/en-dash-consulting/n-dx/pull/616) [`0316a48`](https://github.com/en-dash-consulting/n-dx/commit/0316a48dc8cead39507ed79811a0a0fcba6a2775) Thanks [@ryrykeith](https://github.com/ryrykeith)! - New `rex product show|edit` and `rex change place|apply` for a v2 PRD. On a v2 tree `rex add` (and `ndx add`) creates a change, or a task or subtask under `--parent`, and prints it with its suggested placement; a description becomes one change. `--criterion` stays a work item's acceptance criteria; a capability's capability criteria use `--capability-criterion`. v1 trees behave as before.

- [#662](https://github.com/en-dash-consulting/n-dx/pull/662) [`2f124e3`](https://github.com/en-dash-consulting/n-dx/commit/2f124e378f0e63471d5d44e1cd5f241e25698dfe) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The run block gains reviewMode and reviewVendor; add_item and edit_item accept them. A task can now be pair-reviewed by a chosen vendor whatever the project default is. `ndx work` takes `--review-mode=<off|self|pair>` and `--reviewer=<claude|codex>`, and applies them as flag, then the task's `run`, then `hench.review.*`, then the default. A saved value the run cannot honour (a reviewer equal to the executor, or pair on an executor with no CLI counterpart) is skipped with a warning and never stops a loop. `ndx work --resolve` reports `reviewMode` and `reviewVendor` under `resolved`, each with its source, and `review` now holds only `rounds`.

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
- Updated dependencies [[`02aa8af`](https://github.com/en-dash-consulting/n-dx/commit/02aa8afe08842e6d56b65f52d3364007485b72c2), [`550c099`](https://github.com/en-dash-consulting/n-dx/commit/550c099f0e81cb18b20d3fecd619d549bf4d2f61), [`3049ac5`](https://github.com/en-dash-consulting/n-dx/commit/3049ac5ae0199c06b262d0bec554d0c6931db497), [`26d68a9`](https://github.com/en-dash-consulting/n-dx/commit/26d68a9c6bdbe1de498b43a777d517e75e1caecf), [`0fa0251`](https://github.com/en-dash-consulting/n-dx/commit/0fa0251bb16de71d69aabbe9243a86bf2325dadb), [`f0ca395`](https://github.com/en-dash-consulting/n-dx/commit/f0ca3954254f56bd20611e14459f607dc6181ff9), [`02eed9a`](https://github.com/en-dash-consulting/n-dx/commit/02eed9a6fa283936ae81862c213be3d4ee323b0a), [`7714de5`](https://github.com/en-dash-consulting/n-dx/commit/7714de5b3ea4e788597a5ff855ed83e1c88392d9), [`1923d4d`](https://github.com/en-dash-consulting/n-dx/commit/1923d4d06a947f1d6b296acbf7418e694c304cad), [`6f66b58`](https://github.com/en-dash-consulting/n-dx/commit/6f66b588046a3c844351ab6eba1879bb4b3dffbf), [`1abeb88`](https://github.com/en-dash-consulting/n-dx/commit/1abeb885cd14a6a61222aa5073e2700fa78ae260), [`f049fd4`](https://github.com/en-dash-consulting/n-dx/commit/f049fd445d2a22ceff1bce210e4be43a54ec8579), [`3a2ccdc`](https://github.com/en-dash-consulting/n-dx/commit/3a2ccdc41bacba049a8e37a60398df0916448508), [`cb236e9`](https://github.com/en-dash-consulting/n-dx/commit/cb236e93e169b0f10301f47ffa26e0bf681c9259), [`8507518`](https://github.com/en-dash-consulting/n-dx/commit/8507518864af56e93cf8a6c2aad6c3bb9a9236a1), [`c750769`](https://github.com/en-dash-consulting/n-dx/commit/c7507690569c629694c704b358a10bb38925bf80), [`d7c49c3`](https://github.com/en-dash-consulting/n-dx/commit/d7c49c3927f08f5743f43274034dee29f6843ecb), [`0a08ba6`](https://github.com/en-dash-consulting/n-dx/commit/0a08ba6ac46544418a8666bcd971de1c9450374f), [`87a04a7`](https://github.com/en-dash-consulting/n-dx/commit/87a04a75471bdc7ad07464d596e6d584f46dc2e6), [`21b50b8`](https://github.com/en-dash-consulting/n-dx/commit/21b50b8cd794ad76f0df89533a2e97565cddda11), [`c044be1`](https://github.com/en-dash-consulting/n-dx/commit/c044be1a0c74959c8642cde6215c9c00a982ef97), [`9cd86f7`](https://github.com/en-dash-consulting/n-dx/commit/9cd86f796647d8a811cf5be425ecaa4e0ad99219), [`e3ba73a`](https://github.com/en-dash-consulting/n-dx/commit/e3ba73af715f498b6dfc482647b18444e57ed7cb), [`e6a3637`](https://github.com/en-dash-consulting/n-dx/commit/e6a363728757506a7454b05093802b56d465530a), [`9667351`](https://github.com/en-dash-consulting/n-dx/commit/96673514addc91bf03a280b83bb895d9b0e4100b), [`2cd2e40`](https://github.com/en-dash-consulting/n-dx/commit/2cd2e40b5927eb23a9633aaddc37bbce559c3101), [`9e5fc39`](https://github.com/en-dash-consulting/n-dx/commit/9e5fc3965b81d5d3d78949ed33c67b118add8c99), [`a4af06e`](https://github.com/en-dash-consulting/n-dx/commit/a4af06ec00bfd0fd8ed37bed21cf04885a99dc62), [`090e111`](https://github.com/en-dash-consulting/n-dx/commit/090e111efc45edac8a0bcdf420fd55b2baabc117), [`5ef4660`](https://github.com/en-dash-consulting/n-dx/commit/5ef4660a3d53c49946aa396c54c2dee20af7d920), [`17257ac`](https://github.com/en-dash-consulting/n-dx/commit/17257acdcd976fae362ee09488bc2ddebebe2992), [`4aae21c`](https://github.com/en-dash-consulting/n-dx/commit/4aae21c613d532b56a3b62fce0f362075110e4fa), [`15f6a6a`](https://github.com/en-dash-consulting/n-dx/commit/15f6a6ad3e2ecbc8f26cf361971dc2cd657dbc96), [`e542de9`](https://github.com/en-dash-consulting/n-dx/commit/e542de9907b31ff7d67d0f6283a9256686375a14), [`3f50210`](https://github.com/en-dash-consulting/n-dx/commit/3f50210529ca205d7791cb798ade0162faf8debc), [`a7f9a21`](https://github.com/en-dash-consulting/n-dx/commit/a7f9a218efa35fa898643a3eeec51a331c8a003b), [`0aa9b18`](https://github.com/en-dash-consulting/n-dx/commit/0aa9b184322e43d971c3725bca3b3d0bfec7ecd9), [`ffe0774`](https://github.com/en-dash-consulting/n-dx/commit/ffe0774afe9ca7e2344624d9516a4cdb70536899), [`06082f8`](https://github.com/en-dash-consulting/n-dx/commit/06082f8eb52ff8efcd03fa00f95aa098028a5a62), [`f0148e7`](https://github.com/en-dash-consulting/n-dx/commit/f0148e7462961b31a962677bc6310adec66438b1), [`24a3554`](https://github.com/en-dash-consulting/n-dx/commit/24a3554d4ff4403f429018fb2164f1bbdfd56937), [`0562de4`](https://github.com/en-dash-consulting/n-dx/commit/0562de42cb52dda567b9b1358d987e380519b51a), [`ec4cd53`](https://github.com/en-dash-consulting/n-dx/commit/ec4cd5313e430f27b93b38ca5ad643577d3852bc), [`3e6c353`](https://github.com/en-dash-consulting/n-dx/commit/3e6c353d31a11130b1bef37419b45c6458080e76), [`ee868a7`](https://github.com/en-dash-consulting/n-dx/commit/ee868a76f8d4b3f84183267b56d2c32fe959c66e), [`dc0ba79`](https://github.com/en-dash-consulting/n-dx/commit/dc0ba79f4e48dae6b7d803d201bdcb69602f2023), [`7964dc2`](https://github.com/en-dash-consulting/n-dx/commit/7964dc2f3c762f6f4aa77fc548f94bef3653ed3d), [`00ba308`](https://github.com/en-dash-consulting/n-dx/commit/00ba308ecb4ae783cdf4837686f3f8338ede1c0e), [`3b4978e`](https://github.com/en-dash-consulting/n-dx/commit/3b4978ec0d50d08b56b93996a565f7cc148efd43), [`df54b01`](https://github.com/en-dash-consulting/n-dx/commit/df54b0162a38250827499fd1f545dd4689dc2505), [`5032a7c`](https://github.com/en-dash-consulting/n-dx/commit/5032a7c9ff4346c62fc8898a32d7183d8cdc3f6d), [`5292bdb`](https://github.com/en-dash-consulting/n-dx/commit/5292bdb577c696e8ed05a9a2de2cf42b9d3b13fb), [`65731af`](https://github.com/en-dash-consulting/n-dx/commit/65731afcf429ea011d2bb1ee4e5f537a6739b0e4), [`8c6112e`](https://github.com/en-dash-consulting/n-dx/commit/8c6112e3182b7d624b8fc2ee6dbb84b411e203f7), [`e5b9066`](https://github.com/en-dash-consulting/n-dx/commit/e5b90660d44136bc568935a636703065933c7b04), [`91d20ad`](https://github.com/en-dash-consulting/n-dx/commit/91d20ad509f252d9d17f8128f1f2e5b8f3543609), [`1ffe0ca`](https://github.com/en-dash-consulting/n-dx/commit/1ffe0cae40b67858122ab14d26cdcb8b934afb22), [`a19f176`](https://github.com/en-dash-consulting/n-dx/commit/a19f1763d2d609be1957a1562f7083ef785a62bc), [`323ceca`](https://github.com/en-dash-consulting/n-dx/commit/323ceca26bf13747a83dfc71007e6c013fc91191), [`678d5ac`](https://github.com/en-dash-consulting/n-dx/commit/678d5ac1265ef761558b2a8111da944ef869ed70), [`fa4d7e9`](https://github.com/en-dash-consulting/n-dx/commit/fa4d7e903e9a59a3549f98678483b49dceeb6c45), [`00e7462`](https://github.com/en-dash-consulting/n-dx/commit/00e74627b65fe3bcc453d4330ef5d9969b82d177), [`1fef845`](https://github.com/en-dash-consulting/n-dx/commit/1fef84561e11c69328222c0cd87008db78e56a65), [`70f49fa`](https://github.com/en-dash-consulting/n-dx/commit/70f49fa920586f70243c1089d33c5394e33f9f6e), [`085b63d`](https://github.com/en-dash-consulting/n-dx/commit/085b63d208f9622328efd5ac6f2af18ca07c2846), [`32e9aea`](https://github.com/en-dash-consulting/n-dx/commit/32e9aea4d296c7c799e880adfccfeaf055a97d2d), [`35a5632`](https://github.com/en-dash-consulting/n-dx/commit/35a5632bc20dbb8e80d186330aad55395f2591b5), [`039ee0c`](https://github.com/en-dash-consulting/n-dx/commit/039ee0c79a06fb4786790f233b79a1a53628ef4b), [`9b5f740`](https://github.com/en-dash-consulting/n-dx/commit/9b5f7404da93f402fb75bae6b0da0556909e63a5), [`f0a4b80`](https://github.com/en-dash-consulting/n-dx/commit/f0a4b802eb0e435afea4466de0e5af56cf7b73c3), [`6e87f37`](https://github.com/en-dash-consulting/n-dx/commit/6e87f37a3943094dcf596e268b28c553be04cf1a), [`8dc95b8`](https://github.com/en-dash-consulting/n-dx/commit/8dc95b816b1b257f2ced1d8d27ba7e27c2c01bbd), [`4ffc297`](https://github.com/en-dash-consulting/n-dx/commit/4ffc29701453ef5e59ffa7d81d42c8be744b37f6), [`b05a659`](https://github.com/en-dash-consulting/n-dx/commit/b05a6599554b5d7893b6735f16c01636c573f04d), [`5dbf308`](https://github.com/en-dash-consulting/n-dx/commit/5dbf3086350e1530202ba7ea565400a5f5384290), [`4670da7`](https://github.com/en-dash-consulting/n-dx/commit/4670da73c3a43fb2616b0ed5f5d477373fff81e6), [`61954d9`](https://github.com/en-dash-consulting/n-dx/commit/61954d9dcdbf09d5d9f1899e4059ef22e0f657f1), [`0316a48`](https://github.com/en-dash-consulting/n-dx/commit/0316a48dc8cead39507ed79811a0a0fcba6a2775), [`23cb6f3`](https://github.com/en-dash-consulting/n-dx/commit/23cb6f36f4c3dcd33713c4201e58a8d5daa15291), [`4448fe4`](https://github.com/en-dash-consulting/n-dx/commit/4448fe4bfd8822e722e4548f66e947a3fb91d306), [`0c0c861`](https://github.com/en-dash-consulting/n-dx/commit/0c0c861564998e76cc0b51a602cd95956a6fb4db), [`e0ba4ae`](https://github.com/en-dash-consulting/n-dx/commit/e0ba4aeac84bb4ac6f6ec33334f469ba50c85c5b), [`27babd6`](https://github.com/en-dash-consulting/n-dx/commit/27babd637fe4677309053a15db9efc7b16743bce), [`c2e4fe7`](https://github.com/en-dash-consulting/n-dx/commit/c2e4fe71e4af63c58a64c4b2a1a45c167e27458e), [`60a920a`](https://github.com/en-dash-consulting/n-dx/commit/60a920aa1bd8e33d68e8bc083a174d88d496a42d), [`57b79b5`](https://github.com/en-dash-consulting/n-dx/commit/57b79b5facab35ec2d0529b3f5a598d8321d086d), [`b0f94fd`](https://github.com/en-dash-consulting/n-dx/commit/b0f94fda920907512fc743d3b3cb17bd639629d2), [`974ce1d`](https://github.com/en-dash-consulting/n-dx/commit/974ce1d4498a923c80c66b2d002f678383e714bd), [`9edf876`](https://github.com/en-dash-consulting/n-dx/commit/9edf8765d3b822e9cd93597900682af894bfb5fe), [`2740c0c`](https://github.com/en-dash-consulting/n-dx/commit/2740c0c41c30b48af4602ccc30278ba678552801), [`c9a4ce2`](https://github.com/en-dash-consulting/n-dx/commit/c9a4ce25124401c995c1e57c86a67d2f8199e4b0), [`1e56738`](https://github.com/en-dash-consulting/n-dx/commit/1e567383db94768b4377d58a8b0b6cc79c5de73b), [`273148b`](https://github.com/en-dash-consulting/n-dx/commit/273148b94449bd07dd5e299d8480d3e2f94bc933), [`c8c81b2`](https://github.com/en-dash-consulting/n-dx/commit/c8c81b2d3741448f67bafb995134c2706dbd6aab), [`a23735c`](https://github.com/en-dash-consulting/n-dx/commit/a23735ccadf4deade1eb3280be4da2c9aa8f58e3), [`93004a6`](https://github.com/en-dash-consulting/n-dx/commit/93004a6d35735109c42a32ca55ce5e4e214edb25), [`e605e9f`](https://github.com/en-dash-consulting/n-dx/commit/e605e9f3bf02b0d724ea72b7818d2f4533b195bb), [`2f124e3`](https://github.com/en-dash-consulting/n-dx/commit/2f124e378f0e63471d5d44e1cd5f241e25698dfe), [`d0398e5`](https://github.com/en-dash-consulting/n-dx/commit/d0398e50aa2749b6384d3e5e9f4b5a602b80d73d), [`7be556b`](https://github.com/en-dash-consulting/n-dx/commit/7be556b29f11a83557c1a704240f6e2838a8072e), [`8228a7e`](https://github.com/en-dash-consulting/n-dx/commit/8228a7eb48c34ea6eb394a1b56d2736c7e759553), [`173f13e`](https://github.com/en-dash-consulting/n-dx/commit/173f13e17743c32f839c1619fc221e7d8c584148), [`bf98c36`](https://github.com/en-dash-consulting/n-dx/commit/bf98c36b8d80364c2a745ff3d2594349be9fa7ae), [`7a6eeab`](https://github.com/en-dash-consulting/n-dx/commit/7a6eeabfe2a97d511ebbc980f0e1155134e88d48), [`c4a1a61`](https://github.com/en-dash-consulting/n-dx/commit/c4a1a614884022d74c477dc3d792550f7e7735cc), [`844b636`](https://github.com/en-dash-consulting/n-dx/commit/844b63698f9ccda4f81b83362257b16dfcb065c2), [`e41d31f`](https://github.com/en-dash-consulting/n-dx/commit/e41d31fff91f9599ffc1e85d38cf1fad8da9e162), [`af89c92`](https://github.com/en-dash-consulting/n-dx/commit/af89c92e0b643d37b1380bd4eb4c383a32168c67), [`20c1d2b`](https://github.com/en-dash-consulting/n-dx/commit/20c1d2be598d61a4cb1b055d8abd28b8127618a8), [`c357d36`](https://github.com/en-dash-consulting/n-dx/commit/c357d364ff0609368c12f8a797e468960fed53f6), [`0766fc9`](https://github.com/en-dash-consulting/n-dx/commit/0766fc96d9e266814c57c5bb29d3ae1b41ad99e7), [`3256c61`](https://github.com/en-dash-consulting/n-dx/commit/3256c61b794c6f14636f17050716480316da7435), [`35dffa3`](https://github.com/en-dash-consulting/n-dx/commit/35dffa3cc8056accb32fabc529716f69f326f9d5), [`15e6b65`](https://github.com/en-dash-consulting/n-dx/commit/15e6b654ab11a4bd4042e03dae0fe0f1ac76c2e3), [`097c06f`](https://github.com/en-dash-consulting/n-dx/commit/097c06f9cfe1a7ec87493e7cdf519f17d2acc08d), [`6f9db39`](https://github.com/en-dash-consulting/n-dx/commit/6f9db391476e7a2afff41389cb7f6d6dd85f6fa1)]:
  - @n-dx/rex@0.9.1
  - @n-dx/llm-client@0.9.1
  - @n-dx/hench@0.9.1
  - @n-dx/web@0.9.1
  - @n-dx/sourcevision@0.9.1
  - @n-dx/graview@0.9.1

## 0.9.0

### Minor Changes

- [#569](https://github.com/en-dash-consulting/n-dx/pull/569) [`5642744`](https://github.com/en-dash-consulting/n-dx/commit/5642744d20ed4509fc21b8a4828cb9c533b95290) Thanks [@endash-shal](https://github.com/endash-shal)! - Release 0.8.0 · Find your way — a minor release.
  
  The accumulated changesets are individually patches, by the repo's standing rule that a change defaults to `patch` unless a release says otherwise. This one says otherwise: 0.8.0 adds capability rather than only fixing behaviour, so the release is a minor and the fixed group moves together.
  
  What it adds:
  
  - **The hub** serves every registered repository from one per-user process on port 3117, with a project chooser and a reverse proxy at `/p/<id>/`, so several projects no longer contend for a port.
  - **Worktree-aware navigation** — a `/w/<key>/` slot in the URL, workspace-tagged WebSocket frames and a breadcrumb switcher, so a branch worktree's PRD, runs and analysis are addressable and writes stay scoped to the worktree the URL names.
  - **The Workspaces board**, with each worktree's PRD delta against the anchor and the ability to start a run in another worktree by name.
  - **`ndx mcp <server>`**, a shim that forwards a stdio MCP client to the hub with the workspace header, so a desktop session in a worktree reaches that worktree's servers.
  - **Hub admission** — a global session cap and memory headroom check that queues a run instead of answering 503.
  
  Changesets takes the highest bump across everything pending, so this is the only entry that needs to say `minor`.

### Patch Changes

- [#537](https://github.com/en-dash-consulting/n-dx/pull/537) [`0ac2ad7`](https://github.com/en-dash-consulting/n-dx/commit/0ac2ad7e707428104b7d50fdc6c4b58742f5d141) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `AGENTS.md` now tells Codex and other assistants that a task can carry saved run settings.
  
  The Rex guidance that `ndx init` writes into your project lists a new bullet: `add_item` and `edit_item` accept a `run` block (a portable model tier plus optional per-vendor model pins, provider, review, permission mode, test gate, turn and token budgets, notes for the agent). An object replaces the whole block and `null` removes it. Re-run `ndx init` to refresh an existing `AGENTS.md`.

- [#606](https://github.com/en-dash-consulting/n-dx/pull/606) [`6b20ed9`](https://github.com/en-dash-consulting/n-dx/commit/6b20ed9c2416e5ef0f191bf4679097c4cdb67af2) Thanks [@endash-shal](https://github.com/endash-shal)! - Keep `AGENTS.md` inside the budget Codex reads it under, and guard it.
  
  Codex reads the root `AGENTS.md` and a package's own together, up to `project_doc_max_bytes`, and silently drops whatever lies past that — no error, no log. `renderAgentsMd` puts the Codex-operational sections last (Workflow, Skills, MCP Servers, Troubleshooting), so an overrun takes exactly the half Codex cannot work without. The root had grown to 30,611 bytes against a ~32,768-byte limit, leaving 2,157 for any nested file: rex, core and llm-client were already over and hench had 127 bytes to spare.
  
  **What moved.** Reference prose went to `docs/`; the rules stayed in-context. The web package's internal zone diagram is now a pointer to `packages/web/AGENTS.md`, where it already lived. The gateway table keeps the file addresses and links the export inventory to `docs/architecture/gateways.md`. The concurrency contract keeps its safety table, the PRD invariant and three one-paragraph rules, and links the full reasoning — including the bundle and narrative carve-outs — to a new `docs/architecture/prd-write-concurrency.md`. The root is now 26,628 bytes; rex, core, llm-client and hench fit again.
  
  **The guard.** `tests/e2e/agents-md-size-budget.test.js` fails a pull request when the rendered root exceeds the limit minus a 2 KiB margin, or leaves a package file no room, naming the limit and saying that Codex drops the rest. The Codex docs confirm the setting and the truncation but publish no default number, so 32 KiB is treated as this project's budget rather than quoted as a documented constant.
  
  Not yet fixed: `packages/web/AGENTS.md` (21,941 bytes) still overruns the chain by 15,329 and needs its own trim; the guard reports it as a warning and will assert on it once that lands.

- [#605](https://github.com/en-dash-consulting/n-dx/pull/605) [`d1ae043`](https://github.com/en-dash-consulting/n-dx/commit/d1ae043b127dcf49085e408a0c287d50b6cf2a10) Thanks [@endash-shal](https://github.com/endash-shal)! - Fix `rex backfill-commit-attribution` reading only part of a real repository's history.
  
  The command buffered the whole `git log` body in memory through a bare `execFile`, whose 1 MiB default it outgrew — on this repository's own 3.5 MiB history it reported "could not read git history" and did nothing, a silent no-op. It now runs through core's `git` helper, the same path `change-commits.ts` already uses with a 256 MiB ceiling for exactly this reason, so its `node:child_process` entry drops out of the allowlist.
  
  Two parsing gaps surfaced once it could read the log at all:
  
  - **Only the first trailer per commit was read.** A commit that touches several items carries one `N-DX-Status` trailer per item; this repository's 53 such commits carry 122 trailers between them, so better than half were being dropped. Every trailer is now read.
  - **Only the Unicode arrow was matched.** Both `→` and `->` occur in history; the `->` form was skipped entirely.
  
  The body is still scanned rather than handed to git's own `%(trailers:…)` parser, which reads only a message's final paragraph: most of this history puts a blank line between the `N-DX-Status` lines and the closing `Co-Authored-By`, so git classifies them as prose and recognises 3 of the 53 commits. A comment on the parser records that.

- [#486](https://github.com/en-dash-consulting/n-dx/pull/486) [`153f6a2`](https://github.com/en-dash-consulting/n-dx/commit/153f6a2babfc936f39fd659a4a8e6686a826b5f8) Thanks [@endash-shal](https://github.com/endash-shal)! - Initialize a blank folder — including its git repository — from the dashboard.
  
  `ndx start` in an empty folder already served the setup page with an
  **Initialize project** button, but the init it ran could never create a git
  repository: the preflight prompt that offers one needs a TTY, and the wizard
  spawns `ndx init` with piped stdio. A folder set up that way stayed outside
  version control, with auto-commit, pair programming, and the hench run loop
  silently disabled.
  
  `ndx init` now takes `--git` / `--no-git`, which answer that prompt ahead of
  time — the only way a run without a TTY can create a repository. `--git` also
  gets the `chore: n-dx init` baseline commit the interactive path makes, so the
  working tree is clean straight out of init.
  
  The setup wizard asks the question in the browser instead. A new
  `GET /api/commands/init/preflight` reports whether the folder is already a
  repository and whether `git` is on PATH; the question appears only when there
  is something to decide, is disabled with an explanation when git is missing,
  and travels to `POST /api/commands/init` as `git: boolean`. The init status
  endpoint reports `gitRequested` / `gitInitialized`, confirmed from disk rather
  than from the exit code — `ndx init` treats a failed `git init` as a warning
  and still exits 0.
  
  The wizard also addresses the project through its hub prefix now. Plain `ndx
  start` registers with the per-user hub, which serves each project at
  `/p/<id>/`; the page's root-relative `fetch("/api/...")` calls reached the hub
  instead, which answers 409 once a second project is registered.
  
  Initializing from the dashboard also moves the running server onto the layout
  init wrote. A server started in an empty folder resolves its paths before
  anything exists, so it holds the legacy roots (`.rex`, `.sourcevision`,
  `.hench`) while `ndx init` gives a new project the `.ndx/` container — the
  dashboard went on serving the setup page, and every data route read an empty
  project, until the server was restarted by hand.

- [#587](https://github.com/en-dash-consulting/n-dx/pull/587) [`062d956`](https://github.com/en-dash-consulting/n-dx/commit/062d956b4ad0974cf178cae63d063c18d6afe5b3) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx ci` no longer fails user projects that import `child_process`. The
  architecture-policy step enforces n-dx's own spawn allowlist, so it now runs
  only on the n-dx monorepo and is reported as skipped elsewhere.

- [#548](https://github.com/en-dash-consulting/n-dx/pull/548) [`7cbaf36`](https://github.com/en-dash-consulting/n-dx/commit/7cbaf36efb9ef0c64f42d536521ef56905df8693) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx ci`'s architecture-policy step no longer fails on every run of this
  repository.
  
  `ci.js` and `tests/e2e/architecture-policy.test.js` each kept their own list of
  files allowed to import `node:child_process`. Nobody kept `ci.js`'s list up to
  date, so it reported 26 violations that the test allowed. Both now read
  `packages/core/child-process-allowlist.json`, where every entry carries a
  reason. Agent worktrees and local harness scratch space are excluded from the
  scan. A parity test fails if the two scanners ever disagree.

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

- [#586](https://github.com/en-dash-consulting/n-dx/pull/586) [`5756add`](https://github.com/en-dash-consulting/n-dx/commit/5756addaec3304e7450a0ba487e881a33dca1e92) Thanks [@ryrykeith](https://github.com/ryrykeith)! - With auth on, the hub now presents the per-user token on every call it makes to a project server. Its queued-run replay and `POST /api/hench/execute/check` pre-check used to get 401 (a queued run was dropped as "could not start", the pre-check failed open), and the in-flight count behind the machine-wide session cap read 0, so the cap never held. `ndx refresh --live-server`'s reload request sends the token too.

- [#543](https://github.com/en-dash-consulting/n-dx/pull/543) [`e70f57e`](https://github.com/en-dash-consulting/n-dx/commit/e70f57ed59c60f35fa235845152744baf71b4370) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx init` now names the directories it actually created. The static summary
  printed `.sourcevision/`, `.rex/` and `.hench/` unconditionally while
  `establishInitLayout` had already put every new project on the `.ndx/` layout,
  so a fresh init reported three directories that were not there — the
  created/reused verdict was right, only the labels were hard-coded. Both recaps
  (Ink and static) now read their labels from the resolved layout through one
  shared helper, and `ndx init --help` no longer claims a fixed folder.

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

- [#579](https://github.com/en-dash-consulting/n-dx/pull/579) [`cf19d5a`](https://github.com/en-dash-consulting/n-dx/commit/cf19d5a29ffa9ad4df8bb2befb2dd3f266785e05) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add the placement decision for a change on the product layer (`core/placement-policy.ts`). `rex.placement.models` (`text`, `jev`, `both`) chooses which tiers run beside the rules, and `rex.placement.autoAccept` (`none`, `agree`, `confident`) decides when a placement is accepted without a person; a change without one gets `needsPlacement`. Jev runs under its own `prd.place.judge` task class, which is not a default judgment route, so exporting `TYPESAFE_API_KEY` alone never turns it on. `confident` needs a Jev pick at confidence 0.8 or higher that is on the rules shortlist. Jev can abstain with a none-of-these option, which is never auto-accepted, and a Jev confidence that is not finite or is outside 0–1 is ignored with a warning. Without Jev, `both` falls back to the text model and `jev` to rules only, each with a warning. Not wired into the store, CLI or MCP yet.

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

- [#610](https://github.com/en-dash-consulting/n-dx/pull/610) [`b03c3a7`](https://github.com/en-dash-consulting/n-dx/commit/b03c3a74508c601c2e71596d6fc565a70cc3feb6) Thanks [@ryrykeith](https://github.com/ryrykeith)! - New rex MCP tools for a v2 PRD: `get_product` (areas, capabilities and constraints with computed status and health), `get_capability` (one node with its parent chain, related changes, binding constraints and co-changes), `place_change` (the rules' placement shortlist without `target`; with `target`, records a touches or a modified amendment, with the amendment's `proposed` text and `criteria` delta, and clears `needsPlacement`; a criteria delta naming an id the capability lacks, or adding one it has, is refused at placement, as apply would refuse it) and `apply_change` (a steward applies a change's amendments whatever `rex.applyOn` says). Each refuses a v1 tree. On a v2 tree `get_prd_status` reports change counts, the Inbox count, product status per area and change counts per release. The assistant-assets manifest lists the four tools.

- [#520](https://github.com/en-dash-consulting/n-dx/pull/520) [`0ec098a`](https://github.com/en-dash-consulting/n-dx/commit/0ec098ae8fe51a8f62a7a8e8400eba9e47971a1d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Assistant guidance (generated `CLAUDE.md`) now states that stdio rex/sourcevision MCP servers follow the client's MCP roots in worktree sessions, that unservable roots refuse writes, and how to verify the write target with `get_capabilities` ([#499](https://github.com/en-dash-consulting/n-dx/issues/499)).

- [#520](https://github.com/en-dash-consulting/n-dx/pull/520) [`0ec098a`](https://github.com/en-dash-consulting/n-dx/commit/0ec098ae8fe51a8f62a7a8e8400eba9e47971a1d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx mcp <server>` bridging to the hub now follows the client's MCP roots ([#499](https://github.com/en-dash-consulting/n-dx/issues/499)). When the client advertises roots, the shim asks `roots/list` after `initialized`. If the root names another worktree of the same repository, the shim re-opens the hub session for that worktree and closes the first one, so tool calls write the tree the editor is open on rather than the checkout the command started in. The client sees one session throughout. `notifications/roots/list_changed` re-targets the same way. Clients without roots, roots naming the current worktree, and roots in another repository keep the cwd-derived workspace; the last case logs one stderr line.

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

- [#579](https://github.com/en-dash-consulting/n-dx/pull/579) [`86751c5`](https://github.com/en-dash-consulting/n-dx/commit/86751c571f74bb04949e8b5cc1007eddf4ea1e21) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Rank placement candidates for a change from rules (package and path mentions, title word overlap, file evidence against realized-by) and an optional text model on the new `prd.place` task class; the model counts as agreeing only when it picks the rules' top candidate.

- [#531](https://github.com/en-dash-consulting/n-dx/pull/531) [`3c8a8c1`](https://github.com/en-dash-consulting/n-dx/commit/3c8a8c17703fe347c353d578aa39ec25fa5ac539) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Remove the dashboard's Notion and integration surfaces
  
  The tracker adapters went in the previous change; these are the dashboard
  surfaces that existed to configure them. With no adapter behind them they
  were a settings page for a feature that could not do anything.
  
  Deleted: `routes-notion.ts` and its `/api/notion/*` endpoints, the
  `notion-config` and `integration-config` views, the Notion schema wizard and
  both stylesheets. The `rex.notionSync` and `rex.integrations` feature toggles
  go with them — from the registry in `routes-features.ts`, from the route gate
  table, from the static export's prerendered `features.json`, and from
  `ndx config --help`. The Project page is now two sections, analyze-and-plan
  settings and feature flags, with no conditional sections at all.
  
  `routes-notion.ts` held the last dynamic `@n-dx/rex/dist/*` import in web, so
  that escape hatch and its entry in the architecture policy's documented-dynamic-
  imports registry are both gone. Note that this leaves rex's
  `src/store/adapter-config.ts` — extracted in the previous change specifically so
  this route could keep reading `.rex/adapters.json` — without a consumer. It is
  still exported from `public.ts` and still tested; removing it is a rex decision
  rather than a dashboard one, so it is left for the follow-up that records the
  tracker removal.
  
  Two things were removed beyond the literal surface, both because deleting the
  routes made them dead rather than merely unused:
  
  - `RouteFeatureGate.prefix`. Both subtree gates were Notion's and
    `/api/integrations`'; every remaining gate lists its paths exactly. An
    unexercised matching branch in the function that decides whether a disabled
    feature's endpoint is reachable is the kind of thing that rots, so the field
    and its branch go and `exact` becomes required.
  - The `.cmd-sync-*` and `.intg-*` rules in `commands.css` and `deployed.css`,
    orphaned when the sync buttons and the integration list went.
  
  The `/notion-config` and `/integrations` redirect aliases are deliberately
  kept. They are URL compatibility for 0.8.0 bookmarks and they point at
  `/project`, which still exists — removing them would turn a working redirect
  into a 404 and buy nothing.
  
  Unrelated robustness fix in `tests/e2e/prompt-census.test.js`: it enumerated
  files with `git ls-files`, which reads the index, then read each one from disk.
  A file deleted in the working tree but not yet staged made it throw ENOENT and
  report as a crash rather than as the clean result it was. It now skips paths
  that no longer exist.

- [#531](https://github.com/en-dash-consulting/n-dx/pull/531) [`f65e407`](https://github.com/en-dash-consulting/n-dx/commit/f65e407f4a4cec417865be9c40c3b58cf9040f99) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Remove the Notion, Jira, Asana and GitHub Projects store adapters, `rex sync`,
  `rex adapter` and the `sync_with_remote` MCP tool.
  
  No project used them. They were written against the whole-document store model
  that the folder tree replaced, so every one of them had been carrying a
  conversion layer between a PRD tree and a flat list of remote records — four
  copies of a translation nobody was running. A work-tracker bridge is planned as
  its own package, built against the storage model that actually exists; keeping
  four unexercised adapters alive until then buys nothing and has to be migrated
  with every schema change.
  
  Gone from rex: `notion-*`, `jira-*`, `asana-*` and `github-projects-*` under
  `src/store/`, the `integration-schema` system and its four tracker schemas, the
  `AdapterRegistry`, `SyncEngine`, the `sync` and `adapter` CLI commands with
  their help entries, and the `sync_with_remote` MCP tool. Gone from core: the
  `ndx sync` command, its help and its command-effects entry.
  
  Two dashboard surfaces went with them, because they could not outlive what they
  called: `routes-integrations.ts`, whose every handler began by importing the
  deleted integration-schema modules, and `POST /api/commands/sync`, which spawned
  the deleted CLI command. `routes-notion.ts` survived this step — it reads and writes
  `.rex/adapters.json` through the credential helpers below — and is removed by the
  dashboard change that follows. The Notion wizard, the feature toggles and the
  remaining viewer views are a separate change.
  
  What stayed, and why:
  
  - **`file-adapter.ts` and `folder-tree-store.ts`** — the local stores. Untouched.
  - **`src/core/sync.ts`** — not the sync engine despite the name. It is the item
    bookkeeping module (`stampModified`, `isModifiedSinceSync`,
    `ITEM_BOOKKEEPING_FIELDS`), and the folder-tree store, the bundle exporter and
    `rex analyze` all depend on it.
  - **Credential redaction and environment resolution**, moved at this step into
    `src/store/adapter-config.ts` as plain functions rather than registry methods,
    so that `routes-notion.ts` kept working. They did not survive the release:
    deleting that route left them without a caller, and a later change in this
    same release removes the module. See the entry for that change.
  - **`WorkItemLink` in the schema.** Items may still record a link to an external
    system; nothing in rex writes one now. Removing the field is a schema change,
    not an adapter removal.
  
  `createStore` keeps its adapter-name parameter and now throws for anything other
  than `"file"`. Callers across rex and hench pass the name explicitly, and a
  parameter that is silently ignored is worse than one that is checked — a caller
  asking for `"notion"` should hear that it is gone rather than quietly receive the
  local store.
  
  The redaction rule changed shape. It used to read each adapter's `configSchema`
  for an explicit `sensitive: true`; those schemas went with the adapters, so the
  key name is now the only signal and the rule had to widen to match it. A key
  whose name ends in `token`, `secret`, `password`, `passphrase`, `apikey` or
  `credential` is redacted — which newly covers `apiToken`, previously caught only
  by Jira's schema flag. The match is anchored at the end of the key rather than
  done as a substring, so `projectKey` is still stored in the clear: redacting it
  would write a `__redacted` marker over a value that was never a secret and then
  fail to resolve it from an environment variable nobody set.

- [#531](https://github.com/en-dash-consulting/n-dx/pull/531) [`d52dcd2`](https://github.com/en-dash-consulting/n-dx/commit/d52dcd20be39bb165bdfcb7d6f391bd7c07fd874) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Remove the documentation for the tracker adapters, `ndx sync`, `rex sync`, `rex
  adapter` and the `sync_with_remote` MCP tool, and drop `.rex/adapters.json` from
  the recommended `.gitignore` template.
  
  The code went in the two changes before this one. Documentation that outlives
  the feature it describes is worse than no documentation: a reader who finds
  `ndx config rex.adapter notion .` in a guide has no way to tell it is a fossil
  until they run it, and a command reference listing a command that no longer
  exists makes the whole reference untrustworthy. A work-tracker bridge ships
  later as its own package; when it does it gets its own documentation, written
  against the storage model that will actually exist rather than inherited from
  the adapters it replaces.
  
  Gone from the guides: the "Using `ndx sync` for team-backed PRDs" section of
  [Keeping Your PRD Alive](https://n-dx.dev/guide/change-management) along with
  its two Notion team workflows, conflict-resolution rules and the external-adapter
  branch of the maintenance checklist; the `ndx sync` row in the command
  reference; the `sync_with_remote` row in the MCP tool tables of the MCP guide,
  the rex package page and rex's own README; the `ndx sync` row and the
  `sync_with_remote` entry in `@n-dx/core`'s README, which is the package's npm
  page; and the `rex sync` / `rex adapter` examples from the rex CLI listing.
  Rex's README also now lists `claim_task` and `release_task`, so its stated tool
  count matches the eighteen tools the server registers.
  
  A new check in `tests/e2e/command-docs-parity.test.js` runs the existing parity
  rule in the other direction: every `ndx <command>` row in the repository README,
  the command guide and `@n-dx/core`'s README must name a command the registry
  knows. Before this, a removed command could stay documented indefinitely.
  
  **`change-management.md` was kept rather than deleted.** The task that
  scheduled this work called for the whole file. Four of its five sections —
  drift detection, the four-cycle maintenance loop, archive management and the
  recovery playbook — have nothing to do with trackers and nothing else documents
  them; the sync material was about 15% of the page. Deleting all of it to remove
  that 15% would have cost four sections of live guidance and broken the sidebar
  entry plus two inbound links for no gain. The tracker content was excised
  instead, which satisfies the same requirement.
  
  Three references to files that no longer exist were corrected while they were
  in reach: `rex/src/core/notion-map.ts` in the level-system reference,
  `routes-integrations.ts` and `routes-notion.ts` in the zone inventory, and the
  Notion and integrations sections of the Project view in the accessibility route
  table. The `/notion-config` and `/integrations` redirect aliases are still
  documented in the viewer architecture page, because those aliases still exist —
  they point at `/project` for 0.8.0 URL compatibility.
  
  `.rex/adapters.json` is gone from the recommended ignore template
  (`packages/core/assistant-assets/ndx.gitignore`) and from the three documented
  copies of it. Nothing produces the file any more. `ndx init` does not apply that
  template — users copy it by hand — so an existing project's `.gitignore` is
  untouched and keeps ignoring any `adapters.json` left over from an old setup. The repository's own `.gitignore` drops the entry in the same
  change, because `tests/unit/ndx-gitignore-template.test.js` requires the
  template and this repository to list identical `.rex/` entries.
  
  The dated audit tables in `docs/cli-ui-gap.md` keep their `ndx sync` row, with a
  note that the command was since removed. That table records what shipped on a
  given date; rewriting it would falsify the history it exists to preserve. The
  current-state inventories in the same file did drop the removed rows.

- [#503](https://github.com/en-dash-consulting/n-dx/pull/503) [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work --resolve=<value>` now resolves instead of starting a real run. Any value except `false` (which means no flag) resolves, in both core and hench.

- [#537](https://github.com/en-dash-consulting/n-dx/pull/537) [`9120c47`](https://github.com/en-dash-consulting/n-dx/commit/9120c47bfa4a4149f2a5143859e47d818b738c10) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The shared project guidance (and the generated `CLAUDE.md`) now documents the `run` argument of the rex MCP tools `add_item` and `edit_item`.

- [#546](https://github.com/en-dash-consulting/n-dx/pull/546) [`c88ffad`](https://github.com/en-dash-consulting/n-dx/commit/c88ffadeb92f385691f72cfb1356f77910da3d18) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Cut the test time of an `ndx work` run ([#539](https://github.com/en-dash-consulting/n-dx/issues/539)).
  
  - **Gate-only retry.** When a task's last run failed only at the test gate, with its work committed and its completion held, `ndx work --task=<id>` skips the agent, re-runs the gate and applies the held completion on green. A review that passed on the same commit is inherited. A second gate failure goes back to the agent. The read-only refusal also stands down when earlier attempts already committed the task's files, instead of re-spawning the agent cold.
  - **Flake absorption.** With `hench.testGate.rerunCommand`, an unattended run re-runs only the failed suites once; a pass counts and is recorded as `testGate.flakyRerun`.
  - **Scoped gate.** `hench.testGate.command` replaces the gate command and takes `{base}`, the run's start commit. `scripts/run-all-tests.mjs` gains suite labels, `affected <base>` and `--list`. Run records gain `testGate.base`, `suites`, `scopeFallback`, `firstAttempt`, `rerun` and `gateOnlyRetry`. Both keys are opt-in and appear in `ndx config` help and the dashboard config fields.
  - **Scoped checks.** The agent brief and the in-hench reviewer run scoped checks only, since the gate follows and CI runs everything.
  - **Interactive gate prompt.** A failed gate on an interactive run offers rerun/abort/skip again; it used to abort silently.

- [#530](https://github.com/en-dash-consulting/n-dx/pull/530) [`dd765fa`](https://github.com/en-dash-consulting/n-dx/commit/dd765faaf775e497a4a02ca6965aca70f5879933) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Share the architecture governance sections with every assistant. The zone
  fragility governance, gateway modules, spawn-versus-gateway and concurrency
  contract sections — including the PRD write invariant — lived only in
  `claude-addendum.md`, so `AGENTS.md` never carried them and Codex ran without
  the gateway rules. They now live in `project-guidance.md`; the addendum keeps
  only the pointers to Claude's per-directory `CLAUDE.md` files. A heading in the
  addendum that is not on the Claude-only allowlist now fails
  `tests/e2e/instruction-alignment.test.js`.

- [#619](https://github.com/en-dash-consulting/n-dx/pull/619) [`7692d2b`](https://github.com/en-dash-consulting/n-dx/commit/7692d2ba20dce2a04180b8fe49df8404e497d98c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The commit step in `/ndx-work`, `/ndx-capture`, `/ndx-plan`, `/ndx-reshape`, `/ndx-config` and `/ndx-adversarial-review` now stages only its own changes and works in linked worktrees. Each skill notes which paths are already dirty when it starts and stages and commits, by explicit path, only the paths that were not, so the user's in-progress work — staged or not — is no longer swept into the commit. Status is read with `core.quotepath=false`, so a file with a non-ASCII name is staged rather than aborting the step. Before its first write, each skill also checks whether it is about to change a path that was already dirty (for PRD writes, any dirty path under `.rex/prd_tree/`) and asks the user to commit or stash it first, so its commit holds the whole change. The commit message is written to `.ndx-commit-msg.txt` at the project root instead of `.git/NDX_COMMIT_MSG`, which failed with "not a directory" in a linked worktree, where `.git` is a file.

- [#535](https://github.com/en-dash-consulting/n-dx/pull/535) [`2f3033f`](https://github.com/en-dash-consulting/n-dx/commit/2f3033f88f529e8c370ed6cd66dacaaf3516d10d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx start --here` restarts this directory's own token-protected server when its PID file is gone, instead of starting a second dashboard beside it. The server is identified by its owner and command line; no probe sends the token.

- [#535](https://github.com/en-dash-consulting/n-dx/pull/535) [`e1f1b66`](https://github.com/en-dash-consulting/n-dx/commit/e1f1b660811704fcd3d73a1cd99a0d1080b0d0b8) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx start` no longer SIGKILLs a token-protected n-dx server on the requested port; it moves to the next free port, as it already did for the hub and peer dashboards. `ndx start --background` now waits until the server is listening (up to 30s, or until the server exits) instead of giving up after 5s and printing a URL that refused connections.

- [#589](https://github.com/en-dash-consulting/n-dx/pull/589) [`878ff2f`](https://github.com/en-dash-consulting/n-dx/commit/878ff2facb3cacb20f6727d0eca07d5a3e20f765) Thanks [@ryrykeith](https://github.com/ryrykeith)! - New `rex merge-state` git merge driver for the v2 trees' per-folder `state.yaml`: rows merge by item id, so children added or completed on parallel branches merge cleanly. A `metAt` both sides changed is recomputed from the node's spec hash, and a `status` both sides changed reads `completed` when the merged row records a completion; anything else that cannot be decided leaves conflict markers on that field. `ndx init` pins `<rex>/product/**/state.yaml` and `<rex>/changes/**/state.yaml` to `merge=rex-state` and registers the driver beside `rex-prd`.

- [#592](https://github.com/en-dash-consulting/n-dx/pull/592) [`cc9ce2c`](https://github.com/en-dash-consulting/n-dx/commit/cc9ce2c7b3df83ac6709bfaf38240ea23bff564b) Thanks [@endash-shal](https://github.com/endash-shal)! - Surface SDLC readiness through the CLI, `ndx`, MCP and the dashboard status.
  
  `analyze` now writes `readiness.json` beside `sdlc-profile.json` — the weighted
  score computed from the detected profile. Four surfaces read it:
  
  - `sourcevision readiness [--json]` prints the scorecard, with the evidence
    behind each dimension and the gap that would raise it.
  - `ndx readiness` delegates to it, forwarding `--json`.
  - `get_readiness` on the SourceVision MCP server returns the same artifact.
  - `GET /api/status` carries `sv.readiness` (`{ overall, analyzedAt }`), null
    rather than absent on an analysis that produced no readiness artifact.
  
  The CLI and MCP surfaces recompute from `sdlc-profile.json` rather than serving
  `readiness.json`, so a weight change shows up without a re-analysis; the
  persisted file is for readers that only want the headline. The scorecard is
  heuristic — it detects whether a practice exists and is wired up, not whether it
  is good — and is labelled as such on every surface that publishes it.

- [#618](https://github.com/en-dash-consulting/n-dx/pull/618) [`33eb557`](https://github.com/en-dash-consulting/n-dx/commit/33eb557571c1c3d0020a08e0d12318c34729600a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Turn `rex backfill-commit-attribution` into a read-only trailer coverage report.
  
  Schema v2 stores no `commits` on an item — a commit's SHA is not its identity, so a change's commits are computed from its `N-DX-Item` trailers on demand. That left the backfill writing state nothing reads. What survives is the question it was really answering: how much of history can be attributed at all, which is worth knowing before the trailer format is frozen.
  
  The command now reports, for every commit reachable from the default branch, whether its message carries an `N-DX-Item` or `N-DX-Status` trailer — grouped by author and by month, with totals. `--json` (or `--format=json`) prints the same report machine-readably, and `--ref=<branch>` reads another branch.
  
  It writes nothing: not under the rex directory, not the trailer cache `change-commits.ts` keeps, and it no longer loads the PRD at all.
  
  Two counts are reported rather than one, because they disagree and the gap matters. `covered` scans the whole message; `attributed` asks git's own trailer parser, which is what attribution actually reads — and git reads trailers only from a message's final paragraph. On this repository 67 of the 79 covered commits write the trailer outside it, so a single number would either call history covered that nothing can attribute, or hide that the trailer was written at all. Merge commits are counted separately for the same reason: they carry no trailer by construction.
  
  A git failure — an unknown ref, a shallow CI checkout — now fails the command with the cause named. The predecessor caught it and returned normally, which reported an unreadable log as success.

- [#565](https://github.com/en-dash-consulting/n-dx/pull/565) [`aef2f1f`](https://github.com/en-dash-consulting/n-dx/commit/aef2f1f454bfad3c2da1eef844ce83d680937245) Thanks [@ryrykeith](https://github.com/ryrykeith)! - v2 trees on a Windows CRLF checkout: the reader loads a CRLF file into the same model as its LF copy (bodies included), and the v2 writer and `state.yaml` writer leave a file alone when it differs only by CRLF. `ndx init` now pins `<rexDir>/**/*.yaml` (the v2 `state.yaml` files) to LF.

- [#602](https://github.com/en-dash-consulting/n-dx/pull/602) [`b671123`](https://github.com/en-dash-consulting/n-dx/commit/b6711238559f132c7f0f7099b525d08108cfc445) Thanks [@endash-shal](https://github.com/endash-shal)! - Child processes no longer open console windows on Windows. The shared `exec`
  wrapper defaults `windowsHide` to true, and the core CLI spawn shim, the vitest
  launcher and the e2e helpers set it, so a test suite or an agent run no longer
  flashes a console per spawn across the screen and steals keyboard focus.

- [#503](https://github.com/en-dash-consulting/n-dx/pull/503) [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx work --task=<id> --resolve [flags] <dir>` (`hench run --resolve`) prints one JSON object describing the run those flags would start, without starting it: the task, the workspace, every setting (vendor, model, provider, permission mode, review and review model, test gate, budgets, fresh, allow-dirty, reset-deferred) with the config key that supplied it, the per-run options with their flags, types and allowed values, the equivalent `ndx work` command, and each reason the run would refuse — task-not-found, not-actionable, claimed-elsewhere, tree-not-conformant, vendor-unset, vendor-cli-missing, provider-unsupported, model-vendor-mismatch, dirty-tree. It exits 0 when it reports refusals, and takes no claim, writes no PRD or git state and starts no vendor CLI. Resolution uses the run's own flag parsing and model chain, so the reported model is the one the run uses. `resolveTaskModel` now also returns the `source` key that supplied its model.
- Updated dependencies [[`ddd4e15`](https://github.com/en-dash-consulting/n-dx/commit/ddd4e1573f7a1e80c943ffa2875347b9f8b4717c), [`572d759`](https://github.com/en-dash-consulting/n-dx/commit/572d759e36c98f7f067e40fb1474f7154792a081), [`8eb093b`](https://github.com/en-dash-consulting/n-dx/commit/8eb093be6652abaeb840e585332eb33b2bf740b0), [`536e9a8`](https://github.com/en-dash-consulting/n-dx/commit/536e9a88647bbb57fe6379fd1b36d8b52e755467), [`ba473ac`](https://github.com/en-dash-consulting/n-dx/commit/ba473ac0bc0f73daf70827c9f05c93af1342eb1e), [`c47baa4`](https://github.com/en-dash-consulting/n-dx/commit/c47baa4a12f8428b755bfbf8008a89b2a5e4e589), [`28f38ab`](https://github.com/en-dash-consulting/n-dx/commit/28f38ab5a520f76ca551c30e544f796521d9cc60), [`f3694e7`](https://github.com/en-dash-consulting/n-dx/commit/f3694e7cab6d135f3e5bb791c01aa58232dab634), [`c1af698`](https://github.com/en-dash-consulting/n-dx/commit/c1af6987f02b0620edea263c4415fa1219b03d4e), [`d1ae043`](https://github.com/en-dash-consulting/n-dx/commit/d1ae043b127dcf49085e408a0c287d50b6cf2a10), [`153f6a2`](https://github.com/en-dash-consulting/n-dx/commit/153f6a2babfc936f39fd659a4a8e6686a826b5f8), [`1dfc0c7`](https://github.com/en-dash-consulting/n-dx/commit/1dfc0c7e7947ffa6054cb6ef9efc214805253a16), [`5399355`](https://github.com/en-dash-consulting/n-dx/commit/53993552706a40311b3caeef53f66be1944b40c0), [`73bab95`](https://github.com/en-dash-consulting/n-dx/commit/73bab9592b9ceda77239ad83b84b610c7db34f8e), [`d059e28`](https://github.com/en-dash-consulting/n-dx/commit/d059e284f7c9320e436884d96e3cc3467bc502b0), [`0df9e0f`](https://github.com/en-dash-consulting/n-dx/commit/0df9e0fcbb4cd85938301380f4a5a5968a470d5d), [`fa447e5`](https://github.com/en-dash-consulting/n-dx/commit/fa447e5fb97e4ed0311d1f9c2826600fed183bf9), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`97a67c5`](https://github.com/en-dash-consulting/n-dx/commit/97a67c52da8c5ea7aa800dc91b58fe06424d13a5), [`252829f`](https://github.com/en-dash-consulting/n-dx/commit/252829f03d3075b4d849b9bbb37ee2d8452512e8), [`b73b061`](https://github.com/en-dash-consulting/n-dx/commit/b73b06162cb210705583e6846f2349de8901c85d), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`cda2342`](https://github.com/en-dash-consulting/n-dx/commit/cda2342432db1fd6751c776339cdf68dc1fe2d70), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`f11785e`](https://github.com/en-dash-consulting/n-dx/commit/f11785ec333e3eb456a2f0b9e512e35dd280e955), [`7b1a885`](https://github.com/en-dash-consulting/n-dx/commit/7b1a885498582fa0cfaa58513105201568aec802), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`168b80c`](https://github.com/en-dash-consulting/n-dx/commit/168b80c1edfe45f408cedb75d6ca0efc2cbc8e29), [`153f6a2`](https://github.com/en-dash-consulting/n-dx/commit/153f6a2babfc936f39fd659a4a8e6686a826b5f8), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`5756add`](https://github.com/en-dash-consulting/n-dx/commit/5756addaec3304e7450a0ba487e881a33dca1e92), [`e1393f0`](https://github.com/en-dash-consulting/n-dx/commit/e1393f02ee074010e9678873ba2ff1f39181a0ec), [`dfb4a41`](https://github.com/en-dash-consulting/n-dx/commit/dfb4a41625498d4756cc99632d26541939b2e17a), [`eff0f79`](https://github.com/en-dash-consulting/n-dx/commit/eff0f79db748ee2ec71c27abbde166fdcfbfc722), [`cf19d5a`](https://github.com/en-dash-consulting/n-dx/commit/cf19d5a29ffa9ad4df8bb2befb2dd3f266785e05), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`b2b021a`](https://github.com/en-dash-consulting/n-dx/commit/b2b021a4394a868057f8f83e7bdc848c19c9144c), [`2028e7a`](https://github.com/en-dash-consulting/n-dx/commit/2028e7a2e298d88c9b9d66020cc380bbdce19b4c), [`f46b952`](https://github.com/en-dash-consulting/n-dx/commit/f46b95235daf551cd0cc7c13ae162204aff74527), [`1560be5`](https://github.com/en-dash-consulting/n-dx/commit/1560be5ad66314385a5daadbf8a3e9b0fad06d32), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`b03c3a7`](https://github.com/en-dash-consulting/n-dx/commit/b03c3a74508c601c2e71596d6fc565a70cc3feb6), [`e6941fc`](https://github.com/en-dash-consulting/n-dx/commit/e6941fc042beeb45fb9ef91c102b2639f5ce4a43), [`3cb924b`](https://github.com/en-dash-consulting/n-dx/commit/3cb924b648eb3076ac738b65caaff15a6f186c59), [`8bae238`](https://github.com/en-dash-consulting/n-dx/commit/8bae2381270ebcd2c419b4c8d8c90ffd87ac3047), [`b770844`](https://github.com/en-dash-consulting/n-dx/commit/b770844d0100ca48eedc07d7aacfcf149c2583ec), [`fccbbf3`](https://github.com/en-dash-consulting/n-dx/commit/fccbbf3366e7b4e04be7db7d744c2d026e7f783d), [`31c0647`](https://github.com/en-dash-consulting/n-dx/commit/31c0647830a5b33d965e661acc41911d84ec5673), [`1a39dd5`](https://github.com/en-dash-consulting/n-dx/commit/1a39dd59ebf8ad3338e28e7ce111c6f3c52bbd25), [`9c16798`](https://github.com/en-dash-consulting/n-dx/commit/9c167986b258634de6a91abe3221c477fab5d2b4), [`48eaa38`](https://github.com/en-dash-consulting/n-dx/commit/48eaa386916bdcaf8b208924716906793f903008), [`7e7ef56`](https://github.com/en-dash-consulting/n-dx/commit/7e7ef56662296000ad88f0a2d0bcf718e5a984ba), [`4910d78`](https://github.com/en-dash-consulting/n-dx/commit/4910d7843de364099da985ccbb1fb43ed733d516), [`e18a6f3`](https://github.com/en-dash-consulting/n-dx/commit/e18a6f3cb6663afb72d6eb0d32a6405e6694a8bf), [`cc560f2`](https://github.com/en-dash-consulting/n-dx/commit/cc560f2ab365814ee414a7be905414fbc2642e50), [`b2283bf`](https://github.com/en-dash-consulting/n-dx/commit/b2283bfe53cf8feca406edc167bb6e0baba89a53), [`f44e8cc`](https://github.com/en-dash-consulting/n-dx/commit/f44e8ccf028dc6488a7c84a5b128b0fe8bcb04ea), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`2873f95`](https://github.com/en-dash-consulting/n-dx/commit/2873f9529f5a72f43202b010515f9a81a4a4d079), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`3e4795b`](https://github.com/en-dash-consulting/n-dx/commit/3e4795b8fa35b2629c38d1bb46b0b3cc26851a44), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`3cb924b`](https://github.com/en-dash-consulting/n-dx/commit/3cb924b648eb3076ac738b65caaff15a6f186c59), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`3aa765d`](https://github.com/en-dash-consulting/n-dx/commit/3aa765d8c079e99d20ed7210d2aaee1c26530755), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`86751c5`](https://github.com/en-dash-consulting/n-dx/commit/86751c571f74bb04949e8b5cc1007eddf4ea1e21), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`fefc307`](https://github.com/en-dash-consulting/n-dx/commit/fefc3072a4a1f7a902a5f456fa4475faeebb5b71), [`5642744`](https://github.com/en-dash-consulting/n-dx/commit/5642744d20ed4509fc21b8a4828cb9c533b95290), [`3700d62`](https://github.com/en-dash-consulting/n-dx/commit/3700d62dc7a521353c813d5bab0776eef097bf07), [`3c8a8c1`](https://github.com/en-dash-consulting/n-dx/commit/3c8a8c17703fe347c353d578aa39ec25fa5ac539), [`f65e407`](https://github.com/en-dash-consulting/n-dx/commit/f65e407f4a4cec417865be9c40c3b58cf9040f99), [`d52dcd2`](https://github.com/en-dash-consulting/n-dx/commit/d52dcd20be39bb165bdfcb7d6f391bd7c07fd874), [`7009820`](https://github.com/en-dash-consulting/n-dx/commit/7009820fc4f80df48c03940161756ea7454c2260), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`5802bc2`](https://github.com/en-dash-consulting/n-dx/commit/5802bc221ecab89d6be697b65e90d6db8c138674), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`755fa10`](https://github.com/en-dash-consulting/n-dx/commit/755fa101c96eed3bf5638b4023055c4a96722276), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`ac9592e`](https://github.com/en-dash-consulting/n-dx/commit/ac9592eeb6bc361aed36ae106ceaa28d4d710b2d), [`b6c2324`](https://github.com/en-dash-consulting/n-dx/commit/b6c2324e6d597cecdb2b19523f0b2410561f4249), [`81a283a`](https://github.com/en-dash-consulting/n-dx/commit/81a283afe4f66520417fdf06b5008c985ec5c1a1), [`c3d5eb0`](https://github.com/en-dash-consulting/n-dx/commit/c3d5eb070761ab8054c6a78f444db4833c203914), [`cc10e8f`](https://github.com/en-dash-consulting/n-dx/commit/cc10e8f9de93dd0733358d4c57b7ff4c92737eca), [`0ec098a`](https://github.com/en-dash-consulting/n-dx/commit/0ec098ae8fe51a8f62a7a8e8400eba9e47971a1d), [`0845cde`](https://github.com/en-dash-consulting/n-dx/commit/0845cde144ff5365a24d0df7cbd48752870e9492), [`26a7883`](https://github.com/en-dash-consulting/n-dx/commit/26a7883836aae2d1a1bbea9f827d6675f9ee08bb), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`c88ffad`](https://github.com/en-dash-consulting/n-dx/commit/c88ffadeb92f385691f72cfb1356f77910da3d18), [`f042e50`](https://github.com/en-dash-consulting/n-dx/commit/f042e5007066f8f61062e92ef5abe267df945177), [`d254b19`](https://github.com/en-dash-consulting/n-dx/commit/d254b19f7074d487f59f052063fa0ca918079bd8), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`878ff2f`](https://github.com/en-dash-consulting/n-dx/commit/878ff2facb3cacb20f6727d0eca07d5a3e20f765), [`2543aa7`](https://github.com/en-dash-consulting/n-dx/commit/2543aa77b70af8133a28d8317cde4be32eb81739), [`0ec098a`](https://github.com/en-dash-consulting/n-dx/commit/0ec098ae8fe51a8f62a7a8e8400eba9e47971a1d), [`e188d87`](https://github.com/en-dash-consulting/n-dx/commit/e188d87cf3204ffa7f40bf5597ec78707a0564a0), [`cc9ce2c`](https://github.com/en-dash-consulting/n-dx/commit/cc9ce2c7b3df83ac6709bfaf38240ea23bff564b), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`dccc2dd`](https://github.com/en-dash-consulting/n-dx/commit/dccc2ddb0de70aacbd58e2eee270ee1a09504ac4), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`ce25794`](https://github.com/en-dash-consulting/n-dx/commit/ce2579434098c1994c73d91b1964f2b54b8f202f), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`33eb557`](https://github.com/en-dash-consulting/n-dx/commit/33eb557571c1c3d0020a08e0d12318c34729600a), [`6acceef`](https://github.com/en-dash-consulting/n-dx/commit/6acceef81a1d5a470dd37875245018103264d7de), [`43bfdc2`](https://github.com/en-dash-consulting/n-dx/commit/43bfdc2a54c741ce489f8773addad39fd6e91ebd), [`8f74ce5`](https://github.com/en-dash-consulting/n-dx/commit/8f74ce575d927ce8f2b945631b48e299512d8006), [`aec78fd`](https://github.com/en-dash-consulting/n-dx/commit/aec78fdbf418c367c13fc5ea27583ce8bfba39d5), [`966f42b`](https://github.com/en-dash-consulting/n-dx/commit/966f42bb67c4ed3427ffec328afcbd1c3520268a), [`b24dea0`](https://github.com/en-dash-consulting/n-dx/commit/b24dea028c2d8b623a9c87a25df5f5fd7a309476), [`e0085f3`](https://github.com/en-dash-consulting/n-dx/commit/e0085f37d3b81e6b25b2bc6416687c29e63a7115), [`8f4385a`](https://github.com/en-dash-consulting/n-dx/commit/8f4385ab8e82bdc66b6e3a44bdd8bb64e0fb7af7), [`ff18c5f`](https://github.com/en-dash-consulting/n-dx/commit/ff18c5f8c6edca19f7a8c4032f60b77bb7317afa), [`7f24f8a`](https://github.com/en-dash-consulting/n-dx/commit/7f24f8abfe6790df3a19bc00408f94782a44afcf), [`441efa9`](https://github.com/en-dash-consulting/n-dx/commit/441efa9b87a779d0b433688a72a3bde18a9ab753), [`4670500`](https://github.com/en-dash-consulting/n-dx/commit/46705002256ecb6445d01f297c69ab0d59beafb9), [`ab06a3c`](https://github.com/en-dash-consulting/n-dx/commit/ab06a3c767ad4a1904f738341852da3cfedf48b5), [`0eb2303`](https://github.com/en-dash-consulting/n-dx/commit/0eb2303255ac0d8d32a7050201859f4bbd3e4014), [`a7f4f2c`](https://github.com/en-dash-consulting/n-dx/commit/a7f4f2c86bc0048de1068b89fa4f31d5bc147305), [`22f46cd`](https://github.com/en-dash-consulting/n-dx/commit/22f46cd853c558acbee7603e6358808913c7de09), [`ff842c5`](https://github.com/en-dash-consulting/n-dx/commit/ff842c57c3095f49ed305a19709f7c071c6b5f55), [`0196dec`](https://github.com/en-dash-consulting/n-dx/commit/0196decec982928a3528e52d8165d6318cef818c), [`034fecb`](https://github.com/en-dash-consulting/n-dx/commit/034fecbb0c5bb282bf50c9c24724272b67130891), [`454b148`](https://github.com/en-dash-consulting/n-dx/commit/454b148804a7b0505674748a9b8f7d26b025b000), [`aef2f1f`](https://github.com/en-dash-consulting/n-dx/commit/aef2f1f454bfad3c2da1eef844ce83d680937245), [`3a6c2f6`](https://github.com/en-dash-consulting/n-dx/commit/3a6c2f678454d53664add2e2986878050bad0345), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`262b555`](https://github.com/en-dash-consulting/n-dx/commit/262b55551c883f0fbfbce28ff23c0acc6e479acf), [`dd1e933`](https://github.com/en-dash-consulting/n-dx/commit/dd1e933604ef70fe18e1eb1361a4fee93dbbc936), [`b671123`](https://github.com/en-dash-consulting/n-dx/commit/b6711238559f132c7f0f7099b525d08108cfc445), [`52bad34`](https://github.com/en-dash-consulting/n-dx/commit/52bad34c49badd68347133ebc02b8eda35efccc1), [`6187c2a`](https://github.com/en-dash-consulting/n-dx/commit/6187c2ad176f8c74d66dcdbc306ece63c3d08935), [`d39bdb3`](https://github.com/en-dash-consulting/n-dx/commit/d39bdb3521da39eaec5f96d92abb5a4e9f342e1c), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`5941241`](https://github.com/en-dash-consulting/n-dx/commit/594124123ada89c08571274f80b425e84d17b2dc)]:
  - @n-dx/rex@0.9.0
  - @n-dx/web@0.9.0
  - @n-dx/hench@0.9.0
  - @n-dx/sourcevision@0.9.0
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

- [#469](https://github.com/en-dash-consulting/n-dx/pull/469) [`aa0ca02`](https://github.com/en-dash-consulting/n-dx/commit/aa0ca024713788ec46248f12df84e7390c64e2c7) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx config claude.<field>` now writes `llm.claude.<field>` (printing a one-line
  deprecation note on stderr naming the key actually written), and every CLI read
  path — the single-key get, the whole-section get, `--json`, and
  `--test-connection` — resolves `llm.claude.<field>` over the legacy
  `claude.<field>` per field, via `resolveClaudeConfig` (`@n-dx/llm-client`).
  
  Before this, `ndx config claude.model` answered `Key "claude.model" not found.`
  right after setting it, `ndx config claude` and `ndx config --json` showed only
  the legacy section, and a project configured entirely under `llm.claude.*`
  could look unconfigured to these read paths. Existing `claude.*` values on disk
  are left in place — only where new writes land has changed.
  
  The hand-written `resolveClaudeSettings` duplicate in `packages/core/config.js`
  is gone; it now delegates to `resolveClaudeConfig`, loaded the same way
  `config.js` already loads other `@n-dx/llm-client` helpers (`await import(...)`
  — `config.js` may not statically import packages).

- [#508](https://github.com/en-dash-consulting/n-dx/pull/508) [`f91ae26`](https://github.com/en-dash-consulting/n-dx/commit/f91ae2627c35e322a064965e3a396b13cb0416c2) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Every `ndx` command now declares its effects — what it reads and writes, which phases call a model and roughly how often, what network it touches, and how long it takes. `ndx help --effects --format=json` prints the declarations, `GET /api/commands/manifest` attaches each one to its command unchanged (with the project's `layoutPaths` for expanding path tokens like `{rex}/prd_tree/`), and `docs/cli-ui-gap.md` gains a generated Command effects table (`node scripts/build-cli-ui-gap.mjs`).
  
  The preflight banner no longer promises "no model calls" for `ndx analyze --no-llm` or `ndx plan --fast`, neither of which turns the model off; each command now names the flags that actually do. The banner and run summary also name the right paths on a `.ndx/`-layout project.

- [#489](https://github.com/en-dash-consulting/n-dx/pull/489) [`05a8115`](https://github.com/en-dash-consulting/n-dx/commit/05a811560a19baf95e69bc19a8c906dad2b3fea9) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx start` now creates the per-user dashboard token at `<ndx home>/auth.token`, passes it to the hub, single-project and preview servers it starts, sends it on its own hub probes, and prints URLs and MCP registration commands that carry it. Loopback is shared by every account on a machine; the token is what tells this user's browser and CLI apart from another account's process. `--no-auth`, or `web.auth: false` in the project's config file, turns it off; a home directory that cannot be written degrades to a warning rather than refusing to start. Authentication is a property of the hub, not of the project that happened to start it: `ndx start` refuses to register with a hub whose mode does not match, naming `ndx hub stop`, rather than silently joining an unauthenticated one. `--open` opens the same tokenised URL it prints.

- [#439](https://github.com/en-dash-consulting/n-dx/pull/439) [`39c6d80`](https://github.com/en-dash-consulting/n-dx/commit/39c6d80441aba2c3dd71d94494b58bf42fc5a4a0) Thanks [@endash-shal](https://github.com/endash-shal)! - The per-user directory the hub keeps its registry, pid and config in is now `~/.ndx/`, resolved by `resolveNdxHome` alongside the project-layout resolver rather than spelled out at each site.
  
  Nothing moves on an existing machine: the lookup takes `$NDX_HOME`, then `$N_DX_HOME`, then `~/.ndx` if it exists, then `~/.n-dx` if it exists, and only a machine with neither starts on `~/.ndx`. A 0.7.x install keeps using `~/.n-dx` until it is migrated. An empty override is treated as unset.
  
  `ndx start` now passes the resolved directory to a hub it spawns as `$NDX_HOME`, and the hub reports a bad config key by naming the resolved file rather than a tilde path that may not be the one in force.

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

- [#445](https://github.com/en-dash-consulting/n-dx/pull/445) [`cceceb5`](https://github.com/en-dash-consulting/n-dx/commit/cceceb563ba1650f4e70b9cbe63eec9bbd954e4d) Thanks [@endash-shal](https://github.com/endash-shal)! - Add `ndx migrate-layout`, which moves an already-initialized project from the
  legacy layout (`.rex/`, `.hench/`, `.sourcevision/` and five loose `.n-dx*`
  files at the project root) onto the `.ndx/` container.
  
  Migrating is optional — every command reads either shape, and `ndx init`
  deliberately leaves an initialized project on the layout it has. This is how you
  move when you choose to.
  
  The result is renames plus two dotfiles. Each path moves on disk and both ends
  are staged, so `git log --follow` still reaches the history; `.gitignore` and
  `.gitattributes` are rewritten so their patterns name the new paths, because a
  `.rex/**` eol pin matches nothing once the PRD lives in `.ndx/rex/`. The move is
  then verified — every path arrived, and `rex validate` gives the same answer it
  gave before — and a failed check restores the project to the legacy layout
  without committing anything. Running it on a project already on `.ndx/` is a
  no-op.
  
  `--dry-run` prints the moves and changes nothing; `--no-commit` stages the
  migration and leaves the commit to you.
  
  Two details are load-bearing and worth stating. The move is a rename plus
  `git add -A` on both paths rather than `git mv`: git stores no rename records —
  `--follow` and the `R` status are diff-time similarity detection — so the commit
  is byte-identical, and `git mv <dir>` aborts the whole directory over any single
  tracked entry missing from the working tree, which is an ordinary mid-work state
  rather than a corrupt repository. That trade is only safe with the second
  detail: the command refuses to commit when anything under the migrated paths is
  uncommitted, so an in-progress PRD edit cannot be swept into a commit advertised
  as nothing but renames. `--no-commit` lifts that refusal.
  
  Nothing in the command names a directory. The move list and the pattern
  rewrites are both derived by resolving the same project root under both layout
  modes and pairing the fields, so a path added to the resolver joins the
  migration rather than being silently left behind at the root.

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

- [#442](https://github.com/en-dash-consulting/n-dx/pull/442) [`f958d86`](https://github.com/en-dash-consulting/n-dx/commit/f958d865e70b66761f7c619b2b471601cc5ebc50) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add `rex tree-diff` (`ndx tree-diff`) to compare two PRD trees.
  
  The diff is by item id over the flattened trees, into `added`, `changed`,
  `completed`, `moved` and `removed`, each entry carrying the item's ancestor
  chain so a bare id does not have to be looked up to be understood. Because
  it keys on the id, a reparented item is reported once as `moved` — with both
  its old and new chains — rather than twice as an unrelated removal and
  addition.
  
  With no flags it compares this checkout's working tree against the default
  branch, which answers "what has this branch done to the PRD". `--from=<ref>
  --to=<ref>` compares two commits, `--against=<dir>` compares two checkouts on
  disk (a worktree against its anchor), and `--json` prints the machine-readable
  form. Identical trees produce an empty diff. A ref from before the PRD tree
  existed reports `present: false` rather than reading as a tree-sized list of
  additions.
  
  The command is read-only: it takes no PRD lock and writes nothing, so it can
  be run while another command is writing the tree. Reading the tree at a ref
  materialises it into a temp directory through a single
  `git checkout` with `GIT_INDEX_FILE` pointed at a throwaway index, so the
  caller's index and working tree are untouched.
  
  The dashboard's Workspaces PRD delta now computes through the same
  `diffTrees` engine rather than its own copy of the id-indexing and
  field-comparison loop — its published payload is unchanged, but the CLI and
  the dashboard can no longer disagree about the same pair of trees.

- [#440](https://github.com/en-dash-consulting/n-dx/pull/440) [`2b144b8`](https://github.com/en-dash-consulting/n-dx/commit/2b144b897262afc597ab9e964febb6cd6c7d9f91) Thanks [@endash-shal](https://github.com/endash-shal)! - Show what `ndx analyze`, `ndx plan` and `ndx recommend` are about to do, and what they did
  
  Run interactively, these three now print a preflight banner before they start:
  what the command reads, what it writes (and which writes need `--accept`),
  which phases call a model and why, and roughly how long it takes. It pauses
  briefly so you can Ctrl-C, then prints a closing summary of the files written,
  the LLM calls and tokens, the cost, and the command to run next.
  
  `ndx recommend` is declared as making no model calls at all, because it groups
  SourceVision findings deterministically — knowing which commands are free is
  the point of the banner as much as knowing which are not.
  
  The banner is skipped under `--yes`, `--quiet` and `--format=json`, in CI, and
  whenever stdout is not a terminal — so autonomous `ndx work` runs and piped
  invocations are unaffected. Both the banner and the summary go to stderr, so
  `--format=json` stdout is byte-identical either way. `NDX_PREFLIGHT=always`
  forces the banner when piping; `NDX_PREFLIGHT_PAUSE_MS` sets the pause.
  
  Supporting changes:
  
  - `rex analyze` and `rex recommend` now run under the shared monotonic progress
    reporter from `@n-dx/llm-client`, and rex's spinner registers with it like
    sourcevision's already did — so a rate-limit retry raised inside an LLM call
    pauses the spinner and prints its own line instead of corrupting it.
  - Cost is recorded by the tool that spends it, never recomputed by a reader:
    `sv analyze` writes `lastAnalysis.llm.costUsd` to the manifest (additive,
    optional), priced per task class at the model that answered; `rex analyze`
    adds `costUsd` to its `analyze_token_usage` log entry. The orchestrator
    cannot import the price table, and a second copy of it would drift — so where
    no cost was recorded the summary says "not recorded" rather than guessing.

- [#425](https://github.com/en-dash-consulting/n-dx/pull/425) [`2e58d8e`](https://github.com/en-dash-consulting/n-dx/commit/2e58d8e16e09a630f7c867f0a0463610625102a5) Thanks [@endash-shal](https://github.com/endash-shal)! - Make the `ndx start --preview` document an editor. The mock-up now renders from `index.layout.json` beside it and writes changes back over `POST /__preview/layout`: drag sections, tabs and panels to reorder them, drop one onto the middle of a group to nest it inside (so sections can be grouped into named dropdowns), rename anything — a rename renders as "New name (previously Old name)" — and add, cut or restore items. Moves, additions and removals are marked in place and collected into a change list for reviewers. The layout file is the artifact: hand-edit it instead of dragging if you prefer, and review it as a diff.

- [#440](https://github.com/en-dash-consulting/n-dx/pull/440) [`2b144b8`](https://github.com/en-dash-consulting/n-dx/commit/2b144b897262afc597ab9e964febb6cd6c7d9f91) Thanks [@endash-shal](https://github.com/endash-shal)! - Report an unknown run cost as unknown, and scope the summary to the invocation
  
  `priceRunLedger` discarded `resolveModelPricing(...).known` and priced every
  bucket, so a local or unlisted model was charged at the fallback rates — which
  are `claude-sonnet-5`'s, a real catalogue entry, so the guess read as a
  measurement. `recordLLMCall` also folds a missing `tokenUsage` in as `0`, so a
  provider that reported no usage priced to exactly `0`. The manifest's `costUsd`
  is a single number with no room to say "partly", so one unknowable class now
  leaves the field off the run entirely; `formatCost` renders that as
  "not recorded".
  
  `collectRunSummary` read `manifest.lastAnalysis` unconditionally, but that is
  the last analysis the *project* ran, not the last one this command ran — and
  most commands never run SourceVision. An interactive `ndx recommend .` after an
  `ndx analyze .` therefore reported the analysis's calls, tokens and dollars as
  its own, and `plan --file` read the same stale figures. It is now scoped by the
  run's timestamp, the way the rex half already was.
  
  `analyze` also spawns `sv narrate` detached and returns before that child
  records a token, so the summary now says when a narrator this run queued is
  still going, rather than presenting an incomplete total as final.

- [#491](https://github.com/en-dash-consulting/n-dx/pull/491) [`161da3d`](https://github.com/en-dash-consulting/n-dx/commit/161da3d04bb668f80ffe1a52c3be880cdeafbab1) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx init` ends with a review of what the checkout shipped as execution config and what else came with it (PRD items, analysis, run records), and asks whether to trust it; unattended inits never trust automatically. New `ndx trust [status|accept|revoke] [dir]` command, delegating to `hench trust`.

- [#433](https://github.com/en-dash-consulting/n-dx/pull/433) [`083fa1c`](https://github.com/en-dash-consulting/n-dx/commit/083fa1c22ebdf7d86de03ecc7c59f437ae9d1bab) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add `rex log` / `ndx log` as a CLI route for `append_log`.
  
  `append_log` was reachable only as a rex MCP tool. Every `ndx work` run in a
  recent measured batch reported the same gap: the workflow's log step asks the
  agent to call it, but the rex MCP server was not connected to any of those
  sessions, and rex owns `execution-log.jsonl` under the write-access protocol,
  so hand-writing the file is not a substitute. Each run put the detail in its
  commit message instead.
  
  `rex log <event> [--item=<id>] [--detail="..."]` and the `append_log` MCP tool
  now build their entry through the same `appendExecutionLogEntry` and persist
  it via the same `PRDStore#appendLog`, so the two routes cannot diverge on
  shape, truncation (2,000 characters), or rotation (`execution-log.1.jsonl`
  past 1 MB). `ndx log` in `packages/core` spawns `rex log` — no rex import,
  same as every other delegated command.
  
  rex's default workflow and the `ndx-work` skill now name `ndx log` as the
  route when no rex MCP server is connected — the ordinary case for a
  `claude`/`codex` CLI-provider run.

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

- [#425](https://github.com/en-dash-consulting/n-dx/pull/425) [`2e58d8e`](https://github.com/en-dash-consulting/n-dx/commit/2e58d8e16e09a630f7c867f0a0463610625102a5) Thanks [@endash-shal](https://github.com/endash-shal)! - Add `ndx start --preview`: serves a hand-editable UI layout document (`packages/web/src/preview/index.html`) on port 3118 with live reload, for reshuffling dashboard sections before touching components. It runs no analysis, exposes no MCP endpoints and writes nothing under `.rex/` or `.sourcevision/`, keeps its own `.n-dx-preview.pid`/`.port` files, and relocates rather than killing a port occupant — so it is safe to run alongside a real `ndx start`. `--file=<path.html>` serves a different document.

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

- [#482](https://github.com/en-dash-consulting/n-dx/pull/482) [`29c576a`](https://github.com/en-dash-consulting/n-dx/commit/29c576a196ed033d77a35a2dd87952ca6f32902f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Dashboard: work settings, CLI timeouts and templates are now one Workflow settings page.
  
  The page (`/workflow`, in the settings list where the work settings were)
  renders on the shared settings frame: Save writes each changed part to its own
  endpoint, and a part whose write fails stays unsaved with its error shown.
  Templates still apply immediately; Apply and Save as template are disabled
  while the page has unsaved changes, and applying a template refreshes the work
  settings. Provider and model are no longer edited here — a link points to
  Robot Wrangler, which owns them. Templates are no longer a section of the Work
  stage.
  
  `/hench-config`, `/cli-timeouts` and `/hench-templates` redirect to
  `/workflow`. The `ndx config` help for `llm.local.timeoutMs` names the new page.
- Updated dependencies [[`0f927d1`](https://github.com/en-dash-consulting/n-dx/commit/0f927d1c8026fb17d997b2e6b83d017795f8898a), [`21e086d`](https://github.com/en-dash-consulting/n-dx/commit/21e086d6bade2453e179578ab3c5a102a1f445b6), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`f958d86`](https://github.com/en-dash-consulting/n-dx/commit/f958d865e70b66761f7c619b2b471601cc5ebc50), [`bc2cce2`](https://github.com/en-dash-consulting/n-dx/commit/bc2cce2abe82ba2b406f31731fa28bbdaa822dcb), [`0c2ccca`](https://github.com/en-dash-consulting/n-dx/commit/0c2ccca2b1ed9906c9abc89cdef54eb54f5253f5), [`cceceb5`](https://github.com/en-dash-consulting/n-dx/commit/cceceb563ba1650f4e70b9cbe63eec9bbd954e4d), [`d339e94`](https://github.com/en-dash-consulting/n-dx/commit/d339e94af0d2e1be02c66305bf5e473633d53e6d), [`083fa1c`](https://github.com/en-dash-consulting/n-dx/commit/083fa1c22ebdf7d86de03ecc7c59f437ae9d1bab), [`66705e6`](https://github.com/en-dash-consulting/n-dx/commit/66705e69a1d66651644ef9a5f5ff684669ebf2e9), [`0f927d1`](https://github.com/en-dash-consulting/n-dx/commit/0f927d1c8026fb17d997b2e6b83d017795f8898a), [`1bcd1e2`](https://github.com/en-dash-consulting/n-dx/commit/1bcd1e25c063cb34a6bba3615b55a7d25adc4fef), [`1bcd1e2`](https://github.com/en-dash-consulting/n-dx/commit/1bcd1e25c063cb34a6bba3615b55a7d25adc4fef), [`1bcd1e2`](https://github.com/en-dash-consulting/n-dx/commit/1bcd1e25c063cb34a6bba3615b55a7d25adc4fef), [`f91ae26`](https://github.com/en-dash-consulting/n-dx/commit/f91ae2627c35e322a064965e3a396b13cb0416c2), [`05a8115`](https://github.com/en-dash-consulting/n-dx/commit/05a811560a19baf95e69bc19a8c906dad2b3fea9), [`05a8115`](https://github.com/en-dash-consulting/n-dx/commit/05a811560a19baf95e69bc19a8c906dad2b3fea9), [`2e58d8e`](https://github.com/en-dash-consulting/n-dx/commit/2e58d8e16e09a630f7c867f0a0463610625102a5), [`aa0ca02`](https://github.com/en-dash-consulting/n-dx/commit/aa0ca024713788ec46248f12df84e7390c64e2c7), [`aa0ca02`](https://github.com/en-dash-consulting/n-dx/commit/aa0ca024713788ec46248f12df84e7390c64e2c7), [`39c6d80`](https://github.com/en-dash-consulting/n-dx/commit/39c6d80441aba2c3dd71d94494b58bf42fc5a4a0), [`f31ece3`](https://github.com/en-dash-consulting/n-dx/commit/f31ece3356eeb3450f62e3ffcebde43852c61bd6), [`ccad056`](https://github.com/en-dash-consulting/n-dx/commit/ccad05698ce562b0ae47b283a59854b299884f5c), [`66705e6`](https://github.com/en-dash-consulting/n-dx/commit/66705e69a1d66651644ef9a5f5ff684669ebf2e9), [`66705e6`](https://github.com/en-dash-consulting/n-dx/commit/66705e69a1d66651644ef9a5f5ff684669ebf2e9), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`25ad2a7`](https://github.com/en-dash-consulting/n-dx/commit/25ad2a75b26970c713d7d5d99f01210ce937eb55), [`fc1258a`](https://github.com/en-dash-consulting/n-dx/commit/fc1258ac0aeafb53d693da9e86358c2505f61888), [`fc1258a`](https://github.com/en-dash-consulting/n-dx/commit/fc1258ac0aeafb53d693da9e86358c2505f61888), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`0bca3ea`](https://github.com/en-dash-consulting/n-dx/commit/0bca3ea0f0336ec4f317504fb518320c6ac6856d), [`bc2cce2`](https://github.com/en-dash-consulting/n-dx/commit/bc2cce2abe82ba2b406f31731fa28bbdaa822dcb), [`d339e94`](https://github.com/en-dash-consulting/n-dx/commit/d339e94af0d2e1be02c66305bf5e473633d53e6d), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`bcebf59`](https://github.com/en-dash-consulting/n-dx/commit/bcebf590f2f957382402f78046e1b3cccd59fc89), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`29c576a`](https://github.com/en-dash-consulting/n-dx/commit/29c576a196ed033d77a35a2dd87952ca6f32902f), [`29c576a`](https://github.com/en-dash-consulting/n-dx/commit/29c576a196ed033d77a35a2dd87952ca6f32902f), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`39c6d80`](https://github.com/en-dash-consulting/n-dx/commit/39c6d80441aba2c3dd71d94494b58bf42fc5a4a0), [`d6a6c0c`](https://github.com/en-dash-consulting/n-dx/commit/d6a6c0c0d0f01674e58b8eddd9855909787b01fa), [`ccad056`](https://github.com/en-dash-consulting/n-dx/commit/ccad05698ce562b0ae47b283a59854b299884f5c), [`0e3623e`](https://github.com/en-dash-consulting/n-dx/commit/0e3623edbc25e417982a93db53aa7ae6b70fae2f), [`2b144b8`](https://github.com/en-dash-consulting/n-dx/commit/2b144b897262afc597ab9e964febb6cd6c7d9f91), [`2b144b8`](https://github.com/en-dash-consulting/n-dx/commit/2b144b897262afc597ab9e964febb6cd6c7d9f91), [`bcebf59`](https://github.com/en-dash-consulting/n-dx/commit/bcebf590f2f957382402f78046e1b3cccd59fc89), [`aa0ca02`](https://github.com/en-dash-consulting/n-dx/commit/aa0ca024713788ec46248f12df84e7390c64e2c7), [`1bcd1e2`](https://github.com/en-dash-consulting/n-dx/commit/1bcd1e25c063cb34a6bba3615b55a7d25adc4fef), [`cceceb5`](https://github.com/en-dash-consulting/n-dx/commit/cceceb563ba1650f4e70b9cbe63eec9bbd954e4d), [`f958d86`](https://github.com/en-dash-consulting/n-dx/commit/f958d865e70b66761f7c619b2b471601cc5ebc50), [`f958d86`](https://github.com/en-dash-consulting/n-dx/commit/f958d865e70b66761f7c619b2b471601cc5ebc50), [`f958d86`](https://github.com/en-dash-consulting/n-dx/commit/f958d865e70b66761f7c619b2b471601cc5ebc50), [`2b144b8`](https://github.com/en-dash-consulting/n-dx/commit/2b144b897262afc597ab9e964febb6cd6c7d9f91), [`2e58d8e`](https://github.com/en-dash-consulting/n-dx/commit/2e58d8e16e09a630f7c867f0a0463610625102a5), [`2e58d8e`](https://github.com/en-dash-consulting/n-dx/commit/2e58d8e16e09a630f7c867f0a0463610625102a5), [`2e58d8e`](https://github.com/en-dash-consulting/n-dx/commit/2e58d8e16e09a630f7c867f0a0463610625102a5), [`2e58d8e`](https://github.com/en-dash-consulting/n-dx/commit/2e58d8e16e09a630f7c867f0a0463610625102a5), [`2e58d8e`](https://github.com/en-dash-consulting/n-dx/commit/2e58d8e16e09a630f7c867f0a0463610625102a5), [`2e58d8e`](https://github.com/en-dash-consulting/n-dx/commit/2e58d8e16e09a630f7c867f0a0463610625102a5), [`2e58d8e`](https://github.com/en-dash-consulting/n-dx/commit/2e58d8e16e09a630f7c867f0a0463610625102a5), [`2e58d8e`](https://github.com/en-dash-consulting/n-dx/commit/2e58d8e16e09a630f7c867f0a0463610625102a5), [`29c576a`](https://github.com/en-dash-consulting/n-dx/commit/29c576a196ed033d77a35a2dd87952ca6f32902f), [`2b144b8`](https://github.com/en-dash-consulting/n-dx/commit/2b144b897262afc597ab9e964febb6cd6c7d9f91), [`0c362d7`](https://github.com/en-dash-consulting/n-dx/commit/0c362d78837139f79bef62aa08de01e2ea749abd), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`d3c2169`](https://github.com/en-dash-consulting/n-dx/commit/d3c21692f2a8f7582a114fc69fba1c88a7a0205e), [`d3c2169`](https://github.com/en-dash-consulting/n-dx/commit/d3c21692f2a8f7582a114fc69fba1c88a7a0205e), [`d3c2169`](https://github.com/en-dash-consulting/n-dx/commit/d3c21692f2a8f7582a114fc69fba1c88a7a0205e), [`bc2cce2`](https://github.com/en-dash-consulting/n-dx/commit/bc2cce2abe82ba2b406f31731fa28bbdaa822dcb), [`161da3d`](https://github.com/en-dash-consulting/n-dx/commit/161da3d04bb668f80ffe1a52c3be880cdeafbab1), [`161da3d`](https://github.com/en-dash-consulting/n-dx/commit/161da3d04bb668f80ffe1a52c3be880cdeafbab1), [`161da3d`](https://github.com/en-dash-consulting/n-dx/commit/161da3d04bb668f80ffe1a52c3be880cdeafbab1), [`161da3d`](https://github.com/en-dash-consulting/n-dx/commit/161da3d04bb668f80ffe1a52c3be880cdeafbab1), [`083fa1c`](https://github.com/en-dash-consulting/n-dx/commit/083fa1c22ebdf7d86de03ecc7c59f437ae9d1bab), [`f958d86`](https://github.com/en-dash-consulting/n-dx/commit/f958d865e70b66761f7c619b2b471601cc5ebc50), [`29c576a`](https://github.com/en-dash-consulting/n-dx/commit/29c576a196ed033d77a35a2dd87952ca6f32902f), [`29c576a`](https://github.com/en-dash-consulting/n-dx/commit/29c576a196ed033d77a35a2dd87952ca6f32902f), [`c3244ca`](https://github.com/en-dash-consulting/n-dx/commit/c3244cada1baa0347bf22563138baf98ee388c06), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`2b144b8`](https://github.com/en-dash-consulting/n-dx/commit/2b144b897262afc597ab9e964febb6cd6c7d9f91), [`43b75d8`](https://github.com/en-dash-consulting/n-dx/commit/43b75d82fcaab1bcbb1611b1faa763280bc8c2ab), [`0bca3ea`](https://github.com/en-dash-consulting/n-dx/commit/0bca3ea0f0336ec4f317504fb518320c6ac6856d), [`2e58d8e`](https://github.com/en-dash-consulting/n-dx/commit/2e58d8e16e09a630f7c867f0a0463610625102a5), [`25ad2a7`](https://github.com/en-dash-consulting/n-dx/commit/25ad2a75b26970c713d7d5d99f01210ce937eb55), [`29c576a`](https://github.com/en-dash-consulting/n-dx/commit/29c576a196ed033d77a35a2dd87952ca6f32902f), [`2e58d8e`](https://github.com/en-dash-consulting/n-dx/commit/2e58d8e16e09a630f7c867f0a0463610625102a5), [`03590e4`](https://github.com/en-dash-consulting/n-dx/commit/03590e4fa8069232774dce4e1d0fe460b969e530), [`bc2cce2`](https://github.com/en-dash-consulting/n-dx/commit/bc2cce2abe82ba2b406f31731fa28bbdaa822dcb), [`66705e6`](https://github.com/en-dash-consulting/n-dx/commit/66705e69a1d66651644ef9a5f5ff684669ebf2e9), [`d6a6c0c`](https://github.com/en-dash-consulting/n-dx/commit/d6a6c0c0d0f01674e58b8eddd9855909787b01fa), [`ccad056`](https://github.com/en-dash-consulting/n-dx/commit/ccad05698ce562b0ae47b283a59854b299884f5c), [`61ad331`](https://github.com/en-dash-consulting/n-dx/commit/61ad3313312e3e2dd5c2cccc0a4c21056fa50ebe), [`ccad056`](https://github.com/en-dash-consulting/n-dx/commit/ccad05698ce562b0ae47b283a59854b299884f5c), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`0bca3ea`](https://github.com/en-dash-consulting/n-dx/commit/0bca3ea0f0336ec4f317504fb518320c6ac6856d), [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918), [`cceceb5`](https://github.com/en-dash-consulting/n-dx/commit/cceceb563ba1650f4e70b9cbe63eec9bbd954e4d), [`29c576a`](https://github.com/en-dash-consulting/n-dx/commit/29c576a196ed033d77a35a2dd87952ca6f32902f)]:
  - @n-dx/rex@0.8.0
  - @n-dx/sourcevision@0.8.0
  - @n-dx/web@0.8.0
  - @n-dx/hench@0.8.0
  - @n-dx/llm-client@0.8.0

## 0.7.2

### Patch Changes

- Updated dependencies [[`b7f8559`](https://github.com/en-dash-consulting/n-dx/commit/b7f8559c1ef4f38d5df9f042a65094b4e4136013), [`fd7cd17`](https://github.com/en-dash-consulting/n-dx/commit/fd7cd175680673d9e79798bd69501731590ac53b), [`b7f8559`](https://github.com/en-dash-consulting/n-dx/commit/b7f8559c1ef4f38d5df9f042a65094b4e4136013)]:
  - @n-dx/hench@0.7.2
  - @n-dx/llm-client@0.7.2
  - @n-dx/rex@0.7.2
  - @n-dx/sourcevision@0.7.2
  - @n-dx/web@0.7.2

## 0.7.1

### Patch Changes

- [#390](https://github.com/en-dash-consulting/n-dx/pull/390) [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396) Thanks [@endash-shal](https://github.com/endash-shal)! - Check the sourcevision primer's fingerprint before trusting it, and seed hench orientation with it.
  
  `ndx work` preferred `.sourcevision/PRIMER.md` over CONTEXT.md whenever the file existed, with no freshness check — so a primer left behind by an earlier analysis was served to every task as current. It is now used only when the fingerprint it was stamped with matches the current `manifest.json`; a stale, unstamped, or empty primer falls back to CONTEXT.md.
  
  hench's orientation session now starts from that same primer instead of rediscovering the repo layout with an LLM, and asks the session to confirm and correct it rather than explore from zero. A primer that fails the fingerprint check is ignored, so orientation never inherits a stale description.
  
  hench's warm-parent session cache now keys on the same fingerprint as the primer check. Before, hench joined the manifest fields with a NUL byte where sourcevision used a space, so its `sourcevisionFingerprint` and sourcevision's `primerFingerprint` could never agree; `tests/integration/primer-fingerprint-contract.test.js` now holds the implementations in agreement. Existing `.hench/session-cache.json` entries re-orient after upgrading, and once more after the first analysis that stamps the primer's content fingerprint.

- [#405](https://github.com/en-dash-consulting/n-dx/pull/405) [`9369d40`](https://github.com/en-dash-consulting/n-dx/commit/9369d409ceec8e9fe3834adb5614a086cb2e6c23) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx claim` accepts its directory argument from outside the project
  
  `ndx claim list <dir>` and `ndx claim release <id> <dir>` checked for an
  initialized project in the *current* directory before forwarding to rex, so
  running them from outside the project — exactly what the completion-refusal
  hint suggests — failed the init check even though rex resolves the directory
  argument itself. The check now looks at the same directory rex will act on,
  mirroring rex's own subcommand-aware slicing (`list [dir]` and
  `release --all [dir]` take it second, `release <taskId> [dir]` third). A bare
  `ndx claim list` in an uninitialized directory still refuses as before.

- [#392](https://github.com/en-dash-consulting/n-dx/pull/392) [`ee16578`](https://github.com/en-dash-consulting/n-dx/commit/ee165780ecdc34ad0349ab7028875f04bff769e0) Thanks [@endash-shal](https://github.com/endash-shal)! - A refused completion no longer hands the task back to other worktrees, and claims can now be inspected and freed from the CLI.
  
  When the uncommitted-work gate refuses to mark a task complete, the run's cross-worktree claim is held instead of released: the work is real and it is in that worktree, so freeing the task invited a second worktree to redo it. A held claim records why it is held, survives its holder's exit (an ordinary claim dies with its pid), and does not expire — it ends only when someone deals with the work: `ndx claim release <id>`, `release --all` from the worktree that left the work, `release --force`, or a fresh claim from that worktree (a re-run there clears the hold). Another worktree passes the task over; `hench run` and the dashboard's Execute, asked for it explicitly, say the task is held, that the hold does not expire, and how to clear it, rather than "is being worked on". Ordinary claims keep their existing lease-and-pid liveness exactly as before.
  
  New `ndx claim` (`rex claim`): `list` shows every live claim with task title, worktree, holder liveness, state and expiry (a held claim reads `expires: never — held until released`); `release <taskId>` frees one — from whichever worktree the operator is standing in when the claim is held or its holder is dead — refusing while the holder is alive unless `--force`; `release --all` frees this worktree's held and dead-holder claims, keeping any a live run is still working unless `--force`. `--format=json` throughout.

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

- [#379](https://github.com/en-dash-consulting/n-dx/pull/379) [`be8bb61`](https://github.com/en-dash-consulting/n-dx/commit/be8bb61741d98a527c8c2e3d310a835981cf5400) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx start --open` no longer flashes a visible cmd.exe console window on Windows: the browser-opener spawn now passes `windowsHide`, matching the hub and background-server spawns.

- [#410](https://github.com/en-dash-consulting/n-dx/pull/410) [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4) Thanks [@dnaniel](https://github.com/dnaniel)! - A fragmented zone partition is no longer frozen. Before a previous partition is reused or used as the Louvain seed, sourcevision checks its health: one where at least 40% of zones hold two files or fewer is rebuilt from scratch, and in the borderline band Jev decides. The rebuild happens once per input fingerprint and needs no `sv reset`. Background narration no longer loses work: a new `analyze` stops a still-running narrator and queues what it had not finished. `ndx status` and the dashboard overview report pending or failed narration, and `ndx plan` waits for narration before `rex analyze`.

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

- [#403](https://github.com/en-dash-consulting/n-dx/pull/403) [`6bee073`](https://github.com/en-dash-consulting/n-dx/commit/6bee073fd946866760cced673afd9ac4fcaa0675) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx start` (and `ndx web`) now print how to stop the server as the last line
  of the success block: `Stop: ndx start stop .   (or 'ndx hub stop' for every
  project)` (`ndx web stop .` after `ndx web`). Previously the server ran through the hub daemon and returned
  immediately with no indication that Ctrl-C does nothing — the stop commands
  existed but were documented only under `--help`, which is read before the
  command, not after.

- [#381](https://github.com/en-dash-consulting/n-dx/pull/381) [`4407245`](https://github.com/en-dash-consulting/n-dx/commit/4407245b939afa8aced70fd85641cfe4f709594b) Thanks [@endash-shal](https://github.com/endash-shal)! - Release workflow creates git tags and GitHub releases again. Moved to `changesets/action@v2`, which reads the `CHANGESETS_OUTPUT` NDJSON that Changesets CLI v3 writes instead of scraping stdout for `New tag:` lines (which CLI v3 no longer prints — so 0.5.0 through 0.7.0 reached npm untagged while every run stayed green). A publish run now fails if the version it just published is on npm but its tags are missing from origin or its GitHub releases were not created, and `scripts/backfill-release-tags.mjs` recreates missing tags and releases from the CHANGELOGs.

- [#405](https://github.com/en-dash-consulting/n-dx/pull/405) [`9369d40`](https://github.com/en-dash-consulting/n-dx/commit/9369d409ceec8e9fe3834adb5614a086cb2e6c23) Thanks [@endash-shal](https://github.com/endash-shal)! - Make refusal recovery commands safe to paste into cmd.exe and PowerShell, not just POSIX shells. A path outside the shell-inert charset no longer rides inline with POSIX single-quoting (literal characters to cmd.exe — `&` still split the command, spaces still separated, and `%VAR%` expansion cannot be escaped interactively): the paths are written to `.hench/recovery/pathspec*.txt` and the suggested commands use `git … --pathspec-from-file`, so the copyable line contains no arbitrary text for any shell to expand or split. The POSIX-quoted form survives only as a fallback when the pathspec file cannot be written, now carrying an explicit "POSIX shells only" caveat. `.hench/recovery/` is declared a hench runtime artifact (gitignored by `hench init`, discounted by the gates) and added to the `ndx init` ignore template. Covered by execution tests that run the emitted commands through real cmd.exe, PowerShell, and sh against hostile filenames (spaces, `&`, `%`, `$`, backticks, embedded single quotes).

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
- Updated dependencies [[`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396), [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4), [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396), [`0415d3e`](https://github.com/en-dash-consulting/n-dx/commit/0415d3e2232787f9277de56c0e25e2c1b9959df6), [`0415d3e`](https://github.com/en-dash-consulting/n-dx/commit/0415d3e2232787f9277de56c0e25e2c1b9959df6), [`ee16578`](https://github.com/en-dash-consulting/n-dx/commit/ee165780ecdc34ad0349ab7028875f04bff769e0), [`7b5d253`](https://github.com/en-dash-consulting/n-dx/commit/7b5d253faec104a417505d4baa4aa3a7ec0348f1), [`7b5d253`](https://github.com/en-dash-consulting/n-dx/commit/7b5d253faec104a417505d4baa4aa3a7ec0348f1), [`a746332`](https://github.com/en-dash-consulting/n-dx/commit/a746332b35978c1023e65cf6530a295eccb02f8a), [`95fe231`](https://github.com/en-dash-consulting/n-dx/commit/95fe2311fafc93a7f6aaa76bcdf44b99ff9f03cb), [`92524ac`](https://github.com/en-dash-consulting/n-dx/commit/92524acfe7057a4ba8cdefdf74f8c88a7806a37b), [`92524ac`](https://github.com/en-dash-consulting/n-dx/commit/92524acfe7057a4ba8cdefdf74f8c88a7806a37b), [`fdb8376`](https://github.com/en-dash-consulting/n-dx/commit/fdb8376fa554f7ef92c65e3819def5dbbf74e933), [`6bee073`](https://github.com/en-dash-consulting/n-dx/commit/6bee073fd946866760cced673afd9ac4fcaa0675), [`bb4f829`](https://github.com/en-dash-consulting/n-dx/commit/bb4f829b0d676024fce715ee5da4db0ed2a429b5), [`8040ca0`](https://github.com/en-dash-consulting/n-dx/commit/8040ca0b8d04c21e4c8857fc95ccd5f54c327fd7), [`8040ca0`](https://github.com/en-dash-consulting/n-dx/commit/8040ca0b8d04c21e4c8857fc95ccd5f54c327fd7), [`8040ca0`](https://github.com/en-dash-consulting/n-dx/commit/8040ca0b8d04c21e4c8857fc95ccd5f54c327fd7), [`d50fce8`](https://github.com/en-dash-consulting/n-dx/commit/d50fce83b1ba7709b047cb41f998c3250dda0655), [`9369d40`](https://github.com/en-dash-consulting/n-dx/commit/9369d409ceec8e9fe3834adb5614a086cb2e6c23), [`9369d40`](https://github.com/en-dash-consulting/n-dx/commit/9369d409ceec8e9fe3834adb5614a086cb2e6c23), [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4), [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4), [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4), [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4), [`daef846`](https://github.com/en-dash-consulting/n-dx/commit/daef846d95ffbbd0ca3517e88139d1493dccf4f0), [`fdd864c`](https://github.com/en-dash-consulting/n-dx/commit/fdd864c4db245e5d69a0ae78534f07c0cc752c0e), [`9369d40`](https://github.com/en-dash-consulting/n-dx/commit/9369d409ceec8e9fe3834adb5614a086cb2e6c23), [`e70e787`](https://github.com/en-dash-consulting/n-dx/commit/e70e787b40ada9ecaf17069b7e4f11246ebb235f), [`e70e787`](https://github.com/en-dash-consulting/n-dx/commit/e70e787b40ada9ecaf17069b7e4f11246ebb235f), [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4), [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4), [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396), [`6bee073`](https://github.com/en-dash-consulting/n-dx/commit/6bee073fd946866760cced673afd9ac4fcaa0675), [`a136bbc`](https://github.com/en-dash-consulting/n-dx/commit/a136bbc4f21719624f96d98bb82420c8fce9b649), [`87c0af9`](https://github.com/en-dash-consulting/n-dx/commit/87c0af99fd7f9bdc4f563d74f323166307bb3e26), [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396), [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396), [`9369d40`](https://github.com/en-dash-consulting/n-dx/commit/9369d409ceec8e9fe3834adb5614a086cb2e6c23), [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396), [`5866f4e`](https://github.com/en-dash-consulting/n-dx/commit/5866f4eddf660fb4d254dd9a6e66e1fbc4aae7d7), [`95fe231`](https://github.com/en-dash-consulting/n-dx/commit/95fe2311fafc93a7f6aaa76bcdf44b99ff9f03cb), [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4), [`95fe231`](https://github.com/en-dash-consulting/n-dx/commit/95fe2311fafc93a7f6aaa76bcdf44b99ff9f03cb), [`a136bbc`](https://github.com/en-dash-consulting/n-dx/commit/a136bbc4f21719624f96d98bb82420c8fce9b649), [`a746332`](https://github.com/en-dash-consulting/n-dx/commit/a746332b35978c1023e65cf6530a295eccb02f8a), [`bb4f829`](https://github.com/en-dash-consulting/n-dx/commit/bb4f829b0d676024fce715ee5da4db0ed2a429b5), [`92524ac`](https://github.com/en-dash-consulting/n-dx/commit/92524acfe7057a4ba8cdefdf74f8c88a7806a37b), [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4), [`92524ac`](https://github.com/en-dash-consulting/n-dx/commit/92524acfe7057a4ba8cdefdf74f8c88a7806a37b), [`5866f4e`](https://github.com/en-dash-consulting/n-dx/commit/5866f4eddf660fb4d254dd9a6e66e1fbc4aae7d7), [`9369d40`](https://github.com/en-dash-consulting/n-dx/commit/9369d409ceec8e9fe3834adb5614a086cb2e6c23), [`9369d40`](https://github.com/en-dash-consulting/n-dx/commit/9369d409ceec8e9fe3834adb5614a086cb2e6c23), [`6bee073`](https://github.com/en-dash-consulting/n-dx/commit/6bee073fd946866760cced673afd9ac4fcaa0675), [`a136bbc`](https://github.com/en-dash-consulting/n-dx/commit/a136bbc4f21719624f96d98bb82420c8fce9b649), [`a136bbc`](https://github.com/en-dash-consulting/n-dx/commit/a136bbc4f21719624f96d98bb82420c8fce9b649), [`95fe231`](https://github.com/en-dash-consulting/n-dx/commit/95fe2311fafc93a7f6aaa76bcdf44b99ff9f03cb), [`5866f4e`](https://github.com/en-dash-consulting/n-dx/commit/5866f4eddf660fb4d254dd9a6e66e1fbc4aae7d7), [`5866f4e`](https://github.com/en-dash-consulting/n-dx/commit/5866f4eddf660fb4d254dd9a6e66e1fbc4aae7d7), [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396), [`737b396`](https://github.com/en-dash-consulting/n-dx/commit/737b39611b68c04dbfdebfb94933102483ee9417), [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396), [`8040ca0`](https://github.com/en-dash-consulting/n-dx/commit/8040ca0b8d04c21e4c8857fc95ccd5f54c327fd7), [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396), [`e70e787`](https://github.com/en-dash-consulting/n-dx/commit/e70e787b40ada9ecaf17069b7e4f11246ebb235f), [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4), [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4)]:
  - @n-dx/hench@0.7.1
  - @n-dx/sourcevision@0.7.1
  - @n-dx/web@0.7.1
  - @n-dx/rex@0.7.1
  - @n-dx/llm-client@0.7.1

## 0.7.0

### Minor Changes

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - New `ndx mcp <server> [dir]`: one MCP command that works whether or not the hub is running. When a hub is up and the repository is registered, it bridges stdio JSON-RPC frames to `/p/<id>/mcp/<server>` with `X-Ndx-Workspace` naming the worktree the editor was opened in, so one server per repository serves every editor, every worktree and the dashboard, and a tool call lands in the tree the editor is actually on. Otherwise it serves MCP in this process exactly as `ndx rex mcp .` always has — which is also what happens for an unregistered repository, outside a repository, or when the hub stops answering. The hub's port and project id come from the marker `ndx start` leaves in the directory, falling back to `~/.n-dx/config.json` and a registry lookup, so a hub started on a non-default port is still found. Diagnostics go to stderr only; stdout is the protocol.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx start` now registers the repository with the per-user hub by default and serves it at `http://localhost:3117/p/<id>/`; `--here` (or `web.mode: "here"`) gets the single-project server that owns the port. `ndx start stop` unregisters the worktree it runs in through the new `DELETE /api/hub/projects/:id/worktrees/:path` — the project keeps being served while another worktree is registered, and the last one unregisters the project and stops its server. A hub left with no projects exits, unless `hub.keepAlive` is set in `~/.n-dx/config.json`. `ndx start status` reports the hub (pid, port, uptime), the project (id, state, server pid and port, repository, registered worktrees) and the URL. New `ndx hub status` and `ndx hub stop` address the hub itself from any directory.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx start --hub` now writes `.n-dx-web.port` (the hub's port) and `.n-dx-web.pid` (`{ pid, port, startedAt, via: "hub", projectId }`) in the started directory, so `ndx refresh --live-server` keeps working unchanged: its reload signal reaches the hub, which forwards it to the project's own server. The reload body now carries `dir`; with several projects registered the hub matches it against each project's repository root and worktrees (deepest match wins), answering 409 without a directory and 404 for an unregistered one. `ndx start stop`, `ndx start status` and refresh's pre-flight recognise the hub marker and never stop the hub through it; `ndx start --here` over a marker takes the files over instead of killing the hub.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx start --hub` (or `web.mode: "hub"` in `.n-dx.json`) registers the repository with the per-user hub instead of starting a single-project server: it resolves the repository through `git worktree list` (main checkout as `repoRoot`, the started directory's checkout as the worktree), derives a stable project id from `.rex/config.json`'s `project` (hash-suffixed only on a clash with a different repository), starts the hub detached if `~/.n-dx/hub.pid` / `GET /api/hub/health` do not answer, registers via `POST /api/hub/projects`, and prints the `/p/<id>/` URL and MCP endpoints (`--open` opens the browser). `--here` forces today's single-project server, which remains the default until `stop`/`status` learn hub mode. `$N_DX_HOME` overrides `~/.n-dx`; `~/.n-dx/config.json` `hub.port` overrides 3117.

### Patch Changes

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - Write API keys to `.n-dx.local.json`, never to the shared `.n-dx.json`.
  
  `ndx config claude.api_key` (and `llm.claude/codex/google.api_key`) wrote the
  key into `.n-dx.json` — the file that carries zone pins, the vendor and the
  dashboard port, that the gitignore template calls safe to commit, and that
  `ndx init` never gitignores. Only `*.cli_path` was routed to the gitignored
  `.n-dx.local.json`; the help text itself said "stored in .n-dx.json — add to
  .gitignore". One `git add -A` put the key on the remote. The 0600 chmod on the
  file defends against other local users, not against git.
  
  `*.api_key` now joins `*.cli_path` in the local-only set. Every reader already
  merged the local layer over the shared one (core `config.js`, `@n-dx/llm-client`
  `loadClaudeConfig`/`loadLLMConfig`), so resolution is unchanged; the dashboard's
  `/api/ndx-config` auth-method detection was the one reader that looked at
  `.n-dx.json` alone and now merges too, so the footer keeps its ✓.
  
  For projects configured before this: every `ndx config` run warns on stderr
  when `.n-dx.json` holds an `api_key`, naming the key and the fix. Re-setting the
  key is the migration — it lands in the local file and the shared copy (and the
  legacy `claude.*` mirror of an `llm.claude.*` key) is removed. `ndx ci` gains a
  `config-secrets` step that fails when a git-tracked `.n-dx.json` contains an
  `api_key` and warns when an untracked one does.
  
  Found by the 2026-09-11 adversarial security review (finding A).

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - Fix eight defects found reviewing this branch: the hub's API now checks the
  browser origin before registering a project (registration spawns a process);
  the hub restates the forwarded `Origin` so dashboard mutations and WebSocket
  upgrades work through the proxy in hub mode; the anchor's frames go out
  untagged so the single-worktree dashboard updates live again;
  `X-Ndx-Workspace` outranks the `/w/<key>/` slot, so the Workspaces board acts
  on the worktree it names; `ndx start --here` relocates rather than SIGKILLing
  the hub; the rex MCP path writes task claims (`claim_task`, `release_task`, and
  on `in_progress`) instead of only reading them; workflow-template config
  overlays go through the same allowlist as every other config writer; and a
  malformed percent-escape in a URL no longer ends either server.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - Prove the child-lifecycle kill paths against real OS processes.
  
  Every kill path in `packages/core/child-lifecycle.js` was covered exclusively by
  `tests/unit/child-lifecycle.test.js`, which drives them through a fake
  ChildProcess and injected signallers and asserts *which strategy ran*. Replace
  any of those implementations with one that records the right signal and delivers
  nothing and the suite still passes — so the module whose one job is not leaking
  processes had no test proving it does not leak one. Two earlier items chose that
  scope deliberately; the accumulated result was a foundation nothing verified.
  
  `tests/integration/terminate-tree-liveness.test.js` now watches real pids stop
  answering `kill(pid, 0)`: `terminateTree` kills a detached child *and* its
  grandchild through the process group; the direct-child fallback kills a child
  leading no group; fixtures that install an empty SIGTERM handler prove the
  escalation delivers a real SIGKILL rather than merely reaching its second phase;
  and `terminateTreeByPid` kills a process, and a whole tree, addressed only by pid
  with no ChildProcess handle held anywhere in the test process — a short-lived
  launcher spawns the tree detached and exits, so it is reparented to init exactly
  like the background server whose pid `ndx start stop` reads out of a file. Each
  case was verified red against a no-op mutant of its own delivery site.
  
  The Windows `taskkill /T /F` path keeps its injected-argv assertions, and the
  module header now says why: libuv puts a node-spawns-node tree in a global job
  object that reaps it regardless, so a liveness assertion there would pass without
  proving a kill reached anyone. That header also records which test proves which
  path, so the next reviewer reads the coverage map instead of re-deriving it.
  
  No production behaviour changes. The real-process fixtures move to
  `tests/helpers/real-process-tree.js`, shared with the late-arrival suite that had
  its own copies.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx ci` now fails its config-secrets step when git is tracking `.n-dx.local.json`. That file holds every API key `ndx config` writes, and nothing protects it but the `.gitignore` entry — so trimming that line, negating it, or one `git add -f` put every vendor key on the remote while the step reported "no API keys in .n-dx.json" and passed. A tracked local file now fails on the fact of being tracked, whatever it holds, and the detail says to `git rm --cached` it, restore the ignore line and rotate any key it held. The step also no longer prints a tick above a failing run.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx export` no longer adds a git-tracked out-dir to `.gitignore`, and says what it decided either way. Exporting into a directory you commit on purpose — `--out-dir=docs/site` feeding your own Pages pipeline — used to append `docs/site/` to `.gitignore` with no output at all: the tracked files stayed tracked, but everything written there afterwards became invisible to `git status` and nothing said why. A tracked directory is now left alone with a notice, and an entry that is added is announced. `isGitTracked` moved to `gitignore.js`, beside the writer whose decision it governs.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx export` resolves the rex CLI from the installed package instead of spawning a bare `rex` from PATH. Without a globally linked binary the export failed at "pre-rendering PRD data" with `spawn rex ENOENT` before publishing any run record — in every clean install and in CI.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - Ship `gitignore.js` in the published `@n-dx/core` tarball.
  
  `cli.js` and `export.js` import `./gitignore.js` (the shared
  `ensureGitignoreEntry` helper), but the file was missing from `package.json`'s
  `files` array, so an installed `@n-dx/core` would fail to load those modules.
  Added it to `files`; `published-imports-resolved` now passes.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx work` prints one identity line before handing over to the agent: `ndx <version> · <cliPath> · <projectDir> · <branch>`. A run is the most expensive thing the CLI starts and the hardest to attribute afterwards — the run record says what happened but not which install produced it. The branch is read from the project directory, so it names the checkout the work lands on rather than the one n-dx runs from, and it is dropped outside a working tree. `--dry-run` prints it too; `--format=json`, `--quiet` and `-q` do not, since their output is parsed rather than read.

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Make the explicit dashboard-port relocation test deterministic under concurrent CI port allocation.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx export` now publishes run records through an allowlist, not a denylist.
  
  `sanitizeRunForExport` deleted five named fields (`toolCalls`, `events`,
  `error`, `diagnostics.promptSections`, `testGate.error`) and published
  everything else verbatim. Everything else included the raw test-runner output
  (`testGate.packages[].failureOutput`), post-run test output and error
  (`structuredSummary.postRunTests.output` / `.error`), the literal command lines
  the agent ran (`structuredSummary.commandsExecuted[].command`,
  `testsRun[].command`), dependency-audit and cleanup error text, and
  `diagnostics.notes[]`. The `runs.json` index was worse: it copied the whole
  `structuredSummary` plus `error`. A failing test that printed an env dump, or an
  agent `curl -H "Authorization: Bearer …"`, ended up in the static site while the
  deploy manifest said transcripts were excluded — and `--deploy=github --yes`
  force-pushed it.
  
  - `sanitizeRunForExport` copies only fields named in an explicit allowlist, so a
    free-text field added to `RunRecord` later is excluded by default rather than
    published by default. It keeps what the deployed viewer renders: identity,
    timestamps, status, turns, summary, model/vendor/weight/`ndxVersion`, token
    usage and per-turn totals, `structuredSummary.counts` and
    `fileChangesWithStatus`, diagnostic labels, the test-gate verdict, review
    counts.
  - A new `summarizeRunForExport` builds the `runs.json` entries, mirroring the
    live server's `toRunSummary`. It drops `error` (published only under
    `--include-transcripts`) and stamps `transcriptOmitted`, and it now carries
    `vendor`, `tokenDiagnosticStatus` and `invocationContext`, which the runs list
    renders and the export previously omitted.
  - `cliPath` (an absolute path on the operator's machine), `actor` (git name and
    email) and `host` are no longer published.
  - The deploy manifest and `ndx export --help` describe what is actually
    withheld, including that the record is allowlisted.
  - `tests/unit/export-sanitize.test.js` replaces every string leaf of a full
    run-record fixture with a sentinel naming its own path and asserts the exact
    set that survives, so a new leak fails without anyone remembering to deny it.
    `tests/e2e/cli-export.test.js` asserts on the bytes actually written to
    `api/hench/runs/<id>.json` and `api/hench/runs.json`.
  
  Found by the 2026-09-15 adversarial review of the September security fix branch.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx export` no longer publishes agent transcripts by default, and `--deploy=github` confirms before pushing.
  
  Every `.hench/runs/*.json` was copied verbatim into the static site —
  `toolCalls[].input/output`, `events`, `error` bodies — and `--deploy=github`
  force-pushed the result to `origin/n-dx-dashboard` with no prompt. A run that
  had `cat`'d a `.env` or printed `process.env` put that on the remote; the
  project's own discovery notes had already called this a blocker. The default
  out-dir `./ndx-export` sat inside the repo and was not gitignored either.
  
  - Exported run records are passed through `sanitizeRunForExport`, which drops
    `toolCalls`, `events`, `error`, `diagnostics.promptSections` and
    `testGate.error`, keeps summaries and token usage, and stamps
    `transcriptOmitted: true` so the static Task Audit view can say why the
    transcript is absent. `--include-transcripts` opts back in.
  - `--deploy=github` builds a manifest (remote, branch, run count, PRD item
    count, transcript inclusion) and asks before doing any work. Without a TTY
    it stops with exit 1 unless `--yes` is passed — nothing is written or pushed.
  - `ndx init` and `ndx export` both add `ndx-export/` to `.gitignore`; the
    shipped template carries it too. `ensureGitignoreEntry` moved to
    `packages/core/gitignore.js` so both callers share it.
  - The dashboard's `POST /api/commands/export` forwards `--yes` only when the
    body carries `confirmDeploy: true` (set by the viewer's confirmation step)
    and refuses a deploy request without it; `includeTranscripts: true` maps to
    `--include-transcripts`. The confirmation dialog now says what is published.
  
  Found by the 2026-09-11 adversarial security review (finding B).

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

- [#358](https://github.com/en-dash-consulting/n-dx/pull/358) [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d) Thanks [@endash-shal](https://github.com/endash-shal)! - Make the local (LM Studio) per-request timeout configurable via `llm.local.timeoutMs`
  
  Local completions were bounded by a hardcoded 5-minute abort in three places — the
  local API provider, hench's local tool loop, and the second-model verifier (60 s) —
  so a slow local model failed with `NDX_CLI_TIMEOUT` no matter what the CLI-timeout
  settings said. `cli.timeoutMs` / the "CLI Timeouts" page bound a whole command, not
  an individual HTTP request, so setting them to unlimited had no effect on this path.
  
  All three now read `llm.local.timeoutMs` (default 300000, `0` = no timeout), settable
  via `ndx config llm.local.timeoutMs <ms>` or the LLM Provider settings page. The
  timeout error message now names the key to change.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - Add `ndx which [dir]` — report which copy of n-dx is actually running.
  
  The package version is the same string in every checkout and every install, so `ndx --version` cannot distinguish a globally installed `ndx` from the worktree you are standing in. `ndx which` prints five fields instead: the version, the absolute path of the `cli.js` executing, the install kind (npm registry install, pnpm global link, or workspace checkout), the branch and short SHA of the install checkout when it is a git working tree, and the resolved project directory. `--json` emits the same record as one object, and `ndx --version --verbose` prints the identical report.
  
  Install kind distinguishes a globally linked checkout from one invoked directly by comparing `process.argv[1]` against the realpathed entry point — Node leaves the former as the symlink, so a global bin shim makes the two disagree. The command always exits 0: a missing `git`, or an install that is not a working tree, reports no git identity rather than failing.
  
  `which` is registered in `ndx --help`, has its own `ndx which --help` page, and appears in the dashboard's All Commands view under Setup — ungated, since identifying the CLI is most useful on a project that is not initialized yet.

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Make the detached process-tree regression fixture use the active Node executable,
  report shell launch errors, and clean up Windows fixture processes reliably.

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Make the detached process-tree test wait for server startup before diagnosing its shell-launched child.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - Surface the real grandchild launch failure in the detached process-tree test: the
  fixture's shell now carries its background job's exit status (`wait` with no
  operand always exits 0) and persists shell stderr, so a Node that the Windows
  shell cannot start is reported as the executable error rather than a readiness
  timeout. Fixture paths are absolute and `/`-separated, and the temp directory is
  removed even when a fixture process survives teardown.

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Prove cleanup-gated late child termination with real OS processes, including a
  detached POSIX process group and its grandchild.

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Reap child processes spawned after the cleanup gate has already run.
  
  `createChildProcessTracker`'s `cleanup()` terminated the children it knew about
  at the moment it was called, then the process exited. But terminating the
  in-flight child is precisely what unblocks whatever was awaiting it — so the
  caller promptly spawned the next one, and that child was adopted into a set
  nobody would drain again.
  
  `ndx ci` leaked one orphan per Ctrl-C this way: the gate SIGKILLed `sourcevision
  analyze`, `runCapture` resolved, `runCI` advanced to `sourcevision validate`, and
  the parent exited leaving that child reparented to PID 1. A sweep of one dev
  machine found 31 of them across seven worktrees, holding 431 MB, the oldest alive
  for over 11 hours — enough to push hench's memory monitor toward throttling later
  autonomous runs.
  
  `register()` now refuses to adopt a child once cleanup has started and SIGKILLs
  it instead — synchronously, and without the SIGTERM grace period, because the
  grace period is exactly the window in which the parent exits first. This was a
  production defect, not only a test-side leak; the test fix is the backstop.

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

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Stop an autonomous run that repeats the same tool call, and report its real counters while it runs (GH [#362](https://github.com/en-dash-consulting/n-dx/issues/362))
  
  A run could spend eighty minutes and sixteen million cache-read tokens repeating one cycle — relaunch the test suite, sleep, block on a background task whose process had died, re-read the same unchanged diff — and nothing caught it. `lastActivityAt` advances on every tool call and polling is a tool call, so the heartbeat monitor saw maximal activity, while the run record still said 0 turns and 0 tokens, so the dashboard drew it as idle.
  
  Both halves are fixed:
  
  - **Livelock detection.** Identical tool calls — same name, same arguments, and the same result where the provider exposes one — counted inside a sliding window, with any file-mutating call clearing the count. Six repeats with nothing written in between stops the run and names the repeated call. A fix loop that edits between two identical test runs is unaffected. Tunable via `hench.livelockThreshold` (0 disables).
  - **Truthful heartbeats.** The CLI loop's in-flight turn and token counters are now folded onto the run record on every heartbeat, so a running task is no longer reported as 0/0.

- [#370](https://github.com/en-dash-consulting/n-dx/pull/370) [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Tree-kill descendants of children registered after cleanup has begun on Windows.

- [#369](https://github.com/en-dash-consulting/n-dx/pull/369) [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3) Thanks [@endash-shal](https://github.com/endash-shal)! - Skill runs measure their token usage from a mark written by code, not a timestamp typed by the model. New `hench usage mark --task=<id>` snapshots the Claude Code session transcript's cumulative usage and position when a task starts (`hench usage marks` lists pending ones); `hench record --task=<id>` then claims exactly the difference between that snapshot and the transcript at record time, per token class, printing both positions and a fresh-work subtotal beside the cache-read total. `--startedAt` is now the run's start time only (defaulting to the mark's) and never selects usage; `--since` remains an explicit window; `--mark=<id>` consumes a mark taken under another name. Without a mark the record falls back to the session watermark and warns, naming the mark command. Every shipped skill that records a run now marks at its first step instead of noting the time.
- Updated dependencies [[`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`107e8c6`](https://github.com/en-dash-consulting/n-dx/commit/107e8c6a84cc9c23c41f9e6175e260b9dde07b8d), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`107e8c6`](https://github.com/en-dash-consulting/n-dx/commit/107e8c6a84cc9c23c41f9e6175e260b9dde07b8d), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d), [`6e44977`](https://github.com/en-dash-consulting/n-dx/commit/6e44977a9984998a11587194ab8ad25e38a53b59), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3)]:
  - @n-dx/web@0.7.0
  - @n-dx/hench@0.7.0
  - @n-dx/rex@0.7.0
  - @n-dx/llm-client@0.7.0
  - @n-dx/sourcevision@0.7.0

## 0.6.0

### Minor Changes

- [#361](https://github.com/en-dash-consulting/n-dx/pull/361) [`ab8dccd`](https://github.com/en-dash-consulting/n-dx/commit/ab8dccd9fadf527a84085f079b245dbdb2dc8ce2) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `.codex/config.toml` now uses cwd-relative stdio commands (`{"command":"n-dx","args":["rex","mcp","."]}`) instead of embedding this checkout's absolute `dist/cli/index.js` paths and project directory — matching the `.mcp.json` fix for Claude Code. Codex launches stdio servers with cwd at the project root, so both servers now start correctly from any worktree or teammate clone, and the registration survives the install moving or a dev-link toggle. The command name respects a configured `cli.name` in `.n-dx.json`.

- [#361](https://github.com/en-dash-consulting/n-dx/pull/361) [`ab8dccd`](https://github.com/en-dash-consulting/n-dx/commit/ab8dccd9fadf527a84085f079b245dbdb2dc8ce2) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx init` no longer registers Claude MCP servers via `claude mcp add --scope local` by default — it relies solely on the tracked, cwd-relative `.mcp.json` written alongside it. Pass `--mcp-scope=local` to restore the local-scope registration for setups that cannot rely on `.mcp.json` being picked up.
  
  Init also no longer calls `claude mcp remove --scope user` — user scope is global, and stripping it removed registrations that had nothing to do with the project being initialised. Stale local-scope entries from a prior run are still cleaned up, but only when the existing entry's own recorded arguments actually target the project being initialised.
  
  The init recap now reports where MCP registration landed — tracked `.mcp.json`, local scope, or skipped (no `claude` CLI found).

- [#361](https://github.com/en-dash-consulting/n-dx/pull/361) [`ab8dccd`](https://github.com/en-dash-consulting/n-dx/commit/ab8dccd9fadf527a84085f079b245dbdb2dc8ce2) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx init` now writes a tracked `.mcp.json` at the project root with cwd-relative stdio commands for rex and sourcevision (e.g. `{"command":"n-dx","args":["rex","mcp","."]}`), alongside the existing local-scope `claude mcp add` registration.
  
  Local scope is stored in `~/.claude.json` keyed by absolute project path, so worktrees and teammate clones got no MCP registration at all, and it broke whenever the install moved or a dev link toggled. `.mcp.json` is committed to the repo instead: every worktree and clone gets the same two entries, resolved relative to whatever directory Claude Code launches the stdio server from.
  
  Re-running `ndx init` merges into an existing `.mcp.json` rather than overwriting it — unrelated servers already present are left untouched. The command name respects a configured `cli.name` in `.n-dx.json` for projects that embed n-dx under another binary name.

### Patch Changes

- [#351](https://github.com/en-dash-consulting/n-dx/pull/351) [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e) Thanks [@endash-shal](https://github.com/endash-shal)! - Attribute SourceVision Ask token spend in the LLM Utilization view
  
  Every Ask call spent real tokens from a surface with no accounting path. Hench
  runs land in `.hench/runs/` and roll up per PRD item; rex and sourcevision
  report through their own artifacts. The dashboard's own spend reported nowhere,
  so the one view whose job is to report the bill was blind to its own.
  
  Each call is now appended to `.n-dx-web-usage.jsonl` with vendor, model, input,
  output, cache-creation and cache-read tokens, plus how the call ended. The
  utilization aggregation reads it as a fourth package bucket, `web`, rendered as
  "Dashboard" — its own colour, donut slice, filter option and command row, so it
  stays separable from hench run spend everywhere the view breaks down by
  package. Asks are not task-scoped, so the spend is a dashboard bucket rather
  than being attributed to whichever PRD item happened to be selected.
  
  Failed calls are recorded too, with the call counted and whatever the provider
  reported. A provider that finishes after the ask timed out appends its counts
  as a second, call-free record, so late tokens are neither lost nor
  double-counted as a second call. A call that never reached a provider (no
  analysis, unconstructible client) is deliberately not recorded — the ledger
  counts calls, not intentions.
  
  Cache tokens are now reported in this view rather than hidden, consistent with
  the hench/rex decision. The server had always counted and priced them
  (`estimateCost` charges cache writes at 1.25x input and reads at 0.1x), but the
  viewer's local copy of the wire shape omitted the fields and totalled only
  input + output — so "Total Tokens" disagreed with the "Est. Cost" beside it, and
  on a cache-heavy run most of the bill had no visible line. Cache write/read now
  appear as headline figures, as columns in the vendor-model and command tables,
  and as their own cost lines.
  
  The aggregation cache also fingerprints the ledger, so an answer's cost appears
  without waiting for an unrelated source to change.

- [#360](https://github.com/en-dash-consulting/n-dx/pull/360) [`94dc3bb`](https://github.com/en-dash-consulting/n-dx/commit/94dc3bb9b2e7e82b3d13e73059e43a78f69e30a9) Thanks [@ryrykeith](https://github.com/ryrykeith)! - fix(core): clamp findRelocationPort's near window to port 65535
  
  `findRelocationPort` scanned `requestedPort + 1` through
  `requestedPort + 83` without clamping to the maximum TCP port. For a
  requested port near the top of the range (e.g. `--port=65535` or
  `--port=65500`), the scan reached 65536 and beyond;
  `net.createConnection` throws `ERR_SOCKET_BAD_PORT` synchronously for a
  port outside 0–65535, which crashed `ndx start`'s relocation branch
  instead of relocating or falling back to 3117–3200.
  
  The near window's upper bound is now clamped to 65535. `isPortInUse` is
  also defensive: an out-of-range port is treated as "in use" rather than
  probed, so no future caller can reintroduce the same crash.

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

- [#361](https://github.com/en-dash-consulting/n-dx/pull/361) [`ab8dccd`](https://github.com/en-dash-consulting/n-dx/commit/ab8dccd9fadf527a84085f079b245dbdb2dc8ce2) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Rewrote the MCP registration docs (README, the shared `project-guidance.md`, and `docs/guide/mcp.md`) to describe the tracked `.mcp.json` stdio flow as the default: the one-time Claude Code approval prompt for project servers, the `npx -y @n-dx/core rex mcp .` alternative when `ndx` isn't on `PATH`, and `--mcp-scope=local` for the legacy per-machine registration. HTTP transport (`http://localhost:3117/mcp/rex`) is now documented plainly as safe for a single project only — it points at whichever project currently holds the port — until the multi-project hub (0.7.0) lands.

- [#357](https://github.com/en-dash-consulting/n-dx/pull/357) [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop `rex export` from writing an artifact that becomes the PRD backend.
  
  The in-tree guard rejected only paths inside `.rex/prd_tree/`, which is one
  directory short of the backends the store still falls back to:
  `FileStore.loadDocument` prefers `.rex/prd.md`, then `.rex/prd.json`, whenever
  the folder tree is absent.
  
  Two reachable outcomes, both of which the guard's own docblock claimed to
  prevent. `rex export --out=.rex/prd.json` passed: a bundle envelope carries
  `schema`, `title` and `items`, so it satisfies document validation and silently
  *becomes* the PRD on a checkout without the tree. And
  `rex export --format=narrative --out=.rex/prd.md` planted prose at the preferred
  legacy path, where the markdown parser then throws and blocks every rex command
  on that checkout.
  
  The guard now refuses anywhere inside `.rex/`, which is correct rather than
  merely wider: nothing is ever legitimately exported into the PRD storage
  directory. The bundle and narrative carve-outs in the project guidance are
  reworded to match what the code actually enforces.

- [#359](https://github.com/en-dash-consulting/n-dx/pull/359) [`2a3028b`](https://github.com/en-dash-consulting/n-dx/commit/2a3028b436d836839c148a85a71819cf00fd925d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - fix(core): kill only the process listening on a busy port, never a client
  
  `killPortOccupant` selected its victim with `lsof -ti tcp:<port>` and took the
  first pid. That query lists every process holding a socket on the port —
  CLIENTS included, not just the LISTEN socket — and lsof prints pids in
  ascending order, so any older local process with a live or CLOSE_WAIT
  connection to the dashboard ranked above the listener and was SIGKILLed in its
  place. Observed while writing `tests/e2e/cli-start-two-projects.test.js`: a
  vitest worker still holding a CLOSE_WAIT socket 50 ms after its last
  `/api/status` request was killed instead of the server, which reported as
  `Worker exited unexpectedly` with no assertion, no attribution, and four
  orphaned dashboards left behind. Outside tests the candidate victim is a
  browser tab, a `curl`, or another CLI connected to the dashboard.
  
  The POSIX query is now `lsof -t -sTCP:LISTEN -i tcp:<port>`, so a client socket
  is not a candidate. The win32 `netstat` branch already matched on `LISTENING`
  and is unchanged apart from collecting every match rather than the first.
  
  Whom-to-kill is now a separate, pure decision (`selectKillTarget`) with three
  refusals, each a case where killing would be a guess: nobody listening, this
  process among the listeners (the self-preservation guard, which every
  in-process test of the peer path depends on), and several listening pids —
  SO_REUSEPORT or a pre-fork server. That last case now fails loudly, naming the
  pids, rather than killing one at random; `ndx start` reports the port as
  uncleared and the operator still has `--port=N`.
  
  This is the whom-to-kill half of the peer-dashboard work. The `/api/status`
  probe decides *whether* to kill, and it cannot protect a client, because a
  client is not what `/api/status` describes.

- [#357](https://github.com/en-dash-consulting/n-dx/pull/357) [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002) Thanks [@endash-shal](https://github.com/endash-shal)! - Add a narrative PRD rendering: `ndx prd export --format=narrative`.
  
  The PRD can now be written out as prose Markdown for a stakeholder rather than
  as a transport bundle. Epics become sections with a stated goal and a
  rationale, features become described capabilities, and acceptance criteria
  become readable sentences under a "How we'll know it's done" heading.
  Dependencies read as sequencing prose — "This follows on from …" — instead of
  `blockedBy` id lists. The default format is unchanged: `rex export --out=…`
  still writes the JSON bundle.
  
  No internal vocabulary reaches the page. Item ids, folder slugs, and the raw
  status and priority values are all omitted by construction: every status and
  priority is mapped to a phrase chosen to be disjoint from the enum literal it
  replaces (`in_progress` reads as "Under way now", `high` as "Should-have"), so
  a single regex sweep for the literals is a real proof rather than a spot check.
  A uuid pasted into a description is resolved to the title it names — or
  dropped, along with the parentheses it leaves empty, when the title is already
  in the sentence or resolves to nothing.
  
  `--item=<id-or-slug>` narrows the document to one subtree, so a single
  initiative can be handed over without the rest of the PRD. It resolves an item
  id, an exact title, a folder path, or a directory name copied out of
  `.rex/prd_tree/` — including the `-{id6}` suffix, which is often the only part
  of a directory name that still matches after a slug-rule change. An ambiguous
  reference lists the candidates instead of guessing, and a valueless `--item` is
  an error rather than a silent whole-PRD render.
  
  Finished and deleted work is excluded by default. `--include-completed`
  restores finished items for a retrospective-style document; deleted items stay
  out regardless. A finished container that still holds unfinished children is
  kept as a section — heading and goal only, with no state or criteria — so its
  children do not lose the context they sit in.
  
  Narrative output is deliberately one-way and is documented as such in the
  command help, the READMEs, and the PRD-invariant carve-out. The JSON bundle
  remains the only round-trip surface; nothing parses a narrative document back.

- [#357](https://github.com/en-dash-consulting/n-dx/pull/357) [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002) Thanks [@endash-shal](https://github.com/endash-shal)! - Add a portable PRD bundle: `ndx prd export` / `ndx prd import`.
  
  A PRD can now be carried between machines as a single JSON file, without
  sharing the repo or configuring a remote adapter. `rex export --out=<path>`
  serializes the whole loaded document; `rex import-bundle --in=<path>` rebuilds
  `.rex/prd_tree/` from it. The orchestrator exposes both as an `ndx prd`
  subcommand group; `ndx export`, the static-dashboard exporter, is unchanged.
  
  Fidelity is the point — a round trip preserves item ids, hierarchy, level,
  status, priority, description, acceptance criteria, tags, `blockedBy` edges,
  source, and attribution metadata. Verified against a 1392-item PRD with no
  field, parent, or membership differences.
  
  The bundle carries the PRD `SCHEMA_VERSION`. Import gates on it more strictly
  than the store's read path does: a bundle from a newer rex (newer envelope
  version, newer schema minor, or a different major) is refused before anything
  is written, rather than imported partially. `isCompatibleSchema` keeps its
  forward-compatible behaviour for ordinary loads.
  
  Import has a defined collision policy instead of last-writer-wins. `--merge`
  (the default) is additive: local items keep their content and placement, new
  bundle items are grafted onto the matching parent, an id that already exists
  anywhere in the tree is reported rather than duplicated, and ids whose content
  differs are listed with the local copy kept. `--replace` discards the local
  tree and needs confirmation, or `--yes` when not on a terminal. The tree write
  runs inside `store.withTransaction`, so it holds the PRD lock across the whole
  read-modify-write and cannot lose a concurrent writer's items.
  
  The bundle is a transport artifact, not a PRD backend: writing one inside
  `.rex/prd_tree/` is refused in code, and the PRD invariant — the folder tree is
  the sole writable PRD surface — is documented with an explicit carve-out.
  
  The rex-side importer is named `import-bundle` because `rex import` is a
  long-standing alias for `rex analyze`.

- [#356](https://github.com/en-dash-consulting/n-dx/pull/356) [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop `prompt-census --write` stamping a commit the measurement did not come from.
  
  The census measures the working tree but stamped `.git/HEAD`, so a recording
  made from a dirty tree attributed its numbers to a commit that did not contain
  them. That is how the checked-in baseline came to name `3dda8b5b` while
  containing `JSON_OBJECT_ONLY`, a constant introduced by `0b57e2eb` — one of its
  own descendants. `--compare` then reported "(no surface changed)" across a range
  that had demonstrably changed a prompt, and the wrong SHA was published to the
  docs site.
  
  Note what would not have caught it: the token counts were right. Only the
  attribution was wrong, so no numbers-based check could have noticed.
  
  - `--write` now refuses a dirty tree, naming the reason. `--allow-dirty` records
    anyway and marks the stamp `<sha>-dirty` plus `dirty: true`, so an override
    can never be mistaken for a clean recording. The markdown header says so too.
  - Recordings carry a `contentHash` over the measured surfaces and skill bodies —
    provenance that needs no git and cannot disagree with its own contents.
  - `tests/e2e/prompt-census.test.js` fails when the repo no longer matches that
    hash, so a stale baseline cannot merge. Deliberately a content check rather
    than commit equality: recording dirties the baseline files, so committing them
    puts HEAD one ahead of the stamp and a SHA assertion would fail after every
    legitimate re-record.
  - The dirty check is whole-tree, so an unrelated edit blocks recording. It can
    report dirty when the measurement would have been faithful, but never clean
    when it would not — and a false clean is the bug being fixed.
  
  `scripts/prompt-census.mjs` joins the "Development scripts" entries in the
  ALLOWED set of `tests/e2e/architecture-policy.test.js`, since answering "does
  the tree match HEAD?" from `.git/` alone would mean reimplementing git's index
  and object store, and the mtime shortcut reports clean after a `touch`.
  
  The baseline is re-recorded from a clean tree in the following commit.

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

- [#356](https://github.com/en-dash-consulting/n-dx/pull/356) [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13) Thanks [@endash-shal](https://github.com/endash-shal)! - Pin `packages/core/assistant-assets/**/*.md` to LF, so a prompt's measured size
  does not depend on which OS checked the repo out.
  
  `.gitattributes` already pins `.claude/skills/**/*.md` — the copies `ndx init`
  generates — but not the sources those copies are written from. On a Windows
  checkout with `core.autocrlf=true` the sources came out CRLF, one extra byte per
  line, which inflated every shipped skill body: `ndx-adversarial-review` measured
  20,678 chars against the 20,512 recorded in
  `docs/analysis/prompt-token-baseline.md`.
  
  That failed `tests/e2e/prompt-census.test.js` with a 140-token drift no commit
  had caused, and the three skills living only in `.claude/skills/` measured
  exactly right — the pin was the difference. Because CI runs on LF it never saw
  it, so the guard was red on Windows and green in CI on the same commit.
  
  Re-recording the baseline would have been the wrong fix: it would stamp
  CRLF-inflated figures into the doc and flip the guard on the next platform
  switch. The tree is renormalized to LF instead, which leaves the index unchanged
  and stops a Windows publish shipping CRLF skill sources.

- [#356](https://github.com/en-dash-consulting/n-dx/pull/356) [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13) Thanks [@endash-shal](https://github.com/endash-shal)! - Add `scripts/prompt-census.mjs` and the checked-in prompt token baseline at
  `docs/analysis/prompt-token-baseline.md`. The census measures every LLM prompt
  surface across rex, sourcevision, hench, and core using llm-client's existing
  `budgetPreflight()` estimator, separates fixed prompt text from per-run context,
  and emits a before/after comparison against the recorded baseline.

- [#360](https://github.com/en-dash-consulting/n-dx/pull/360) [`94dc3bb`](https://github.com/en-dash-consulting/n-dx/commit/94dc3bb9b2e7e82b3d13e73059e43a78f69e30a9) Thanks [@ryrykeith](https://github.com/ryrykeith)! - fix(core): relocate near the requested port, not into 3117–3200
  
  `runWeb`'s peer-relocation branch called `findFreePortInRange(port)`, whose
  defaults scan 3117–3200 regardless of what `port` actually was — the
  requested port was used only as the value to skip. An operator who set
  `web.port` or passed `--port` to steer around an environment that blocks
  3117 (corporate proxy, another service) had that instruction silently
  overridden: their second project relocated straight back into 3117–3200,
  typically landing on 3117 itself.
  
  `findRelocationPort` now scans upward from the requested port first
  (`port + 1` through `port + 83`, the same width as the default range) and
  falls back to 3117–3200 only when that neighbourhood is full. For the
  default port (3117) the near window already covers 3118–3200 exactly, so
  behaviour there is unchanged.
  
  `tests/e2e/cli-start-two-projects.test.js` and
  `tests/unit/web-port-occupant.test.js` are updated to assert the new
  contract; the latter adds direct coverage of `findRelocationPort`'s window
  selection for a port outside the default range, the default port itself, and
  the fallback path.

- [#356](https://github.com/en-dash-consulting/n-dx/pull/356) [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13) Thanks [@endash-shal](https://github.com/endash-shal)! - Remove instructions that rex prompts already gave elsewhere in the same prompt,
  and resolve a task-size contradiction between them.
  
  `TASK_QUALITY_RULES` sized a task at "one focused session (1-4 hours)" while
  `PRD_SCHEMA` asked for `loe` in engineer-weeks, `CONSOLIDATION_INSTRUCTION` asked
  for 0.5–4 engineer-week tasks, and decomposition splits anything over
  `taskThresholdWeeks: 2`. Nine builders carried the hours figure; eight of those
  also carried a weeks figure. `buildAssessmentEnvelope` — the prompt that decides
  whether to split or merge a proposal — graded week-scale work against the same
  hour-scale bar, so it recommended `break_down` on correctly-sized tasks. Sizing
  is now stated in engineer-weeks everywhere.
  
  Deleted as duplicated within the prompt that contained them: the markdown-fence
  prohibition (already in `OUTPUT_INSTRUCTION`), the "tasks need a description and
  criteria" and "no vague titles" rules (already in `TASK_QUALITY_RULES`, and
  restated twice more in `consolidation-guard` and `decompose`), the existing-PRD
  duplicate rule (kept in `ANTI_PATTERNS`, which reaches every prompt that had
  both), and `AUTO_PLACEMENT_INSTRUCTION`'s restatement of what `existingId` does.
  No instruction was removed from a prompt that did not still state it.
  
  Measured with `scripts/prompt-census.mjs`: rex drops from 16,121 to 15,217
  per-call tokens and 7,473 to 7,195 unique, a monorepo total of -904 / -278. A new
  `prompt-non-redundancy.test.ts` suite pins each rule against reintroduction, and
  both prompt suites now share one fixture list so a new prompt cannot be covered
  by one and missed by the other.
  
  Also adds `.hench/session-cache.json` to the `ndx init` ignore template, matching
  this repo's own `.gitignore`.

- [#357](https://github.com/en-dash-consulting/n-dx/pull/357) [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002) Thanks [@endash-shal](https://github.com/endash-shal)! - Scope a PRD bundle to one item: `rex export --item=<id-or-slug> --out=<path.json>`
  (also `ndx prd export --item=…`).
  
  A single epic or feature can now be carried between machines without exporting
  the whole PRD. The scope is a closure rather than a filter, because a filtered
  subtree is not importable:
  
  - the requested item arrives with **every descendant** beneath it, so the
    fragment is a working subtree rather than a childless stub;
  - it arrives with the **transitive `blockedBy` closure**, so a task blocked by
    an item in a different epic brings that item along. Keeping the edge without
    the target would import a dangling dependency; dropping the edge would lose
    sequencing information;
  - it arrives with the **ancestor containers** of everything selected, so import
    reconstructs the subtree at its original depth instead of re-parenting it to
    the root. That applies to items the closure itself pulled in, so a blocker
    from another epic brings its own chain of containers.
  
  Blockers are carried without their own descendants — a blocker is needed as a
  dependency target, not as a body of work, and expanding it downward would make
  a scoped export unbounded in practice.
  
  The export summary counts the requested subtree and the closure's contribution
  separately ("2 requested items … closure pulled in 1 blocking item and 3
  ancestor containers"), because a closure can reach well past what was asked
  for and a scoped export that quietly grows to half the PRD should say so.
  `--format=json` reports the same breakdown under a `scope` key.
  
  Every `blockedBy` id in a scoped bundle resolves to an item in the same bundle.
  An edge whose target is missing from the source PRD — already broken before the
  export — is dropped rather than carried, and reported with the item that held
  it.
  
  `--item` resolves through the same resolver the narrative rendering uses, so a
  uuid and a folder slug name the same item and one flag keeps one meaning. An
  unknown or ambiguous reference fails before anything is written, so a mistyped
  slug never leaves a whole-PRD bundle named after the item it meant to scope to.

- [#356](https://github.com/en-dash-consulting/n-dx/pull/356) [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13) Thanks [@endash-shal](https://github.com/endash-shal)! - Give every workflow skill an explicit stopping condition, and stop exempting the
  repo-local skills from the portability guards.
  
  A skill without a stated ending does not fail loudly — it overruns. The agent
  finishes what was asked, still holds context and tools, and continues into
  whatever looks adjacent: fixing the defect it was only asked to report,
  committing files it was only asked to inspect. Twelve of the thirteen skills
  ended on their last action with nothing marking it as the last;
  `ndx-adversarial-review` was the only one that said where it stopped. Each skill
  now closes with a `## Done when` section naming both the terminating action and
  what is deliberately out of scope, enforced by `skill-termination.test.js`.
  
  `skill-portability.test.js` derived its skill list from the assistant-assets
  manifest, so `iso-map`, `triage` and `dev-link` — which exist only in
  `.claude/skills/` — were checked by none of its guards. The suite passed anyway,
  so the gap was invisible. Both suites now enumerate through
  `tests/helpers/all-skills.js`, which covers manifest and repo-local skills alike
  and derives the local set by subtraction, so a new skill of either kind is
  covered as soon as it appears. The three were already portable; the guard simply
  did not know they existed.
  
  The prompt census now measures skill bodies (`--json`, `--compare`, and a table
  in the recorded baseline). A skill body enters context whole on invocation, so
  its size is a per-invocation bill in the same way a builder's fixed text is a
  per-call one — and it was the one category of prompt text edited by hand most
  often with no number attached. Recorded at 16,990 tokens across 13 skills, of
  which `ndx-adversarial-review` is 5,167. Skill totals are reported separately
  from per-call totals, never summed: a skill run and an analyze call are
  different events.

- [#356](https://github.com/en-dash-consulting/n-dx/pull/356) [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13) Thanks [@endash-shal](https://github.com/endash-shal)! - Fix the skill-authoring reference telling authors to write the one commit step
  CI rejects, and pin the shipped-vs-source difference instead of arguing about it.
  
  `SKILLS.md` documented the required commit step as
  `git commit -m "$(cat <<'EOF' … EOF)"`. `skill-portability.test.js` forbids
  exactly that construction in skill bodies — heredocs and `$(...)` are POSIX-only,
  and Git Bash is not part of Windows, so the step fails on a stock PowerShell at
  the *last* action of a skill, after all the real work is done. Following the
  documentation produced a skill that failed CI, and nothing could notice because
  the guard only read skill bodies, never the reference they are written from. The
  reference now teaches the file-based form the skills already use
  (`git commit -F`), and the guard covers it.
  
  `.claude/skills/<name>/SKILL.md` is generated as YAML frontmatter followed by the
  canonical body verbatim, so its line count runs about six higher than
  `assistant-assets/skills/<name>.md`. That gap has been read as drift; it is not.
  It is now asserted rather than assumed: the generated body must be byte-identical
  to the canonical source, and the frontmatter may carry only `name`,
  `description`, and `argument-hint`.
  
  That check closes a real gap. `assistant-body-drift.test.js` compares the
  committed artifact against what the generator produces today, so the two always
  agree — including when the generator is what is wrong. A renderer that dropped or
  reordered a section would have kept every suite green while shipping a skill that
  no longer matched the file its authors edit.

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

- [#356](https://github.com/en-dash-consulting/n-dx/pull/356) [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13) Thanks [@endash-shal](https://github.com/endash-shal)! - State the enrichment output contract once instead of four times, and fix the
  copy that had already drifted.
  
  Four builders across `enrich-batch.ts` and `enrich-per-zone.ts` each spelled out
  the response format for themselves — the severity enumeration, the "respond with
  only JSON" instruction, and the later-pass "add only new insights" rule. Written
  out four times, they had diverged: `buildSingleZoneLaterPassEnvelope` asked for
  `"Respond with ONLY a JSON object:"` where the other three asked for
  `"...(no markdown, no explanation)"`, so one enrichment path never forbade
  markdown at all.
  
  That drift was survivable rather than harmless — `tryParseJSON` strips fences
  before parsing, so a fenced response was recovered — which is precisely why
  nothing caught it. It still spent output tokens on a path that had asked for
  none, on a prompt that runs once per zone.
  
  The contract now lives in `prompt-envelope.ts` as `JSON_OBJECT_ONLY`,
  `ONLY_NEW_INSIGHTS`, and `findingsContract(withCategory)`. The category clause is
  the one intended difference between batch and per-zone prompts — per-zone is the
  minimal fallback path and `classifyFinding` derives a category from the finding
  text when the model omits one — so that difference is asserted rather than left
  to be rediscovered as drift.
  
  sourcevision drops from 2,332 to 2,194 unique fixed tokens. Per-call is
  essentially unchanged: the emitted text is byte-identical for every batch prompt
  (the `prompt-text-identity` snapshots pass untouched), and the one deliberate
  change adds the missing no-markdown clause to the per-zone later pass.
  
  Also records why `buildReviewerPrompt` lives in `packages/core/`. The
  orchestration-tier rule is spawn-only, and it constrains *imports*, not string
  composition: `pair-programming.js` imports nothing but Node built-ins and its
  core siblings, then hands the prompt to a spawned CLI. Moving it into a package
  would force core to import it, which is the thing the rule actually forbids.

- [#359](https://github.com/en-dash-consulting/n-dx/pull/359) [`2a3028b`](https://github.com/en-dash-consulting/n-dx/commit/2a3028b436d836839c148a85a71819cf00fd925d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx start` asks who is on the port before killing it, and steps aside for another project's dashboard.
  
  The PID file `runWeb` consults lives inside the directory it was given, so a
  second project or worktree had no entry there. A busy 3117 therefore read as a
  stranger squatting on the port and `killPortOccupant` SIGKILLed it — including
  when the occupant was another project's working dashboard. The server's own
  fallback allocator (`findAvailablePort`, 3117–3200) never got a chance to run,
  because the orchestrator killed first.
  
  A busy port is now probed with a 1.5 s `GET /api/status` before anything is
  killed:
  
  - an n-dx dashboard reporting a **different** `projectDir` is left alone, and
    this invocation moves to the next free port in 3117–3200;
  - an n-dx dashboard reporting **this** directory is restarted as before — that
    is `ndx start`'s documented idempotency, reached here when the PID file is
    missing;
  - anything else, including a dashboard too old to report `projectDir`, keeps
    today's behaviour exactly. An inconclusive probe never widens the kill.
  
  `GET /api/status` gained a top-level `projectDir` so the probe has something to
  attribute the server by. Purely additive.

- [#359](https://github.com/en-dash-consulting/n-dx/pull/359) [`2a3028b`](https://github.com/en-dash-consulting/n-dx/commit/2a3028b436d836839c148a85a71819cf00fd925d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Fix `ndx start`'s port-occupant self/peer check so a symlinked project path
  (or, on Windows, a different drive-letter/casing spelling) is recognised as
  the same directory instead of a peer.
  
  `classifyPortOccupant` compared `resolve()`d paths, which normalises
  separators and `..` segments but does not resolve symlinks and does not
  case-fold. A directory reached through a symlink (e.g. `ndx start ~/work`
  where `~/work` links to the directory already serving 3117) therefore
  compared unequal to itself, was classified as a peer, and `runWeb` relocated
  to a second port instead of restarting — leaving two dashboards live against
  the same `.rex/prd_tree/`. Foreground `ndx start` never writes a PID file, so
  this comparison is the only thing guarding idempotent restart in that case.
  
  Both sides are now canonicalised with `realpathSync.native` (falling back to
  `resolve()` when the path no longer exists, so a deleted directory degrades
  to the old lexical comparison instead of throwing).

- [#351](https://github.com/en-dash-consulting/n-dx/pull/351) [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop the pre-run git gate counting the warm-parent session cache as operator work.
  
  `.hench/session-cache.json` is rewritten on every orientation, but it was absent from `HENCH_RUNTIME_GITIGNORE_ENTRIES` and from both ignore lists, so `git add -A` in the pre-run commit gate swept it into commits — and a later run then saw its own write as one uncommitted file and refused to start. It is now ignored, discounted by the gate, and written by `hench init`. The ignore template test additionally pins every declared runtime artifact to both ignore files, so the constant can no longer drift away from them.
- Updated dependencies [[`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`25d7aa6`](https://github.com/en-dash-consulting/n-dx/commit/25d7aa662c414e831fc41dbfc259db94782e0bda), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13), [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13), [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`ab8dccd`](https://github.com/en-dash-consulting/n-dx/commit/ab8dccd9fadf527a84085f079b245dbdb2dc8ce2), [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13), [`25d7aa6`](https://github.com/en-dash-consulting/n-dx/commit/25d7aa662c414e831fc41dbfc259db94782e0bda), [`94dc3bb`](https://github.com/en-dash-consulting/n-dx/commit/94dc3bb9b2e7e82b3d13e73059e43a78f69e30a9), [`94dc3bb`](https://github.com/en-dash-consulting/n-dx/commit/94dc3bb9b2e7e82b3d13e73059e43a78f69e30a9), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`2a3028b`](https://github.com/en-dash-consulting/n-dx/commit/2a3028b436d836839c148a85a71819cf00fd925d), [`2a3028b`](https://github.com/en-dash-consulting/n-dx/commit/2a3028b436d836839c148a85a71819cf00fd925d), [`72609db`](https://github.com/en-dash-consulting/n-dx/commit/72609db1c4572f94ef25a2178d5cac2c17e241dc), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`94dc3bb`](https://github.com/en-dash-consulting/n-dx/commit/94dc3bb9b2e7e82b3d13e73059e43a78f69e30a9), [`39bff34`](https://github.com/en-dash-consulting/n-dx/commit/39bff349a349b4cfc5bd96a4b6ec6fde925fb002), [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13), [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`94dc3bb`](https://github.com/en-dash-consulting/n-dx/commit/94dc3bb9b2e7e82b3d13e73059e43a78f69e30a9)]:
  - @n-dx/rex@0.6.0
  - @n-dx/llm-client@0.6.0
  - @n-dx/web@0.6.0
  - @n-dx/hench@0.6.0
  - @n-dx/sourcevision@0.6.0

## 0.5.2

### Patch Changes

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Add a distilled repo primer and prefer it over CONTEXT.md as agent startup
  context.
  
  `ndx work` pipes CONTEXT.md plus a PRD excerpt into every task spawn. Even
  capped, that document is written for breadth — zone metrics, findings, route
  tables, import summaries — while a task starting work needs where things live,
  how to build and test, and what the conventions are. It needs that on every
  task and every retry, which is what makes distilling it worth one LLM call.
  
  `sourcevision analyze` now writes `.sourcevision/PRIMER.md`, and the
  orchestrator reads it in preference to CONTEXT.md, falling back silently when
  absent. The distiller lives in sourcevision rather than beside the pipe it
  feeds: orchestration is only allowed to spawn CLIs, and sourcevision already
  owns artifact generation, content-hash caching, and the one `callClaude` choke
  point with task-class routing. A side benefit is that the primer is now an
  artifact any consumer can read.
  
  Everything about it fails soft. The primer is cached against the analysis
  fingerprint, so it is regenerated only when the repository is re-analysed.
  Generation is skipped entirely unless the analysis already made successful LLM
  calls — the vendor and auth-mode getters both fall back to defaults when
  nothing is configured, so consulting them would have this attempt a spawn in
  every environment without a model, including CI. Output shorter than 200 or
  longer than 12,000 characters is rejected rather than truncated, because a
  primer cut mid-sentence would be inherited by every task in the loop while a
  missing one simply falls back to CONTEXT.md.

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Add `.hench/reviews/` to the `ndx init` ignore template, and retire its stale
  `.rex/prd.json.lock` entry.
  
  The adversarial-review pass writes `.hench/reviews/<run-id>.json`, and hench's
  pre-run gate commits with `git add -A`, so a project that pasted the template
  into its `.gitignore` would commit machine-local review reports on the next
  run. The template also still named `.rex/prd.json.lock`, which `FileStore`
  stopped writing once both stores moved to `prdLockPath()` — now `.rex/*.lock`,
  which covers the folder-tree lock that is actually created.
  
  Nothing tested the template, which is how both entries drifted. It is now
  pinned against this repo's own `.gitignore`, so a runtime artifact added on one
  side and missed on the other fails a test instead of shipping.

- [#350](https://github.com/en-dash-consulting/n-dx/pull/350) [`3bd5f65`](https://github.com/en-dash-consulting/n-dx/commit/3bd5f65fe3c41f2f0ae93aac6333f7e0c9480fe8) Thanks [@dnaniel](https://github.com/dnaniel)! - The isometric map can now show the two things an import graph structurally cannot: injection seams and runtime infrastructure.
  
  **Injection seams.** A callback or event seam runs the opposite way at runtime from the import that static analysis sees, so the map used to draw an arrow that was backwards for the behaviour people care about. Seams declared under `sourcevision.isoMap.injectionSeams` in `.n-dx.json` are now drawn in the runtime control-flow direction, in a distinct colour, with a panel listing the injected callbacks and stating plainly that the relationship was declared rather than inferred. `from`/`to` accept a zone id, a file path or a directory prefix.
  
  **Runtime infrastructure.** Queues, buckets, caches and databases have no import signature at all. Terraform `resource` blocks are now scanned and classified, and anything IaC does not cover can be declared under `sourcevision.isoMap.infrastructure`. Both render as a trailing column, attributed to the zones whose source names them — weaker evidence than an import, and the panel says so. Resource types with no architectural meaning (IAM roles, security groups) are skipped, and names too short or too generic to match on are refused.
  
  A declaration that cannot be drawn — both ends inside one zone, or naming a file no zone owns — is reported in the page footer rather than silently dropped.

- [#350](https://github.com/en-dash-consulting/n-dx/pull/350) [`3bd5f65`](https://github.com/en-dash-consulting/n-dx/commit/3bd5f65fe3c41f2f0ae93aac6333f7e0c9480fe8) Thanks [@dnaniel](https://github.com/dnaniel)! - Iso map: one implementation, several gaps closed.
  
  The standalone skill script is now generated from `packages/sourcevision/src/export/` by `scripts/build-iso-skill.mjs` rather than hand-maintained, so the map has a single source of truth; `tests/e2e/iso-skill-drift.test.js` fails if the committed bundle goes stale, and also executes it. This removed a real divergence where the two copies disagreed on zone colours because one counted archetypes before mapping them to kinds and the other after — kinds are now resolved per file and counted once, which answers "what does this zone do" rather than "what is its most common file type".
  
  Also: the project scanner moved into the package (`iso-scan.ts`) and gained tsconfig `paths`, workspace-package and Go `go.mod` resolution, so a monorepo's own packages stop looking third-party; call-graph data, when present, adds per-edge runtime call counts with a Weight: imports/calls toggle and surfaces call-only edges as injected seams; output is reproducible (timestamps default to the HEAD commit time); key files link to source via the git remote; multi-layer edges route through corridors between rows instead of cutting through blocks; and the page gained a light theme, reduced-motion support, kind glyphs alongside colour, a skip link, and a tab order of one stop per zone instead of one per connector.
  
  New: `ndx iso`, `sourcevision iso --source=scan`, and `GET /api/iso-map` in the web dashboard.

- [#350](https://github.com/en-dash-consulting/n-dx/pull/350) [`3bd5f65`](https://github.com/en-dash-consulting/n-dx/commit/3bd5f65fe3c41f2f0ae93aac6333f7e0c9480fe8) Thanks [@dnaniel](https://github.com/dnaniel)! - New opt-in `sourcevision iso` command renders `.sourcevision/iso-map.html`: a standalone, dependency-free isometric map of the codebase. Each architectural zone becomes an extruded 3D block — footprint from file count, height from line count, colour from its dominant archetype — with import relationships drawn as connectors, click-to-inspect detail panels (metrics, insights, findings, key files, cross-zone edges), pan/zoom, and a legend that filters by kind. Never generated by `analyze`.

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Register MCP servers against the project being initialised, not the caller's
  working directory.
  
  `registerMcpServers` shelled out to `claude mcp remove` / `claude mcp add`
  without a `cwd`, so the child inherited whatever directory the shell was in.
  Local scope — the default for `claude mcp add` — is stored per-directory, so
  `cd ~/repoA && ndx init ~/repoB` stripped repoA's `rex` and `sourcevision`
  registrations and replaced them with entries pointing at repoB. Both the remove
  loop and the add now run with `cwd` set to the resolved project directory, and
  the add states `--scope local` explicitly rather than relying on the default.
  
  This surfaced as the E2E suite destroying developers' own registrations: an
  init test's temp directory ended up registered in `~/.claude.json` under the
  repo the suite was launched from, leaving two MCP servers pointed at a deleted
  path. Recovery for an already-clobbered config is documented in TESTING.md
  under "Family 5".

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Expose the task-routing config surface in `ndx config` and the dashboard.
  
  `ndx config` now validates `llm.tiers.<vendor>.<tier>`, `llm.routes.<class>`,
  `llm.effort.<class>`, and `llm.escalation.*`, and documents them in `--help`
  along with the fact that top-level `llm.model` is a standard-tier shorthand
  rather than a global override. The dashboard's LLM config route accepts the
  same keys, plus `llm.model` itself — writable via the CLI but previously absent
  from the route's allowlist, so the field with the highest precedence over the
  model actually used was invisible in the UI.
  
  Validation is deliberately asymmetric. Values are checked strictly, and so is
  the shape of a tier path: an unrecognized vendor or tier there is a typo, never
  a feature. Route and effort *class names* stay open, because glob keys
  (`prd.*`, `*`) are the documented routing design and this layer cannot see the
  task-class registry without importing across a tier boundary.
  
  Both surfaces also had to learn that task classes contain dots. Since config
  paths use dots as separators, `llm.routes.agent.execute` would otherwise write
  a nested `{agent: {execute}}` object — which the flat-map extractor in
  `loadLLMConfig` silently ignores, making the setting appear to work while
  changing nothing. Those two sections now treat everything after the section
  name as one literal key, on both the read and write paths.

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

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - List the known task classes in `ndx config --help`, and tell users when a
  route class looks mistyped.
  
  `llm.routes.<class>` and `llm.effort.<class>` accept any class name on
  purpose: glob keys (`prd.*`, `*`) are a routing feature, and a class added to
  the registry in a newer release has to keep working against an older CLI. The
  cost of that openness was silence — `ndx config llm.routes.agent.exceute heavy`
  was accepted, written, and matched nothing, so the user saw success and got the
  old model.
  
  Setting an unrecognized class now prints a note saying so, naming the closest
  known class when one is within an edit distance of three. Three catches the
  realistic typos — a transposition, a dropped or doubled character, a wrong
  suffix — without pointing `zone.enrich-scan` at `code.classify`; beyond it the
  note still appears and only the suggestion is withheld. It remains advisory in
  every case: the value is written, the exit status is unchanged, and globs and
  known classes stay silent.
  
  `ndx config --help` now lists all nineteen classes grouped by package with the
  tier each routes to by default, so the set is discoverable without reading
  source.
  
  The class list is duplicated from `@n-dx/llm-client`'s `DEFAULT_ROUTES` rather
  than imported, because orchestration-tier scripts must not import from
  packages — the same reason `LLM_VENDOR` is declared locally in that file. A
  new integration test fails when the copy drifts, checking not just the keys and
  tiers but that no known class is ever reported as unknown: that is the failure
  drift produces, and it hands the user advice that is exactly backwards.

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
- Updated dependencies [[`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`0c9c31d`](https://github.com/en-dash-consulting/n-dx/commit/0c9c31da941fc92ec6ce14e6ed2e3d6c3fcfecae), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`3bd5f65`](https://github.com/en-dash-consulting/n-dx/commit/3bd5f65fe3c41f2f0ae93aac6333f7e0c9480fe8), [`3bd5f65`](https://github.com/en-dash-consulting/n-dx/commit/3bd5f65fe3c41f2f0ae93aac6333f7e0c9480fe8), [`3bd5f65`](https://github.com/en-dash-consulting/n-dx/commit/3bd5f65fe3c41f2f0ae93aac6333f7e0c9480fe8), [`3bd5f65`](https://github.com/en-dash-consulting/n-dx/commit/3bd5f65fe3c41f2f0ae93aac6333f7e0c9480fe8), [`3bd5f65`](https://github.com/en-dash-consulting/n-dx/commit/3bd5f65fe3c41f2f0ae93aac6333f7e0c9480fe8), [`3bd5f65`](https://github.com/en-dash-consulting/n-dx/commit/3bd5f65fe3c41f2f0ae93aac6333f7e0c9480fe8), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`f0cf5d3`](https://github.com/en-dash-consulting/n-dx/commit/f0cf5d3bab556b80251a47206ad5fdc0ee587e93), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`f0cf5d3`](https://github.com/en-dash-consulting/n-dx/commit/f0cf5d3bab556b80251a47206ad5fdc0ee587e93), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`0c9c31d`](https://github.com/en-dash-consulting/n-dx/commit/0c9c31da941fc92ec6ce14e6ed2e3d6c3fcfecae), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec)]:
  - @n-dx/rex@0.5.2
  - @n-dx/web@0.5.2
  - @n-dx/hench@0.5.2
  - @n-dx/llm-client@0.5.2
  - @n-dx/sourcevision@0.5.2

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

- [#343](https://github.com/en-dash-consulting/n-dx/pull/343) [`e02a5fe`](https://github.com/en-dash-consulting/n-dx/commit/e02a5fee539a091a456a17994fa5e8d0ba491558) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx config <key>` no longer lets a same-named directory shadow the key at the pre-dispatch layer.
  
  The config handler already resolved the ambiguity correctly — a known config key beats a directory, because a key is an exact match against a closed set while a directory name is arbitrary — but the pre-dispatch resolver (`resolveExistingDir`, which decides where to read `.n-dx.json` and check initialization) still used disk existence alone. In a project containing a `hench/` subdirectory, `ndx config hench` read config from `./hench` (silently dropping command timeouts and experimental flags, since the missing `.n-dx.json` falls back to `{}`) and printed "Project setup incomplete" for a fully initialized project.
  
  `resolveExistingDir` now accepts a skip predicate and, for the `config` command, applies the handler's own exported `isConfigKey` tiebreaker — so both layers agree. `./hench` and `../hench` remain unambiguous ways to name the directory, and a trailing directory argument in `ndx config <key> <value> <dir>` still resolves.

- [#332](https://github.com/en-dash-consulting/n-dx/pull/332) [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop a directory from shadowing a config key in `ndx config`
  
  `n-dx config [dir]` and `n-dx config <key>` occupy the same positional slot, and
  the tie was broken by asking the filesystem: if the argument named something that
  existed, it became the directory. In a project that happened to contain a
  subdirectory named after a config section, that silently discarded the key —
  `ndx config hench` in a project with a `hench/` directory read the config of
  `./hench`, found none, and reported a fully-initialized project as uninitialized.
  
  A known key now wins, because a key is an exact match against a closed set
  (`PROJECT_SECTIONS`, the package names, and `language`) while a directory name is
  arbitrary. `./hench` and `../hench` still unambiguously mean the directory: their
  first dot sits at index 0, so the root segment is empty and never matches a
  section. A positional that is not a known key is resolved as a directory exactly
  as before, so `ndx config ./some/project` is unaffected.

- [#339](https://github.com/en-dash-consulting/n-dx/pull/339) [`a1ab6cc`](https://github.com/en-dash-consulting/n-dx/commit/a1ab6cc90d5ae171fddcc623c670a1e1c0df2a12) Thanks [@endash-shal](https://github.com/endash-shal)! - Correct stale zone-governance documentation and stop leaking n-dx internals into generated instruction files
  
  The zone fragility tables named six zones that no longer exist under those IDs
  (`web-shared`, `crash`, `viewer-ui-hub`, `prd-fix-command`, `chunked-review`,
  `hench-agent`) with metrics that no longer match any analysis. Because
  `CLAUDE.md` is generated from `assistant-assets/`, those n-dx-specific zone
  names and numbers also shipped into every `ndx init` target.
  
  The generated surfaces now carry only the threshold rule plus instructions to
  read live values; n-dx's own measured inventory moved to `ZONES.md`, which is
  repo-internal and not templated downstream.

- [#339](https://github.com/en-dash-consulting/n-dx/pull/339) [`a1ab6cc`](https://github.com/en-dash-consulting/n-dx/commit/a1ab6cc90d5ae171fddcc623c670a1e1c0df2a12) Thanks [@endash-shal](https://github.com/endash-shal)! - Add Gemini support to the dashboard LLM Provider view, and complete the documentation cleanup
  
  The dashboard offered claude / codex / local only, so a project configured with
  `llm.vendor google` could not see or edit its model settings there and
  `llm.google.*` was absent from the config API response. Gemini is now a
  first-class vendor in that view.
  
  Also completes the outstanding documentation findings: removes the removed
  `prd.md` + `prd.json` dual-write architecture from the rex README (including an
  unreplaced `![img_here](img_here)` placeholder that shipped to npm), corrects
  the Node floor to match `engines: >=22`, completes the command references, and
  deletes or archives superseded docs.

- [#343](https://github.com/en-dash-consulting/n-dx/pull/343) [`e02a5fe`](https://github.com/en-dash-consulting/n-dx/commit/e02a5fee539a091a456a17994fa5e8d0ba491558) Thanks [@endash-shal](https://github.com/endash-shal)! - The skill bodies' POSIX timestamp example works on BSD date now.
  
  Every recording skill's first step named `date -Is` as the POSIX example — GNU-only. On macOS (BSD date), the platform this project is primarily developed on, it exits 1 with `invalid argument 's' for -I`. All 18 skill-body copies now prescribe `date -Iseconds`, valid on both GNU and BSD date, and `tests/e2e/skill-run-recording.test.js` rejects the bare form so it cannot return (with the lookahead that keeps `date -Iseconds` itself legal).

- [#332](https://github.com/en-dash-consulting/n-dx/pull/332) [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce) Thanks [@endash-shal](https://github.com/endash-shal)! - Document what the assisted-run token capture added, and the flake family it exposed.
  
  `.hench/usage-cursors/` now appears in the key-files table (`project-guidance.md`, so both `CLAUDE.md` and `AGENTS.md` carry it) and in the gitignore guide's copy-paste block and per-path table — it is machine- and session-local, and committing one collides between machines and puts a session id in history.
  
  The skills guide gains a shared section on what every state-mutating skill does at the end. The per-skill step lists are summaries that omit the commit step, so adding a lone "record the run" step to each would have implied they were exhaustive; the shared note covers both, including why planning-style skills record against `skill:<name>` and land in `get_token_usage`'s `orphans` bucket.
  
  TESTING.md gains **Family 4 — Ambient environment leaking into the suite**, which is the pattern behind three separate defects rather than one: `FORCE_COLOR` (24 failures across 8 files), whether `sh` resolves on PATH (21 failures across 5 files **plus 5 vacuous passes**), and `CLAUDE_CODE_SESSION_ID` (the suite reading a live, growing transcript). CI set none of them, so all three were green in CI and red only for humans. The rules record the setupFile mechanism, why a genuine environment dependency gets guarded rather than removed, and that an ambient dependency which breaks assertions usually also satisfies some for the wrong reason — so an audit should look for the vacuous passes too. The section intro said "Two failure families" while three were documented below it.

- [#332](https://github.com/en-dash-consulting/n-dx/pull/332) [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce) Thanks [@endash-shal](https://github.com/endash-shal)! - Attribute every commit n-dx creates.
  
  Three commit sources omitted the `Co-Authored-By: En Dash's n-dx <n-dx@endash.us>`
  trailer: `/ndx-adversarial-review`'s commit step, the dashboard deploy commit in
  `export.js`, and the `chore: n-dx init` baseline commit in `git-preflight.js`.
  The trailer is what routes a commit to the n-dx identity — `merge-history.ts`
  parses it for the dashboard's merge graph and GitHub reads it for the
  contribution graph — so those commits were invisible to both, silently.
  
  The two source-level commits now build their message with `buildCommitMessage()`
  from the new `packages/core/commit-trailers.js`, tagged `export/dashboard` and
  `init/baseline`. The skill gained the same HEREDOC commit step the other
  file-modifying skills use.
  
  The root cause was documentation: SKILLS.md rule 2 showed a bare
  `git commit -m "<skill>: <desc>"` with no trailers, so a skill written against
  the documented rule came out wrong. Rule 2 now shows the trailer-bearing HEREDOC
  as the canonical template, and the `N-DX*` namespace is documented — `N-DX:` for
  what produced the commit, `N-DX-Item:` for which item, `N-DX-Status:` for what
  changed. They are three keys with distinct meanings, not variants to unify.
  
  Skills now declare `"commits": true` in the manifest, and
  `tests/e2e/skill-commit-isolation.test.js` classifies on that flag instead of a
  hardcoded array. Deriving the classification from body content would have made
  the read-only assertion tautological; reading declared intent means a skill that
  commits without declaring it fails loudly. A further assertion pins core's
  trailer string byte-identical to hench's, since the orchestration tier cannot
  import from packages and the string is necessarily duplicated.

- [#343](https://github.com/en-dash-consulting/n-dx/pull/343) [`e02a5fe`](https://github.com/en-dash-consulting/n-dx/commit/e02a5fee539a091a456a17994fa5e8d0ba491558) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx init` now registers the rex-prd merge driver.
  
  Alongside the existing `.gitattributes` EOL pins, init appends `.rex/prd_tree/** merge=rex-prd` (same idempotent pattern-keyed mechanism — a user's own line for the pattern wins) and, inside a git repository, registers `merge.rex-prd.name` and `merge.rex-prd.driver` (`rex merge-driver %O %A %B`) in git config. An already-set driver — including a user-customized command — is left untouched, re-running init changes nothing, and outside a git repo the registration is silently skipped: init never fails over it. Together with the `rex merge-driver` command this makes PRD tree merges three-way and frontmatter-aware out of the box.

- [#332](https://github.com/en-dash-consulting/n-dx/pull/332) [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce) Thanks [@endash-shal](https://github.com/endash-shal)! - Add the `/ndx-adversarial-review` skill: review by attack rather than by inspection.
  
  Invoked bare it attacks the working or branch diff; given a task ID it attacks
  the claim that the task is done, criterion by criterion; given a name or topic it
  finds the matching PRD item and confirms it with the user before starting. Since
  rex exposes no search tool, that resolution enumerates `.rex/prd_tree/` — whose
  directory names are the item slugs — rather than guessing IDs, the same technique
  the duplicate check uses.
  
  The skill runs two passes. Pass 1 works a fixed rubric — unimagined inputs,
  failure paths, concurrency, platform, contract drift, test quality, the
  acceptance criteria themselves — and drops any finding it cannot give a concrete
  trigger or cannot defend against its own refutation attempt. Pass 2 then asks
  whether each survivor is worth acting on at all: reachable by a real caller,
  already covered upstream, worth what the fix costs, and in scope for this change.
  A real defect that lands on "not worth fixing" is reported as such rather than
  inflated into work.
  
  Ground truth includes the project's own checks, discovered rather than assumed —
  `.rex/workflow.md`, the manifest scripts, or the CI config name them, and only
  read-only ones are run. A red result is a finding whose repro is already written;
  a green one bounds the review without ending it.
  
  Nothing is written until the user rules on the findings. Approved findings are
  then checked against what the PRD already tracks — matched on the defect rather
  than the wording — so a repeated review does not bury the original item under
  near-duplicates: an already-tracked finding is either extended via `edit_item`,
  when the review has something new to say, or skipped with the existing item's ID
  reported. Genuinely new findings become items carrying the failure scenario,
  candidate solutions, and failing acceptance criteria.
  
  The skill never edits source or applies a fix. Fixing an approved item is a
  separate `/ndx-work` run.
  
  The run it records is scoped to itself: Step 1 notes an ISO-8601 timestamp
  before reading anything and Step 7 passes it as `--startedAt`, so a review
  invoked partway through a long session claims only what the review spent rather
  than everything that came before it.
  
  Captured items are filed against `add_item`'s real parameters rather than
  described in prose, so acceptance criteria reach the `acceptanceCriteria` array
  where `verify_criteria` and the dashboard can read them, and severity maps
  one-to-one onto `priority` instead of being buried in the description.
  
  Claim mode calls `verify_criteria` with `runTests: false`, so resolving the
  target reads the criteria-to-test mapping without spawning the project's
  configured test command — a command that step has not discovered or vetted. The
  checks discovered in Step 2 are stated to be the only ones permitted to execute
  tests.
  
  Diff mode resolves the default branch with
  `git symbolic-ref --short refs/remotes/origin/HEAD` rather than assuming `main`,
  and asks which branch to compare against when `origin/HEAD` is unset — so the
  skill's primary entry mode works in a repo on `master` or `develop` instead of
  failing with "fatal: ambiguous argument".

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

- [#332](https://github.com/en-dash-consulting/n-dx/pull/332) [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop resolving a tool subcommand as the project directory.
  
  Before dispatch, `main()` infers a directory to read `.n-dx.json` from and to
  check whether the project is initialized. It used the same last-positional rule
  the command handlers use — but a tool-delegation call still carries its
  subcommand in those args, so `ndx hench record --task=X --status=completed`
  resolved the project directory to `./record`, and `ndx rex status --format=json`
  to `./status`.
  
  Two things followed, neither of them loud. `checkProjectStaleness` looked for
  `.rex`, `.hench` and `.sourcevision` under a path that does not exist and printed
  "Project setup incomplete — run ndx init to initialize" in a fully initialized
  project. And `loadProjectConfig` read `.n-dx.json` from that same path and fell
  back to `{}`, so `commandTimeouts` and BETA experimental flags silently stopped
  applying to any `ndx rex|hench|sourcevision|sv <subcommand>` call without a
  trailing directory. The delegated tool itself was unaffected — it resolves its
  own directory — which is why the symptom was a false warning and dropped config
  rather than a failed command.
  
  That call site now uses `resolveExistingDir`, which accepts a positional only
  when it names a real directory. This is safe there specifically because the
  result is never an operation target: a path that does not exist has no config to
  read, so falling back to the cwd loses nothing. The 25 handler call sites keep
  the existing rule, so a directory the user intends to create — `ndx init newdir`
  — still resolves as before. The stricter rule also fixes the same misfire for a
  non-path positional, such as `ndx rex add "some description"`.

- [#343](https://github.com/en-dash-consulting/n-dx/pull/343) [`e02a5fe`](https://github.com/en-dash-consulting/n-dx/commit/e02a5fee539a091a456a17994fa5e8d0ba491558) Thanks [@endash-shal](https://github.com/endash-shal)! - Skill commit steps no longer prescribe a POSIX-only heredoc.
  
  Five skill bodies (`ndx-adversarial-review`, `ndx-capture`, `ndx-config`, `ndx-plan`, `ndx-reshape`) built their commit message with `git commit -m "$(cat <<'EOF' … )"` — a construct that does not exist in PowerShell or cmd.exe, and Git Bash is not part of Windows (it arrives with Git for Windows, whose `usr/bin` is not on PATH outside Git Bash itself). The failure landed at the skill's LAST step, after all real work was written; worse, an assistant improvising around the parse error could drop the `Co-Authored-By` trailer, which fails silently — the commit lands but vanishes from the dashboard's merge graph.
  
  The bodies now instruct the assistant to write the message with its file-writing tool to a scratch file and run `git commit -F <file>` — no shell quoting anywhere, so the trailer bytes survive in every shell. Repeated `-m` flags are explicitly named as unsafe (git's blank-line joining splits the trailer block). `tests/e2e/skill-portability.test.js` now rejects `cat <<` and `$(cat` in any skill body, so a sixth copy cannot creep in.

- [#332](https://github.com/en-dash-consulting/n-dx/pull/332) [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce) Thanks [@endash-shal](https://github.com/endash-shal)! - File PRD items against `add_item`'s real fields in every skill that creates them.
  
  `/ndx-plan`, `/ndx-capture`, and `/ndx-reshape` described item content in prose —
  "create it with appropriate descriptions, acceptance criteria, and parent
  placement" — without naming the parameters those map to. Two things went wrong
  as a result. Acceptance criteria landed in `description` prose while the
  `acceptanceCriteria` array stayed empty, and that array is what `verify_criteria`
  and the dashboard's requirements view read, so the criteria could never be mapped
  to tests or checked by a later review: the item looked complete while being
  quietly unverifiable. And `level`, which is required with no default, was guessed
  per run, so items of the same kind landed at different levels.
  
  Each skill now names the fields it actually needs rather than carrying a copy of
  the same table. `/ndx-plan` — which files in bulk and had no coverage at all —
  gained the full mapping including `priority` and `source`. `/ndx-capture` already
  handled level, parent, and priority through its own steps, so it gained the
  `acceptanceCriteria` and `source` guidance it lacked. `/ndx-reshape` creates
  containers rather than work items, so it gained explicit `level` and `parentId`
  for those, and the criteria rule for the rarer case where a container has a
  testable outcome of its own.
  
  A new test, `tests/e2e/skill-item-fields.test.js`, derives its skill list from the
  manifest, so a future skill that creates items is covered the moment it is added.

- [#332](https://github.com/en-dash-consulting/n-dx/pull/332) [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce) Thanks [@endash-shal](https://github.com/endash-shal)! - Scope every skill's run record to the skill's own work.
  
  `/ndx-capture`, `/ndx-plan`, `/ndx-reshape`, and `/ndx-config` all ended with
  `ndx hench record` but never captured a start time, so none could pass
  `--startedAt`. Without it the first record in a session has no watermark to work
  back from: `readUsageDelta` opens its window at the top of the transcript and the
  record claims every token the session spent before the skill was invoked. A
  `/ndx-capture` run measured while fixing this claimed 21,343,032 tokens across
  171 messages — an entire session's unrelated work charged to one captured item.
  
  Each of the four now notes the current time in ISO-8601 before it starts and
  passes it as `--startedAt`. `/ndx-work` already did, but prescribed `date -Is`,
  which does not exist in PowerShell; it and the four new instructions name both
  `date -Is` and `Get-Date -Format o` as examples of whatever the shell provides.
  
  A new test, `tests/e2e/skill-run-recording.test.js`, derives its skill list from
  the manifest rather than hardcoding it, so a future skill that records runs is
  covered the moment it is added: it must pass `--startedAt`, say where the value
  comes from, and not prescribe a POSIX-only command to get it.

- [#332](https://github.com/en-dash-consulting/n-dx/pull/332) [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx start stop` no longer warns that a server "did not exit" when it did.
  
  `terminateTreeByPid` returns whether a pid stopped answering signal 0, which is not the same question as whether the intended process exited: `kill(pid, 0)` succeeds for a zombie — exited but not yet reaped — and for a PID that has since been recycled. SIGKILL is unblockable, so a still-signallable pid after one is weak evidence of survival and strong evidence of nothing.
  
  The two stop paths disagreed about that. `cli.js` discarded the result and explained why; `web.js` branched on it and logged `Server (PID N) did not exit within Nms of SIGKILL.` — directly above the `Stopped ...` line it printed anyway. Stopping a server that exited cleanly could produce both lines, and the warning was the wrong one.
  
  `web.js` now discards the result too. The rationale lives in one place — the contract on `terminateTreeByPid` — with both call sites pointing at it instead of carrying their own copy, and the `@returns` tag corrected: it claimed "whether the pid is gone", contradicting the prose four lines above it.
  
  Where a stop path genuinely needs to report failure, the signal-0 probe belongs *before* the kill, which is where `cli.js` already separates EPERM ("exists, not ours to signal" — a real failure) from ESRCH ("already gone" — success). That behaviour is unchanged.
  
  Guarded by a source assertion rather than a behavioural test: misreporting needs an unreaped zombie in the window between exit and reap, which cannot be staged deterministically, whereas the invariant that produced it — no caller consults the result — checks exactly.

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
- Updated dependencies [[`1f6f17c`](https://github.com/en-dash-consulting/n-dx/commit/1f6f17c32b0ae387ab0e927688ce71ad6859fb3b), [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce), [`a1ab6cc`](https://github.com/en-dash-consulting/n-dx/commit/a1ab6cc90d5ae171fddcc623c670a1e1c0df2a12), [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce), [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce), [`e02a5fe`](https://github.com/en-dash-consulting/n-dx/commit/e02a5fee539a091a456a17994fa5e8d0ba491558), [`2bb6a4c`](https://github.com/en-dash-consulting/n-dx/commit/2bb6a4c240e61aa34bf0d240e7ffc26c7e5a4dab), [`a7b3227`](https://github.com/en-dash-consulting/n-dx/commit/a7b3227e42f778bedb0e19343cf42443f545c167), [`e02a5fe`](https://github.com/en-dash-consulting/n-dx/commit/e02a5fee539a091a456a17994fa5e8d0ba491558), [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce), [`e02a5fe`](https://github.com/en-dash-consulting/n-dx/commit/e02a5fee539a091a456a17994fa5e8d0ba491558), [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce), [`e02a5fe`](https://github.com/en-dash-consulting/n-dx/commit/e02a5fee539a091a456a17994fa5e8d0ba491558), [`1f6f17c`](https://github.com/en-dash-consulting/n-dx/commit/1f6f17c32b0ae387ab0e927688ce71ad6859fb3b), [`e02a5fe`](https://github.com/en-dash-consulting/n-dx/commit/e02a5fee539a091a456a17994fa5e8d0ba491558), [`1f6f17c`](https://github.com/en-dash-consulting/n-dx/commit/1f6f17c32b0ae387ab0e927688ce71ad6859fb3b), [`a1ab6cc`](https://github.com/en-dash-consulting/n-dx/commit/a1ab6cc90d5ae171fddcc623c670a1e1c0df2a12), [`e02a5fe`](https://github.com/en-dash-consulting/n-dx/commit/e02a5fee539a091a456a17994fa5e8d0ba491558), [`cfdd3b5`](https://github.com/en-dash-consulting/n-dx/commit/cfdd3b5d3f53ad7e6a032fa855ba66a359818be9), [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce)]:
  - @n-dx/rex@0.5.1
  - @n-dx/hench@0.5.1
  - @n-dx/web@0.5.1
  - @n-dx/sourcevision@0.5.1
  - @n-dx/llm-client@0.5.1

## 0.5.0

### Patch Changes

- [#317](https://github.com/en-dash-consulting/n-dx/pull/317) [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92) Thanks [@endash-shal](https://github.com/endash-shal)! - Surface concise re-authentication guidance when a provider rejects credentials, and stop dumping raw JSON error payloads.
  
  A new canonical helper in `@n-dx/llm-client` (`authFailureGuidance` / `authFailureMessage`) is the single source of truth for auth-failure wording: it names the provider, states the cause (`Invalid or expired credentials`), and gives the exact fix — `claude logout && claude login`, `codex logout && codex login`, or `ndx config llm.google.api_key <KEY>`. Every entry point now reads identically:
  
  - **`ndx init` / `ndx config llm.vendor`** — the core preflight (`packages/core/config.js`) replaces the verbose `Details: <raw JSON>` dump with the concise, ANSI-colored guidance (red headline, yellow remediation). The NDX error code (e.g. `NDX_CLAUDE_PREFLIGHT_AUTH_REQUIRED`) is demoted to a dim secondary line instead of the headline, and JSON payloads are never printed. A missing Google key gets a distinct "No API key configured" message.
  - **`ndx work`** — the runtime LLM providers already throw `AuthFailureError`; its message is now the canonical, JSON-free line.
  - **`ndx plan` / `ndx analyze`** — rex/sourcevision route auth errors through the shared classifier and (for rex) render `AuthFailureError` with the shared remediation.

- [#328](https://github.com/en-dash-consulting/n-dx/pull/328) [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4) Thanks [@endash-shal](https://github.com/endash-shal)! - Detect the project's CLI command name from the package.json bin field and record it as cli.name in .n-dx.json during init; manual overrides via `ndx config cli.name` are preserved.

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

- [#309](https://github.com/en-dash-consulting/n-dx/pull/309) [`56a63ea`](https://github.com/en-dash-consulting/n-dx/commit/56a63ea6ef7911166578df2d5bab88e5d6c89d04) Thanks [@stevemikedan](https://github.com/stevemikedan)! - Close out Codex workflow parity ([#122](https://github.com/en-dash-consulting/n-dx/issues/122)) and fix the skill-tracking asymmetry ([#284](https://github.com/en-dash-consulting/n-dx/issues/284)).
  
  - **Body-drift regression test** — a new e2e test regenerates the assistant artifacts from the canonical source (`assistant-assets/`) and asserts the committed `CLAUDE.md`, `AGENTS.md`, and every vendor `SKILL.md` match the generator. This closes the last acceptance gap of [#122](https://github.com/en-dash-consulting/n-dx/issues/122) (tests now fail on body drift, not just inventory drift). It immediately caught a real drift: the committed `CLAUDE.md` carried a `## Changeset Versioning` section that was never in the canonical `project-guidance.md`, so `AGENTS.md` silently lacked it — that section is now in the shared source and both instruction files carry it.
  - **[#284](https://github.com/en-dash-consulting/n-dx/issues/284) — commit both:** the generated Claude `ndx-*` skills were gitignored while the Codex skills were committed, so cloned checkouts lacked the `/ndx-*` skills for Claude until re-init. `.claude/skills/` is removed from `.gitignore`, the generated skills are committed (and LF-pinned in `.gitattributes`, matching `.agents/skills/`), and `ndx init` now warns via `checkSkillTracking()` when an enabled assistant's skill directory is gitignored.
  - **Docs sweep:** the web package README and the troubleshooting guide no longer describe MCP setup as Claude-only.

- [#329](https://github.com/en-dash-consulting/n-dx/pull/329) [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff) Thanks [@endash-shal](https://github.com/endash-shal)! - Make `ndx export` work on Windows.
  
  `ndx export --deploy=github` could not succeed on Windows. Two independent blockers, both now fixed and both verified end-to-end.
  
  **1. The dynamic import aborted the command immediately.** `export.js` did `await import(resolvePackagePath(...))` with a bare absolute path, and Node's ESM loader rejects that on Windows:
  
  ```
  ERR_UNSUPPORTED_ESM_URL_SCHEME … Received protocol 'c:'
  ```
  
  The command died before doing any work — before generating the dashboard, let alone deploying. Now wrapped in `pathToFileURL(...).href`, the same fix `tests/e2e/published-package-loadability.test.js` already applies for this exact error. This was not in the original bug report; it surfaced only when the flow was actually run on Windows.
  
  **2. POSIX-only shell commands in the deploy path.**
  
  - `rm -rf "<path>"` per worktree entry. `rm` is not a cmd.exe command, and although Git for Windows ships `usr/bin/rm.exe` it is not normally on PATH. With no try/catch this threw and aborted the deploy. Replaced with `rmSync(path, { recursive: true, force: true })` — no shell at all, and `force: true` carries the `-f` intent.
  - `git rm -rf . 2>/dev/null || true`. Both `2>/dev/null` and `|| true` are POSIX sh constructs. The tolerate-failure intent moved into a JS `try/catch`, which is also clearer about *why* it is tolerated: a fresh orphan branch legitimately has nothing to remove.
  
  **All 16 remaining `execSync` command strings converted to argv** via `execFileSyncCli` from `win-spawn.js`. The interpolated ones hand-quoted paths (`tmpWorktree`, `dir`) that break on Windows when a project path ends in a backslash — the trailing backslash escapes its own closing quote — or contains `&`/`^`. `rex` also needs the `.cmd` shim handling that helper provides.
  
  Worth stating precisely: the unquoted `${branch}` interpolations were **not** an injection vector, because `branch` is the hardcoded constant `"n-dx-dashboard"`. The genuine risk was the project-derived paths.
  
  `export.js` is no longer exempt from the shell-string architecture guard; that exemption was retired rather than left standing.
  
  Verified against a scratch repository with a **local bare `origin`**, from a project directory named `e & p (v2)` — a space, an `&`, and parentheses. Both deploy routes pass: the orphan-branch creation path on first run, and the existing-branch `worktree add` path on the second. 28 files pushed, no `.ndx-deploy-tmp` left behind. No real deploy target was ever contacted.

- [#329](https://github.com/en-dash-consulting/n-dx/pull/329) [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff) Thanks [@endash-shal](https://github.com/endash-shal)! - Route `ndx init`'s Claude CLI invocations through the Windows-safe spawn helper.
  
  `packages/core/claude-integration.js` built six `execSync` command strings by hand — the MCP `remove`/`add` registration pair and four `--version` discovery probes. Every argument involved is a filesystem path (the claude binary, the resolved MCP entrypoint, the project directory), and the surrounding quoting was a bare `"`:
  
  ```js
  execSync(`"${claudeCmd}" mcp add ${name} -- node "${bin}" ${descriptor.mcpCommand} "${absDir}"`)
  ```
  
  A project directory ending in a backslash — `C:\Users\Tom&Jerry\my proj (v2)\` — produces `..."C:\Users\Tom&Jerry\my proj (v2)\"`, where the trailing backslash escapes its own closing quote. Argument parsing corrupts from that point on, and the command can still exit 0, so `ndx init` reports "registered" having stored a truncated command. All six now use `execFileSyncCli` from `win-spawn.js`, which applies the `quoteWindowsToken`/ArgvQuote rules and logs each invocation itself.
  
  Verified against that exact path: the argv form emits `"...(v2)\\"` with the backslash doubled, keeps every `&` inside a quoted token, and round-trips 9 argv entries to 9 command-line tokens.
  
  The unquoted interpolations in the old strings (`${scope}`, `${name}`, `${descriptor.mcpCommand}`) were manifest-derived constants rather than user input, so this was a correctness bug on unusual-but-legal paths, not a user-input injection vector.
  
  **The guard that should have caught it is now scan-based.** `architecture-policy.test.js` walked a hardcoded 12-file `DEP0190_SCOPE`, so it only ratcheted over files someone remembered to enumerate — which is exactly how `claude-integration.js` and `export.js` kept hand-built command lines through an entire Windows-hardening epic. It now scans the whole production tree for:
  
  - imports of `exec`/`execSync` from `child_process` (the string-command APIs — `execFile`/`execFileSync`/`spawn` take argv and are fine)
  - `shell: process.platform`
  - `shell: true` with non-empty args
  
  Exemptions moved into a `SHELL_STRING_EXEMPT` map where each entry states its reason, with the previously-undocumented `ci.js` and `pr-check.js` pnpm cases now recorded explicitly and `export.js` naming the task that will retire it. Demonstrated red-then-green against a newly added unhardened file, with no edit to the guard required to catch it.
  
  `claude-integration.js` was also dropped from the `child_process` import allowlists in `architecture-policy.test.js` and `ci.js` — it no longer imports any `child_process` API, so the permission was removed rather than left permitted-but-unused.

- [#329](https://github.com/en-dash-consulting/n-dx/pull/329) [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop printing the child-lifecycle process-group warning on every Windows `ndx` invocation.
  
  `packages/core/cli.js` builds its child-process tracker with `processGroups: true` at module load, and `createChildProcessTracker` emitted the fallback notice at construction time. Because `PLATFORM_SUPPORTS_PROCESS_GROUPS` is always `false` on win32, every command — including `ndx --version`, `ndx --help`, and `ndx status`, none of which spawn a child — prefixed its output with:
  
  ```
  [child-lifecycle] process group cleanup is not supported on this platform; falling back to direct child kill
  ```
  
  The message read as a degradation, but direct child kill is the intended Windows path — `cli.js` already omits `detached: true` on win32 by design, so there was nothing for users to act on.
  
  The notice is now opt-in behind `NDX_DEBUG_LIFECYCLE` (or the global `NDX_DEBUG`), matching the existing `NDX_DEBUG_LLM` / `NDX_DEBUG` convention in `@n-dx/llm-client`. Set either to `1`, `true`, or `yes` to restore it when diagnosing child-cleanup behavior. Termination behavior is unchanged on all platforms; only the logging is gated. The `stripKnownRuntimeNoise` filter in `scripts/cli-smoke-parity.mjs` is retained so smoke output stays comparable against older installs and debug-enabled runs.

- [#298](https://github.com/en-dash-consulting/n-dx/pull/298) [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad) Thanks [@endash-shal](https://github.com/endash-shal)! - Register MCP servers using the discovered claude CLI path instead of a bare `claude` literal. `registerMcpServers` computed `claudeCmd = discovery.path` but the `claude mcp remove` / `claude mcp add` commands still shelled out to the literal string `claude`, requiring it on `PATH`. When `discoverClaudeCli` resolved claude at a well-known location that is not on `PATH` — notably Windows `%APPDATA%\npm\claude.cmd` / `claude.exe`, but also nvm and Homebrew installs — `ndx init` silently failed to register the rex and sourcevision MCP servers even though discovery had succeeded. Both commands now invoke the quoted discovered path, so MCP registration works on installs where claude is not on `PATH`.

- [#329](https://github.com/en-dash-consulting/n-dx/pull/329) [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff) Thanks [@endash-shal](https://github.com/endash-shal)! - Route `ndx start`'s port-occupant kill through the Windows-safe spawn helper.
  
  `killPortOccupant()` in `packages/core/web.js` arrived with the local-LLM-provider merge and built four command strings by hand:
  
  ```js
  execSync(`netstat -ano`, …)
  execSync(`taskkill /F /PID ${pid}`, { stdio: "ignore" })
  execSync(`lsof -ti tcp:${port}`, …)
  execSync(`kill -9 ${pid}`, { stdio: "ignore" })
  ```
  
  Unlike the earlier `claude-integration.js` and `export.js` conversions, there is no live defect here: `port` is `parseInt(flags.port, 10)` or a `typeof number`-validated config value, and both `pid` values are `parseInt` results, so no interpolation can carry `&`, `^`, `(`, `)`, `!`, or a trailing backslash into a shell command line. This is the blanket `exec`/`execSync` policy being applied to new code rather than a bug being fixed — the point of a scan-based guard is that new files do not get to opt out on the argument that their particular interpolations happen to be safe today.
  
  `netstat`, `taskkill`, and `lsof` now go through `execFileSyncCli` from `win-spawn.js` with argv. The POSIX kill drops its subprocess entirely in favour of `process.kill(pid, "SIGKILL")` — spawning `/bin/kill` to deliver a signal to a pid already in hand added a dependency on the binary being present for nothing. Failure behaviour is unchanged: `execFileSyncCli` throws on a non-zero exit exactly as `execSync` did (`lsof -ti` exits 1 when nothing is listening), and the whole body is already wrapped in a `try`/`catch` that returns `false`.
  
  Caught by `architecture-policy.test.js`'s scan-based shell-string guard as a semantic merge conflict — the two sides never touched the same lines, so the merge produced a tree that typechecked and passed every package test suite while violating a policy one of the branches had just added. Verified red-then-green against the guard (`packages/core/web.js — imports \`execSync\` from child_process` → 56/56 passing), with the full root suite green at 97 files.

- [#329](https://github.com/en-dash-consulting/n-dx/pull/329) [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff) Thanks [@endash-shal](https://github.com/endash-shal)! - Fix a POSIX process-group leak where surviving grandchildren were never force-killed.
  
  `terminateProcessGroup` sent SIGTERM to the child's process group, then decided whether to escalate to SIGKILL by checking the **direct child**:
  
  ```js
  await Promise.race([waitForChildExit(child), delay(forceKillTimeoutMs)]);
  if (!isChildRunning(child)) return;            // gates on the child
  try { killGroup(-child.pid, "SIGKILL"); }      // escalation for the group
  ```
  
  The leader commonly installs a SIGTERM handler and exits promptly while a grandchild ignores the signal — routine for long-running CLIs, including the claude/codex processes `ndx` spawns. The child's exit resolved the wait, the early return fired, and SIGKILL never reached the group, stranding every surviving member. That is the precise leak process groups exist to prevent.
  
  Escalation now depends on the group: `groupHasMembers()` probes with signal 0 (a kernel existence check that delivers nothing) and `waitForGroupExit()` polls it on a bounded deadline instead of awaiting the child's `exit` event, so all members get the grace period and SIGKILL lands whenever anyone is left.
  
  This is POSIX signal semantics, so it affected **macOS as well as Linux**.
  
  PID-reuse safety is documented at the probe: a pgid stays allocated while its group has members, and a pgid is its leader's PID, so that PID cannot be recycled while anyone remains in the group — probing immediately before signalling cannot target an unrelated process. If the group drains in between, the signal fails ESRCH and is swallowed.
  
  The Windows `taskkill /T /F` path is unchanged.

- [#329](https://github.com/en-dash-consulting/n-dx/pull/329) [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff) Thanks [@endash-shal](https://github.com/endash-shal)! - Terminate the whole process tree on Windows, behind one cross-OS contract.
  
  `child-lifecycle.js` previously exported `PLATFORM_SUPPORTS_PROCESS_GROUPS` and picked its termination strategy from it, so Windows silently got **direct child kill only** — any grandchild spawned by a tracked child was orphaned. Since `ndx` spawns CLIs that themselves spawn processes (claude/codex), that leak was real rather than theoretical.
  
  A single `terminateTree(child, options)` now owns the decision: POSIX signals the process group (`process.kill(-pgid)`, SIGTERM then SIGKILL); Windows runs `taskkill /PID <pid> /T /F` through `win-spawn.js`. Both fall back to killing the direct child if the tree-wide attempt fails or leaves it running. `PLATFORM_SUPPORTS_PROCESS_GROUPS` is no longer exported, and the `processGroups` tracker option is renamed `treeKill` — it named a POSIX mechanism that does not exist on Windows, where tree-killing nonetheless works.
  
  `cli.js` no longer branches on `process.platform` for termination: the `detached: true` decision moved into an exported `treeKillSpawnOptions()`, so the platform difference lives in the termination layer that owns it.
  
  Also removes the construction-time stderr notice entirely. Gating it behind `NDX_DEBUG_LIFECYCLE` (previous release) stopped it appearing on every command, but its text — "falling back to direct child kill" — is now simply false on Windows. Strategy reporting moved to `terminateTree`, where it names the strategy at the moment one actually runs.
  
  Documented Windows limitations, rather than papered over:
  
  - **No graceful phase.** `taskkill /T` without `/F` posts WM_CLOSE, which only a process pumping a window-message loop acts on — Node children do not — and `process.kill(pid, "SIGTERM")` is `TerminateProcess` anyway. A graceful pass would burn the grace period for nothing, so Windows goes straight to `/F`.
  - **Job Objects not used.** They are the architecturally correct primitive (kill-on-job-close is exactly analogous to a process group) but need a native addon, which would put a compiled dependency in a pure-JS orchestration package.
  - **Shutdown-time dependency.** taskkill is spawned during cleanup; if the `ndx` process is itself force-killed, no handler runs and the tree survives unless the host contained it.
  
  The `platform`, `spawnCliImpl`, and `killGroup` seams are injectable so **both** OS strategies are testable on any host — CI runs the suite on Linux only, so without them the Windows branch would ship unexercised.

- [#329](https://github.com/en-dash-consulting/n-dx/pull/329) [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff) Thanks [@endash-shal](https://github.com/endash-shal)! - Actually restrict API-key file permissions on Windows, instead of only claiming to.
  
  `config.js` called `chmod(path, 0o600)` after writing `.n-dx.json` whenever it held a provider API key, and `ndx config --help` stated "File permissions set to 0600 (owner-only) for security" unconditionally. On Windows both were false. Measured on Windows 11:
  
  ```
  after chmod(path, 0o600):
    mode reads back as 0666        (not 0600)
    icacls:  SYSTEM:(I)(F)  BUILTIN\Administrators:(I)(F)  <user>:(I)(F)
  ```
  
  Every entry is `(I)` — inherited. `fs.chmod` cannot express a POSIX mode on Windows; it maps only the read-only attribute and never touches the DACL. So the API key stayed readable by SYSTEM and every administrator while the help text promised owner-only, and the two tests that would have caught it were `it.skipIf(win32)`.
  
  A new `file-permissions.js` module now **attempts and then verifies** the restriction, reporting what it actually achieved:
  
  - **POSIX** — `chmod` to 0600, then confirm via `stat` that the mode landed (FAT/exFAT mounts and some network shares silently drop mode changes).
  - **Windows** — `icacls <path> /inheritance:r /grant:r <DOMAIN\user>:F` through `win-spawn.js`, then read the DACL back and require no inherited `(I)` entries and no principal other than the current user. The exit code is not trusted: icacls reports "Successfully processed 1 files" in cases where the resulting ACL is not what was requested.
  
  When verification fails, the user is warned at the point of writing — naming the file, the cause, and the safer alternative (`ANTHROPIC_API_KEY`, or Credential Manager on Windows). A false assurance about an API key is worse than a stated limitation. The help text now describes what the running platform actually does.
  
  Verified end-to-end: a real `ndx config claude.api_key` on Windows now produces a file whose ACL is exactly `<user>:(F)`.
  
  Also resolves the related `cli_path` executable check. `access(value, X_OK)` **succeeds for a plain JSON file** on Windows — Node documents X_OK as having no effect there, so it degrades to `F_OK` and the check could never reject anything, while advising "Run: chmod +x". It is now explicitly skipped on Windows via `executableBitIsMeaningful()` with the reasoning recorded. Requiring a PATHEXT extension instead was rejected: it would refuse the extensionless POSIX scripts that pnpm/npm global installs place beside their `.CMD` shims, and a validation that rejects valid input is worse than none — spawn-time diagnostics already cover the rest.
  
  All four Windows skips in `tests/e2e/cli-config.test.js` are gone (143 passing, 0 skipped): the permission assertions now check mode on POSIX and the DACL on Windows, and the executable-bit case asserts the documented Windows behaviour rather than being silently skipped.

- [#329](https://github.com/en-dash-consulting/n-dx/pull/329) [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff) Thanks [@endash-shal](https://github.com/endash-shal)! - Make a command timeout actually stop the command, descendants included.
  
  `exec` delegated its timeout to Node's `execFile`, which signals only the process it spawned. Anything that process had itself started survived — kept running, kept holding file handles, kept writing to the workspace — while the caller had already been told the command stopped. Measured on Windows with a 400ms timeout: the reported result was `Command timed out after 400ms`, yet the surviving process went on to write four more times, and a temp directory it held could not be removed for 52 seconds.
  
  That report is what an autonomous agent acts on. It reads files and runs the next command believing the previous one finished, so a build or codemod still writing underneath it can corrupt the state being read.
  
  `exec` now owns the timeout timer and terminates the whole process tree when it fires: a process-group signal on POSIX (`SIGTERM`, escalating to `SIGKILL`, waiting on the *group* rather than the direct child), and `taskkill /T /F` on Windows. `exitCode: null` still signals a timeout, and an externally-killed child still reports the same way it always did. Opt out with `treeKill: false` when a child must stay in the caller's own process group.
  
  Not a Windows-only fix, though Windows is where it was caught: the orphan survived on POSIX too, just invisibly, because unlinking open files is permitted there so no EBUSY drew attention to it. On Windows, libuv's global job object masks the problem for node-spawned node, but not for the cases that matter — `sh`, `cmd`, `make`, and pnpm/npm shims all leave their children behind.
  
  The primitive is exported as `terminateProcessTree` / `treeKillSpawnOptions`. It is a deliberate twin of `terminateTree` in `packages/core/child-lifecycle.js`, since the orchestration tier must not import from packages; a parity test fails if the two diverge.

- [#309](https://github.com/en-dash-consulting/n-dx/pull/309) [`56a63ea`](https://github.com/en-dash-consulting/n-dx/commit/56a63ea6ef7911166578df2d5bab88e5d6c89d04) Thanks [@stevemikedan](https://github.com/stevemikedan)! - Complete the `.gitattributes` LF-pin coverage (follow-up to [#283](https://github.com/en-dash-consulting/n-dx/issues/283)/[#285](https://github.com/en-dash-consulting/n-dx/issues/285)). Three n-dx-written surfaces were writing LF but had no eol pin, so Windows checkouts (`core.autocrlf=true`) showed line-ending-only churn on every tool write:
  
  - `.claude/skills/**/*.md` — generated Claude skills (now committed per [#284](https://github.com/en-dash-consulting/n-dx/issues/284))
  - `.codex/config.toml` — generated Codex MCP config
  - `.sourcevision/**/*.txt` — sourcevision text output (e.g. `llms.txt`)
  
  All three are added to both `GITATTRIBUTES_EOL_RULES` (the list `ndx init` injects into a project's `.gitattributes`) and n-dx's own `.gitattributes`, keeping the two in sync per the stated invariant.
  
  The root cause of the pins shipping incomplete was that these two sources drifted apart — one updated, the other not — and no test caught it. To close that class of bug for good:
  
  - The rules are extracted into a single importable source of truth (`packages/core/gitattributes-pins.js`), imported by `cli.js`.
  - A **sync-guard test** (`prd-line-endings.test.js`) asserts the injector's pattern set equals n-dx's own `.gitattributes` `eol=lf` pattern set — any future divergence fails CI, not just the three patterns fixed today. `cli-init.test.js` also asserts the new patterns are injected.

- [#285](https://github.com/en-dash-consulting/n-dx/pull/285) [`437c27a`](https://github.com/en-dash-consulting/n-dx/commit/437c27a7645e2db0ab6b666384e1f210cc4ff21f) Thanks [@stevemikedan](https://github.com/stevemikedan)! - `ndx init` now writes (or merges into) the target project's `.gitattributes`, pinning every n-dx-written tracked file (`.rex/`, `.hench/`, `.sourcevision/`, `.n-dx.json`, `AGENTS.md`, `CLAUDE.md`, `.agents/`) to `text eol=lf`. This stops Windows checkouts (`core.autocrlf=true`) from showing spurious line-ending-only modifications after every tool write. Existing `.gitattributes` content is preserved and user rules for overlapping patterns win; re-running `ndx init` is idempotent.

- [#317](https://github.com/en-dash-consulting/n-dx/pull/317) [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92) Thanks [@endash-shal](https://github.com/endash-shal)! - Make the hench pre-run commit gate size-aware with configurable thresholds.
  
  The gate now measures change magnitude (dirty file count plus lines changed vs HEAD via `git diff --numstat`, shared helper `measureChangeMagnitude`) instead of reacting only to a non-empty dirty list. Two new persisted settings under `hench.git.*` (`.hench/config.json`, editable via `ndx config`):
  
  - **`hench.git.checkpointThreshold`** (default: 200, 0 disables) — at/above this many changed lines, the interactive prompt warns about the change size and defaults to committing a checkpoint instead of proceeding. Below the threshold, behavior is unchanged.
  - **`hench.git.requireCleanTree`** (default: false) — refuse to start against a dirty tree: the interactive prompt drops the "proceed" option and non-interactive runs (`--yes`, piped) abort.
  
  Autonomous runs (`--auto`/`--loop`/`--epic-by-epic`) keep today's behavior — abort on any dirty tree unless `--allow-dirty` — but the refusal now reports the measured magnitude. `--allow-dirty` takes precedence over both config settings for a single run (flag > config > defaults). Documented in `hench run --help` and `ndx config --help`.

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

- [#328](https://github.com/en-dash-consulting/n-dx/pull/328) [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4) Thanks [@endash-shal](https://github.com/endash-shal)! - Add a dashboard "Refresh Data" trigger: new `ndx refresh --live-server` mode skips the pre-refresh server termination and refuses UI-rebuild plans, and the web dashboard gains POST /api/commands/refresh (+ status poll) with a Refresh Data panel in the Commands view.

- [#317](https://github.com/en-dash-consulting/n-dx/pull/317) [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92) Thanks [@endash-shal](https://github.com/endash-shal)! - Add `ndx auth` — on-demand credential verification for the active LLM vendor.
  
  The command re-runs the same provider auth preflight used by `ndx init` / `ndx config llm.vendor` and exits 0 when credentials are valid (printing the active vendor, resolved model, and "credentials valid") or 1 on failure (printing the canonical, JSON-free auth-failure guidance). It works without an initialized project — the default vendor (claude) is checked when no config exists.
  
  Every vendor's auth-failure remediation (and the flattened `authFailureMessage` used by runtime errors) now ends with the canonical verification step `Verify credentials: ndx auth`, exported from `@n-dx/llm-client` as `VERIFY_CREDENTIALS_STEP`, so users always know how to confirm a fix.

- [#328](https://github.com/en-dash-consulting/n-dx/pull/328) [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4) Thanks [@endash-shal](https://github.com/endash-shal)! - Dashboard command triggers (refresh, ci, auth, self-heal, export) now resolve the ndx CLI on analyzed projects that aren't the n-dx monorepo: cli.js advertises its own path to child processes via `N_DX_CLI_PATH`, and the server's resolver tries the project-local bin, that env path, and `@n-dx/core/cli.js` from its module graph before the monorepo dogfood fallback.

- [#329](https://github.com/en-dash-consulting/n-dx/pull/329) [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop `ndx pair-programming` orphaning processes when a reviewer CLI or test command times out.
  
  All three timeout paths in `pair-programming.js` signalled only the direct child with a bare `child.kill("SIGTERM")`. That was four separate defects: no tree kill, so descendants survived; no process group to signal on POSIX; no escalation, so a child that ignores SIGTERM outlived its own timeout indefinitely; and `resolve()` on the line after `kill()`, so the caller saw `timedOut: true` while the tree was still running and still holding the workspace and any port it had bound.
  
  `runShellTestCommand` was the worst of the three and broken deterministically rather than by race: it spawns with `shell: true`, so the child being signalled *is* the shell and never the test command beneath it. A timed-out `npm test` kept building with its output pipe already abandoned.
  
  All three now terminate through `child-lifecycle.js`'s `terminateTree` — process group on POSIX, `taskkill /T` on Windows, escalating to SIGKILL — and **await** it before resolving, so `timedOut` cannot be observed while the tree is alive. Each spawn passes `treeKillSpawnOptions()` so the POSIX group-signal path has a group to signal.
  
  Detaching for that group had a catch worth naming: a detached child leaves this process's foreground group, so Ctrl-C would no longer have reached it — trading a timeout orphan for an interrupt orphan. `cli.js` now registers these children with the tracker whose SIGINT/SIGTERM/SIGHUP handlers already terminate tracked trees, via a new `registerChild` injection seam.
  
  Covered by real-process tests (`tests/e2e/pair-programming-timeout-tree-kill.test.js`) that assert the grandchild is dead *without polling* — the promise settling early is precisely the defect — and that a SIGTERM-ignoring command still dies.

- [#329](https://github.com/en-dash-consulting/n-dx/pull/329) [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff) Thanks [@endash-shal](https://github.com/endash-shal)! - Add a BETA option to make the POSIX timeout kill definitive: freeze the process tree, prove it is frozen, then kill it. **Off by default.**
  
  It ships behind a flag because the sweep it replaces has far more mileage: the freeze path's unit coverage injects its seams, and its behaviour against real POSIX processes is not yet proven in CI. Enable per-project with `ndx config experimental.posixFreezeTreeKill true`, or for a single run with `NDX_POSIX_FREEZE_KILL=1`. `ndx config --help` documents it as BETA and NOT RIGOROUSLY TESTED so nobody turns it on unaware.
  
  The previous approach enumerated descendants and signalled them, which is inference. Its hole is reparenting: a descendant whose parent dies is adopted by init, so the pid→ppid link the enumeration depends on dissolves at exactly the moment the killing starts. The old code collected descendants *before* signalling to work around that; freezing first removes it, because reparenting only happens when a parent exits and nothing exits until enumeration is finished.
  
  On timeout, `exec` now SIGSTOPs the tree, closes over its descendants to a fixpoint — a pass that discovers nothing, rather than a fixed number of rounds — verifies every member reads as stopped in the process table, and only then SIGKILLs, leaves before parents. It terminates because SIGSTOP cannot be caught, blocked, or ignored and a stopped process cannot fork, so new arrivals can only come from processes that were still running at the previous read, and that set shrinks monotonically. When the child *is* a process-group leader the fast path skips enumeration entirely: group membership is inherited rather than listed, so `SIGSTOP` then `SIGKILL` on the group are atomic over the whole tree.
  
  SIGKILL, never SIGTERM: a stopped process does not act on SIGTERM — the signal queues until SIGCONT — so a "graceful" attempt against a frozen tree is a silent no-op. Freezing and graceful termination are therefore mutually exclusive, and this policy is opt-in via `freeze` on `terminateProcessTree`, used only for timeouts and runaways. Graceful shutdown keeps its SIGTERM grace period unchanged, and a test pins that the two policies stay distinct.
  
  Windows is unchanged. It has no pure-JS pause — libuv maps the signals it supports onto TerminateProcess, and the real equivalents all need native code — so `taskkill /T` remains a tree walk. Its failure mode is the mirror image of POSIX's and is now documented where taskkill is invoked: Windows never reparents, so a link survives its parent's death and can dangle onto a recycled pid.
  
  Known limit, recorded in the code: a deliberate double-fork daemon escapes parentage by design and no enumeration finds it. That is a policy question about whether agent-run commands may daemonize, not a detection one.

- [#298](https://github.com/en-dash-consulting/n-dx/pull/298) [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad) Thanks [@endash-shal](https://github.com/endash-shal)! - Reconcile Codex model identifiers across the config surface. Removed the dead `gpt-5.4mini` legacy alias from `LEGACY_CODEX_MODEL_ALIASES` (its target `gpt-5.4-mini` is already a direct catalog model and the non-hyphen key was never a shipped ID). The remaining legacy brand IDs (`gpt-5-codex`, `gpt-5.1-codex-max`, `gpt-5.1-codex-mini`) now match the orchestration-tier list in `init-llm.js`, with cross-reference comments pinning the two tiers together. Updated the hench vendor-compatibility error hint from the outdated `gpt-4o, o1` to current Codex models (`gpt-5.5, gpt-5.4-mini`).

- [#279](https://github.com/en-dash-consulting/n-dx/pull/279) [`18b36f7`](https://github.com/en-dash-consulting/n-dx/commit/18b36f73c0b18bdf508b956e3fb42e5bbf5aeabd) Thanks [@endash-shal](https://github.com/endash-shal)! - Refresh the Claude model catalog shown in `ndx init` and align the runtime default. Adds **Claude Fable 5** (`claude-fable-5`) and **Claude Sonnet 5** (`claude-sonnet-5`) to the selector, and promotes Sonnet 5 to the recommended default (replacing the previous-generation Sonnet 4.6 as the pre-selected model and as `DEFAULT_CLAUDE_MODEL` / `NEWEST_MODELS.claude`). Sonnet 5's 1M context window and pricing are registered for budget preflight. `claude-sonnet-4-6` remains a valid, accepted model id (kept in the context/cost maps and added to the init legacy-alias list) so existing configs and `--claude-model=claude-sonnet-4-6` keep working without warnings. Codex and Gemini catalogs are unchanged.

- [#324](https://github.com/en-dash-consulting/n-dx/pull/324) [`e35c1c1`](https://github.com/en-dash-consulting/n-dx/commit/e35c1c1f86ed2a831b039acc906b3431d5c1d3e1) Thanks [@en-drza](https://github.com/en-drza)! - Add sample app installation feature with dashboard tutorial and optimize CLI resolution path

- [#328](https://github.com/en-dash-consulting/n-dx/pull/328) [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4) Thanks [@endash-shal](https://github.com/endash-shal)! - Self-heal and n-dx workflow visibility in the dashboard. The dashboard can now run and observe the full n-dx flow: self-heal with live iteration/phase progress and a stop control, full sourcevision analysis with async progress, rex fix/reshape/CI actions with dry-run previews, a Commands reference with inline run triggers, and views for the previously UI-less requirements, adaptive-optimization, and activity-log APIs. Command references throughout the dashboard and hench prompts resolve from the project's detected CLI name.

- [#329](https://github.com/en-dash-consulting/n-dx/pull/329) [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx start stop` now terminates the background server's children, not just the recorded PID.
  
  The stop path signalled only the PID from `.n-dx-web.pid`. On Windows that is doubly insufficient: SIGTERM is `TerminateProcess`, so the server never ran its cleanup handlers, and nothing walked the tree — so any `rex analyze` or `hench run` the server had spawned survived, potentially holding the port or the workspace. The server is also started `detached: true`, which places it outside libuv's job object, so nothing else would have reaped those children either.
  
  Stop now routes through a shared `terminateTreeByPid` in `child-lifecycle.js`: `taskkill /T` on Windows, a process-group signal on POSIX. Grace periods are unchanged — `ndx start stop` keeps its 2s default and the `N_DX_STOP_GRACE_MS` override, deliberately shorter than the 5s used for shutdown, so consolidating the mechanism does not change stop latency.
  
  There were three copies of the SIGTERM → grace → SIGKILL escalation (`child-lifecycle.js`, `web.js`, `cli.js`); there is now one, written against injected signal/liveness/wait capabilities so a live `ChildProcess`, a bare PID, and a POSIX process group all share the same sequence instead of each drifting. A PID is weaker evidence than a handle — `kill(pid, 0)` cannot distinguish a live process from a zombie or a recycled PID — so pid-file staleness handling stays with the callers that own the file rather than being assumed away.

- [#330](https://github.com/en-dash-consulting/n-dx/pull/330) [`1146047`](https://github.com/en-dash-consulting/n-dx/commit/11460479eb2c3806de00fd3fb5a4e42e1164b056) Thanks [@endash-shal](https://github.com/endash-shal)! - Local-loop tasks reset to pending on infra failures (retryable instead of deferred), `--reset-deferred` documented in hench help, and single-item PATCH via the web API restores startedAt/completedAt timestamping and status validation.

- [#323](https://github.com/en-dash-consulting/n-dx/pull/323) [`261c839`](https://github.com/en-dash-consulting/n-dx/commit/261c839396af3063f1d0f9a50657e86dd275a22d) Thanks [@endash-shal](https://github.com/endash-shal)! - The "Update available" notice now suggests an upgrade command that actually works.
  
  Previously it always printed `npm i -g @n-dx/core`, regardless of how the copy was installed, which failed two ways:
  
  - **Wrong package manager.** A pnpm-global user following `npm i -g` ends up with a second global install under the npm prefix. Both ship an `ndx` shim, and whichever resolves first on `PATH` wins — so `ndx --version` can keep reporting the old version even though the upgrade "succeeded". `update-check.js` now infers the installing manager from its own path on disk (pnpm's `.pnpm` virtual store, yarn's data directory, else npm) and prints the matching `pnpm add -g` / `yarn global add` / `npm i -g` form.
  - **Missing `@latest`.** pnpm records a caret range in its global manifest, and for 0.x versions `^0.3.1` means `>=0.3.1 <0.4.0`. A bare `pnpm add -g @n-dx/core` or `pnpm update -g` re-resolves inside that range and can never cross a minor boundary, leaving users stranded on an old line indefinitely. The suggested command now always pins `@n-dx/core@latest`.
  
  Adds a `docs/guide/troubleshooting.md` entry for the `ERR_MODULE_NOT_FOUND … assistant-assets/index.js` crash that 0.3.x installs hit, since that failure occurs while Node links the module graph — before any `ndx` code can run and surface an update notice. Documents the upgrade-pinning rule in the README install section.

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
- Updated dependencies [[`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`56a63ea`](https://github.com/en-dash-consulting/n-dx/commit/56a63ea6ef7911166578df2d5bab88e5d6c89d04), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`c5fdbed`](https://github.com/en-dash-consulting/n-dx/commit/c5fdbed684ee91e1b6ceeb77b64bbb3f12b98600), [`18b36f7`](https://github.com/en-dash-consulting/n-dx/commit/18b36f73c0b18bdf508b956e3fb42e5bbf5aeabd), [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92), [`c5fdbed`](https://github.com/en-dash-consulting/n-dx/commit/c5fdbed684ee91e1b6ceeb77b64bbb3f12b98600), [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`c5fdbed`](https://github.com/en-dash-consulting/n-dx/commit/c5fdbed684ee91e1b6ceeb77b64bbb3f12b98600), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`18b36f7`](https://github.com/en-dash-consulting/n-dx/commit/18b36f73c0b18bdf508b956e3fb42e5bbf5aeabd), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`e35c1c1`](https://github.com/en-dash-consulting/n-dx/commit/e35c1c1f86ed2a831b039acc906b3431d5c1d3e1), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`1146047`](https://github.com/en-dash-consulting/n-dx/commit/11460479eb2c3806de00fd3fb5a4e42e1164b056), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`ea75b8d`](https://github.com/en-dash-consulting/n-dx/commit/ea75b8d45ea03d20a1844855a97b19c80f31a328), [`21283a2`](https://github.com/en-dash-consulting/n-dx/commit/21283a22fcd2b68d5f016fe923e49908c141ebf0), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`4206697`](https://github.com/en-dash-consulting/n-dx/commit/42066975f4b7ffcec402df7446d2a0101ff929c6), [`231c72f`](https://github.com/en-dash-consulting/n-dx/commit/231c72f38b17d329a2eabdba9940fb0e9799b949), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`261c839`](https://github.com/en-dash-consulting/n-dx/commit/261c839396af3063f1d0f9a50657e86dd275a22d), [`ab24172`](https://github.com/en-dash-consulting/n-dx/commit/ab241723f3822cca76e801d4628289b3c45b0b84), [`261c839`](https://github.com/en-dash-consulting/n-dx/commit/261c839396af3063f1d0f9a50657e86dd275a22d), [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92), [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92), [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92)]:
  - @n-dx/web@0.5.0
  - @n-dx/llm-client@0.5.0
  - @n-dx/rex@0.5.0
  - @n-dx/hench@0.5.0
  - @n-dx/sourcevision@0.5.0

## 0.4.6

### Patch Changes

- [#268](https://github.com/en-dash-consulting/n-dx/pull/268) [`be3b1d9`](https://github.com/en-dash-consulting/n-dx/commit/be3b1d98f70e6df6b031ed023fb7f8f5a96dba6a) Thanks [@stevemikedan](https://github.com/stevemikedan)! - Fix `ndx plan --no-llm` not suppressing LLM calls in sourcevision zone enrichment. The flag was filtered out before being passed to `sourcevision analyze`; now maps to `--fast` (skip AI enrichment) so the full pipeline respects the flag.

- [#267](https://github.com/en-dash-consulting/n-dx/pull/267) [`579d831`](https://github.com/en-dash-consulting/n-dx/commit/579d831018b949938f6ad18a0a637315a2b9b352) Thanks [@stevemikedan](https://github.com/stevemikedan)! - Fix `ndx ci` on Windows: pnpm is a `.cmd` shim and requires `shell: true` to resolve without ENOENT. Add `shell: process.platform === "win32"` to the docs-build spawn in `ci.js`.

- [#243](https://github.com/en-dash-consulting/n-dx/pull/243) [`925d9a8`](https://github.com/en-dash-consulting/n-dx/commit/925d9a846e35ca8cbd98084ff5aa0152bc486f99) Thanks [@dnaniel](https://github.com/dnaniel)! - Record `/ndx-work` task execution in hench run history ([#271](https://github.com/en-dash-consulting/n-dx/issues/271)). The `/ndx-work` skill drove tasks through Claude Code without spawning hench, so the work left no `.hench/runs/` entry and was invisible to run history and `ndx usage`. A new `hench record` command writes a lightweight run record (task id, title, status, summary, timestamps, model) marked `assisted`, and the skill now calls it as a final step. Because Claude Code does not expose its own token consumption to a running skill, assisted records carry empty token usage and an `assisted` flag so analytics can distinguish them from genuine hench runs rather than reading them as anomalies; the skill also surfaces this caveat to the user.

- [#239](https://github.com/en-dash-consulting/n-dx/pull/239) [`b9570fd`](https://github.com/en-dash-consulting/n-dx/commit/b9570fd2d7528c6e315f1a1fc6b3aa33e8537da2) Thanks [@endash-shal](https://github.com/endash-shal)! - Added Google integration

- Updated dependencies [[`925d9a8`](https://github.com/en-dash-consulting/n-dx/commit/925d9a846e35ca8cbd98084ff5aa0152bc486f99), [`925d9a8`](https://github.com/en-dash-consulting/n-dx/commit/925d9a846e35ca8cbd98084ff5aa0152bc486f99), [`579d831`](https://github.com/en-dash-consulting/n-dx/commit/579d831018b949938f6ad18a0a637315a2b9b352), [`be3b1d9`](https://github.com/en-dash-consulting/n-dx/commit/be3b1d98f70e6df6b031ed023fb7f8f5a96dba6a), [`925d9a8`](https://github.com/en-dash-consulting/n-dx/commit/925d9a846e35ca8cbd98084ff5aa0152bc486f99), [`925d9a8`](https://github.com/en-dash-consulting/n-dx/commit/925d9a846e35ca8cbd98084ff5aa0152bc486f99), [`545d611`](https://github.com/en-dash-consulting/n-dx/commit/545d611c9a47a372ada5e9b65f2a48d034d37482), [`b9570fd`](https://github.com/en-dash-consulting/n-dx/commit/b9570fd2d7528c6e315f1a1fc6b3aa33e8537da2), [`925d9a8`](https://github.com/en-dash-consulting/n-dx/commit/925d9a846e35ca8cbd98084ff5aa0152bc486f99)]:
  - @n-dx/sourcevision@0.4.6
  - @n-dx/llm-client@0.4.6
  - @n-dx/rex@0.4.6
  - @n-dx/web@0.4.6
  - @n-dx/hench@0.4.6

## 0.4.5

### Patch Changes

- [#222](https://github.com/en-dash-consulting/n-dx/pull/222) [`75fe836`](https://github.com/en-dash-consulting/n-dx/commit/75fe8361174f0913d21b8cb7d393dca05cf5fa0f) Thanks [@endash-shal](https://github.com/endash-shal)! - reduce code size, improve skills for claude

- [#236](https://github.com/en-dash-consulting/n-dx/pull/236) [`6bdf00b`](https://github.com/en-dash-consulting/n-dx/commit/6bdf00b7af631518bbb829bb89160638b500507b) Thanks [@endash-shal](https://github.com/endash-shal)! - init changes to readmes, and startup messages

- Updated dependencies [[`75fe836`](https://github.com/en-dash-consulting/n-dx/commit/75fe8361174f0913d21b8cb7d393dca05cf5fa0f), [`7dc2319`](https://github.com/en-dash-consulting/n-dx/commit/7dc231981c78861a0ab5b3e4cefee1e940d474ea), [`6bdf00b`](https://github.com/en-dash-consulting/n-dx/commit/6bdf00b7af631518bbb829bb89160638b500507b)]:
  - @n-dx/sourcevision@0.4.5
  - @n-dx/llm-client@0.4.5
  - @n-dx/hench@0.4.5
  - @n-dx/rex@0.4.5
  - @n-dx/web@0.4.5

## 0.4.4

### Patch Changes

- [#233](https://github.com/en-dash-consulting/n-dx/pull/233) [`a31403d`](https://github.com/en-dash-consulting/n-dx/commit/a31403d8438cfea90f87abff1caf70f92d07e64c) Thanks [@dnaniel](https://github.com/dnaniel)! - Fix: include `self-heal-confirm.js` in the published `@n-dx/core` tarball.
  The file exists in source and is imported by `cli.js` (line 50), but was
  missing from `package.json`'s `files` array, so 0.4.3 published without
  it and `ndx` crashed at startup with
  `ERR_MODULE_NOT_FOUND: Cannot find module … self-heal-confirm.js`.

  Because the changeset config groups all six `@n-dx/*` packages as
  `fixed`, this patch bumps the whole set to 0.4.4 — the other five
  packages republish unchanged but at the new version.

- Updated dependencies []:
  - @n-dx/rex@0.4.4
  - @n-dx/hench@0.4.4
  - @n-dx/sourcevision@0.4.4
  - @n-dx/llm-client@0.4.4
  - @n-dx/web@0.4.4

## 0.4.3

### Patch Changes

- [#229](https://github.com/en-dash-consulting/n-dx/pull/229) [`2a754b2`](https://github.com/en-dash-consulting/n-dx/commit/2a754b21efed8738ce798eb1cc231d34e668efa0) Thanks [@dnaniel](https://github.com/dnaniel)! - Republish via npm Trusted Publishing. 0.4.2 was bumped in source but never
  made it to the registry because the original NPM_TOKEN-based publish in
  the Release run for [#227](https://github.com/en-dash-consulting/n-dx/issues/227) returned E404. Workflow now uses OIDC; this
  changeset moves all six packages to 0.4.3 so they get published with
  provenance attestation.
- Updated dependencies [[`2a754b2`](https://github.com/en-dash-consulting/n-dx/commit/2a754b21efed8738ce798eb1cc231d34e668efa0)]:
  - @n-dx/hench@0.4.3
  - @n-dx/llm-client@0.4.3
  - @n-dx/rex@0.4.3
  - @n-dx/sourcevision@0.4.3
  - @n-dx/web@0.4.3

## 0.4.2

### Patch Changes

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

- Updated dependencies [[`29bd146`](https://github.com/en-dash-consulting/n-dx/commit/29bd14608135ee9b0ae1168f77226113436da67a), [`29bd146`](https://github.com/en-dash-consulting/n-dx/commit/29bd14608135ee9b0ae1168f77226113436da67a), [`29bd146`](https://github.com/en-dash-consulting/n-dx/commit/29bd14608135ee9b0ae1168f77226113436da67a), [`f966861`](https://github.com/en-dash-consulting/n-dx/commit/f9668613ebf031ebb1417903157ab5dc277b16a0), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`d278f05`](https://github.com/en-dash-consulting/n-dx/commit/d278f0506c94ae8bce068f770caa450e07a3330e), [`29bd146`](https://github.com/en-dash-consulting/n-dx/commit/29bd14608135ee9b0ae1168f77226113436da67a), [`f966861`](https://github.com/en-dash-consulting/n-dx/commit/f9668613ebf031ebb1417903157ab5dc277b16a0), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`29bd146`](https://github.com/en-dash-consulting/n-dx/commit/29bd14608135ee9b0ae1168f77226113436da67a), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`d85139f`](https://github.com/en-dash-consulting/n-dx/commit/d85139fab48b4ad66d5b6b1619243b505b96f0fc), [`f966861`](https://github.com/en-dash-consulting/n-dx/commit/f9668613ebf031ebb1417903157ab5dc277b16a0), [`f966861`](https://github.com/en-dash-consulting/n-dx/commit/f9668613ebf031ebb1417903157ab5dc277b16a0), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8)]:
  - @n-dx/web@0.4.2
  - @n-dx/llm-client@0.4.2
  - @n-dx/hench@0.4.2
  - @n-dx/rex@0.4.2
  - @n-dx/sourcevision@0.4.2

## 0.4.1

### Patch Changes

- [#201](https://github.com/en-dash-consulting/n-dx/pull/201) [`d512d05`](https://github.com/en-dash-consulting/n-dx/commit/d512d05fe8726aafa635f04b98275dc2520482e4) Thanks [@endash-shal](https://github.com/endash-shal)! - Adding auto-changing llm models for long runs, self-heal improvements and bug fixes.

- Updated dependencies [[`d512d05`](https://github.com/en-dash-consulting/n-dx/commit/d512d05fe8726aafa635f04b98275dc2520482e4)]:
  - @n-dx/llm-client@0.4.1
  - @n-dx/hench@0.4.1
  - @n-dx/rex@0.4.1
  - @n-dx/web@0.4.1
  - @n-dx/sourcevision@0.4.1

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
  - @n-dx/sourcevision@0.4.0
  - @n-dx/llm-client@0.4.0
  - @n-dx/hench@0.4.0
  - @n-dx/rex@0.4.0
  - @n-dx/web@0.4.0

## 0.3.4

### Patch Changes

- [#197](https://github.com/en-dash-consulting/n-dx/pull/197) [`3aabfef`](https://github.com/en-dash-consulting/n-dx/commit/3aabfefc59c0e6246767e1af0ee4e0ddf0ce8307) Thanks [@endash-shal](https://github.com/endash-shal)! - added more documentation changes

- Updated dependencies [[`3aabfef`](https://github.com/en-dash-consulting/n-dx/commit/3aabfefc59c0e6246767e1af0ee4e0ddf0ce8307)]:
  - @n-dx/sourcevision@0.3.4
  - @n-dx/llm-client@0.3.4
  - @n-dx/hench@0.3.4
  - @n-dx/rex@0.3.4
  - @n-dx/web@0.3.4

## 0.3.3

### Patch Changes

- [#194](https://github.com/en-dash-consulting/n-dx/pull/194) [`e1dbec6`](https://github.com/en-dash-consulting/n-dx/commit/e1dbec68bd350dc15293fbf473b0c285a09c4f04) Thanks [@endash-shal](https://github.com/endash-shal)! - Fix `ndx` crashing on launch with `ERR_MODULE_NOT_FOUND: ./pair-programming.js`. The file is now included in the published `@n-dx/core` package's `files` array; previously `cli.js` imported a file that was excluded from the tarball.

  Docs: add an **Existing project onboarding** guide for adopting ndx into a repo with real history, expand the **Quickstart** with screenshots of `ndx init` / `analyze` / `plan` / `status` / `work`, and add a `@n-dx/core` package README so the npm landing page is no longer empty.

- Updated dependencies [[`700f356`](https://github.com/en-dash-consulting/n-dx/commit/700f356b146864e2aacafd9f0cace42a7942add8)]:
  - @n-dx/web@0.3.3
  - @n-dx/rex@0.3.3
  - @n-dx/hench@0.3.3
  - @n-dx/sourcevision@0.3.3
  - @n-dx/llm-client@0.3.3

## 0.3.2

### Patch Changes

- [#186](https://github.com/en-dash-consulting/n-dx/pull/186) [`015b06a`](https://github.com/en-dash-consulting/n-dx/commit/015b06ad9fde134cee0f9a45e4fb310fa7a5fddd) Thanks [@endash-shal](https://github.com/endash-shal)! - new PRD structure and smaller fixes

- Updated dependencies [[`015b06a`](https://github.com/en-dash-consulting/n-dx/commit/015b06ad9fde134cee0f9a45e4fb310fa7a5fddd), [`907c5fe`](https://github.com/en-dash-consulting/n-dx/commit/907c5fe8ace0139ab44f323f6a411ed35abb1363), [`9237f50`](https://github.com/en-dash-consulting/n-dx/commit/9237f509d505659f134f52a9effa6a4f9666fe48)]:
  - @n-dx/hench@0.3.2
  - @n-dx/rex@0.3.2
  - @n-dx/web@0.3.2
  - @n-dx/sourcevision@0.3.2
  - @n-dx/llm-client@0.3.2

## 0.3.1

### Patch Changes

- [#172](https://github.com/en-dash-consulting/n-dx/pull/172) [`c1e1f5f`](https://github.com/en-dash-consulting/n-dx/commit/c1e1f5f19acba2990c63c3ffc6cb8016d52c233b) Thanks [@dnaniel](https://github.com/dnaniel)! - Fix `ndx` binary crashing on npm install due to missing files in the published tarball

  - `packages/core/package.json` `files` array was missing `assistant-integration.js` and `codex-integration.js`
  - `cli.js` statically imports `assistant-integration.js`, which in turn statically imports `codex-integration.js`, so the resolution failure happened at module load before any error handling could run
  - Verified via `npm pack --dry-run`: tarball now ships 25 files, and the transitive static-import graph from `cli.js` resolves cleanly

- Updated dependencies []:
  - @n-dx/rex@0.3.1
  - @n-dx/hench@0.3.1
  - @n-dx/sourcevision@0.3.1
  - @n-dx/llm-client@0.3.1
  - @n-dx/web@0.3.1

## 0.3.0

### Minor Changes

- [#158](https://github.com/en-dash-consulting/n-dx/pull/158) [`29a1fb0`](https://github.com/en-dash-consulting/n-dx/commit/29a1fb0185570191173a08dec78476e7a43ad10f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Vendor-neutral assistant integration layer for ndx init

  - Add assistant-integration orchestration that provisions Claude and Codex surfaces independently of the active LLM vendor
  - Add init-llm module with interactive provider/model selection via enquirer (flag > config > prompt precedence)
  - Add vendor-specific model flags (--claude-model, --codex-model) that persist independently
  - Fix MCP server re-registration: remove before re-add so ndx init is idempotent
  - Surface MCP registration error details in init summary instead of silent failures
  - Integrate child-lifecycle process tracking and signal handlers from main
  - Add machine-local config support (.n-dx.local.json) for CLI paths and other per-machine settings

### Patch Changes

- [#167](https://github.com/en-dash-consulting/n-dx/pull/167) [`9ce5ee5`](https://github.com/en-dash-consulting/n-dx/commit/9ce5ee50f9c2a8f90099f2a0fed17475441d55c7) Thanks [@endash-shal](https://github.com/endash-shal)! - more documentation additions and sourcevision token optimizations

- [#164](https://github.com/en-dash-consulting/n-dx/pull/164) [`b9d59f2`](https://github.com/en-dash-consulting/n-dx/commit/b9d59f2da1653066a53068ef3f244f443c5ea615) Thanks [@dnaniel](https://github.com/dnaniel)! - Fix `cli.timeouts.<command>` being silently ignored when stored as a string

  - `ndx config cli.timeouts.work <ms>` now stores the value as a number (numeric-shaped strings and `"true"`/`"false"` are auto-coerced when setting a brand-new key)
  - `resolveCommandTimeout` accepts numeric strings defensively, so existing configs that were written as strings by earlier versions start working without a re-set
  - `ndx init` runs a new config-repair pass that rewrites known-numeric paths (`cli.timeoutMs`, `cli.timeouts.*`, `web.port`) as proper numbers and reports what was repaired

- [#165](https://github.com/en-dash-consulting/n-dx/pull/165) [`60c684e`](https://github.com/en-dash-consulting/n-dx/commit/60c684e42a97f12c22ee83a0ad299ade64c57589) Thanks [@endash-shal](https://github.com/endash-shal)! - Added more documentation, small fixes and increased base timeout

- [#168](https://github.com/en-dash-consulting/n-dx/pull/168) [`04c8310`](https://github.com/en-dash-consulting/n-dx/commit/04c8310e0ea15eb329b4839b71518d015f5f755f) Thanks [@endash-shal](https://github.com/endash-shal)! - Added more codex fixes, added full codex integration and other smaller fixes

- Updated dependencies [[`9ce5ee5`](https://github.com/en-dash-consulting/n-dx/commit/9ce5ee50f9c2a8f90099f2a0fed17475441d55c7), [`04c8310`](https://github.com/en-dash-consulting/n-dx/commit/04c8310e0ea15eb329b4839b71518d015f5f755f), [`60c684e`](https://github.com/en-dash-consulting/n-dx/commit/60c684e42a97f12c22ee83a0ad299ade64c57589), [`04c8310`](https://github.com/en-dash-consulting/n-dx/commit/04c8310e0ea15eb329b4839b71518d015f5f755f)]:
  - @n-dx/sourcevision@0.3.0
  - @n-dx/llm-client@0.3.0
  - @n-dx/hench@0.3.0
  - @n-dx/rex@0.3.0
  - @n-dx/web@0.3.0

## 0.2.3

### Patch Changes

- [#155](https://github.com/en-dash-consulting/n-dx/pull/155) [`46184f2`](https://github.com/en-dash-consulting/n-dx/commit/46184f2130fef7c6394a2dba1581e3c350b3b817) Thanks [@endash-shal](https://github.com/endash-shal)! - model and quality of experience improvements

- Updated dependencies [[`46184f2`](https://github.com/en-dash-consulting/n-dx/commit/46184f2130fef7c6394a2dba1581e3c350b3b817)]:
  - @n-dx/sourcevision@0.2.3
  - @n-dx/llm-client@0.2.3
  - @n-dx/hench@0.2.3
  - @n-dx/rex@0.2.3
  - @n-dx/web@0.2.3

## 0.2.2

### Patch Changes

- [#153](https://github.com/en-dash-consulting/n-dx/pull/153) [`b99f8a7`](https://github.com/en-dash-consulting/n-dx/commit/b99f8a7d2a0055fbed57acc04e8a2df21bfa92b7) Thanks [@dnaniel](https://github.com/dnaniel)! - Immersive animated init experience with Ink TUI framework

  - Walking T-Rex mascot with shaded pixel art (half-block fg/bg color technique)
  - Ink-based animated UI with React components (htm/react for JSX without build step)
  - Braille spinners for each init phase, smooth animation via child process offloading
  - Sourcevision fast analysis (--fast) runs during init for immediate codebase data
  - Graceful degradation: static fallback for non-TTY, --quiet mode, NO_COLOR support
  - Actionable next-steps menu with CLI commands and skill suggestions
  - New dependencies: ink, react, htm

- [#138](https://github.com/en-dash-consulting/n-dx/pull/138) [`deb1b73`](https://github.com/en-dash-consulting/n-dx/commit/deb1b731a25ae3b97e833ecff82b5fa5e9045bba) Thanks [@endash-shal](https://github.com/endash-shal)! - This change optimizes some code, adds timeouts and big fixes for major use cases. No new functionality is added.

- Updated dependencies [[`deb1b73`](https://github.com/en-dash-consulting/n-dx/commit/deb1b731a25ae3b97e833ecff82b5fa5e9045bba)]:
  - @n-dx/sourcevision@0.2.2
  - @n-dx/llm-client@0.2.2
  - @n-dx/rex@0.2.2
  - @n-dx/web@0.2.2
  - @n-dx/hench@0.2.2

## 0.2.1

### Patch Changes

- Updated dependencies [[`6c88d23`](https://github.com/en-dash-consulting/n-dx/commit/6c88d237f83594c4877f0f975b383e880fd656bf)]:
  - @n-dx/hench@0.2.1
  - @n-dx/rex@0.2.1
  - @n-dx/web@0.2.1
  - @n-dx/sourcevision@0.2.1
  - @n-dx/llm-client@0.2.1

## 0.2.0

### Minor Changes

- [#120](https://github.com/en-dash-consulting/n-dx/pull/120) [`e14ea38`](https://github.com/en-dash-consulting/n-dx/commit/e14ea3841297390ba2a7b1ee589e1e422425ec5e) Thanks [@dnaniel](https://github.com/dnaniel)! - Extract @n-dx/core into packages/core/ as a proper workspace package. Fixes workspace:\* dependency leak that prevented npm installation.

### Patch Changes

- Updated dependencies []:
  - @n-dx/rex@0.2.0
  - @n-dx/hench@0.2.0
  - @n-dx/sourcevision@0.2.0
  - @n-dx/llm-client@0.2.0
  - @n-dx/web@0.2.0
