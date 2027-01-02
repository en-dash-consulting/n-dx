# @n-dx/sourcevision

## 1.0.5

### Patch Changes

- Updated dependencies [[`986d303`](https://github.com/en-dash-consulting/n-dx/commit/986d303cf029a56715ec02c368ca201d0c287630), [`457c887`](https://github.com/en-dash-consulting/n-dx/commit/457c887ef49bd9c1950a3862e972e77fe5f7ec31), [`ab27c3a`](https://github.com/en-dash-consulting/n-dx/commit/ab27c3aa6d2c23ab16949b104e051bdec0bf9cf3), [`cd1b12e`](https://github.com/en-dash-consulting/n-dx/commit/cd1b12ed2b1437a31493aa3e2e6df188931c8db0), [`c6fb2ec`](https://github.com/en-dash-consulting/n-dx/commit/c6fb2ec3585a239426f5d3132d97f85240f95a5d), [`d714813`](https://github.com/en-dash-consulting/n-dx/commit/d714813b6218d8991d608d23237cff96ec0597ad)]:
  - @n-dx/llm-client@1.0.5
  - @n-dx/lang-kit@1.0.5

## 1.0.4

### Patch Changes

- [#1301](https://github.com/en-dash-consulting/n-dx/pull/1301) [`4488c78`](https://github.com/en-dash-consulting/n-dx/commit/4488c78b551e09ee9212eba7913b635c22bc2f80) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Costs of new Claude usage in `ndx usage`, `ndx analyze` and the dashboard are higher, because 1-hour cache writes are now charged at 2x the input price.
  
  They were priced at the 5-minute rate, 1.25x the input price. Usage recorded before this change does not say how long a cache write was kept, so it keeps the 5-minute price. Token counts and token budgets are unchanged. A dollar budget (`budget.cost` in the rex config) may be reached sooner.
  
  The cost of a PRD item, as `get_token_usage` reports it, now includes the cache tokens of runs saved by `ndx work`. Those were counted as tokens but cost nothing, so item costs rise for older runs too. The dashboard's cost for an analysis in progress now includes cache tokens as well.

- [#1261](https://github.com/en-dash-consulting/n-dx/pull/1261) [`2cf2d13`](https://github.com/en-dash-consulting/n-dx/commit/2cf2d13fcf35003e5c6dd5e419f222ff02fdeda4) Thanks [@dependabot](https://github.com/apps/dependabot)! - Internal: development-only dependency updates with no behavior change.
  
  `typescript` ^7.0.2 → ^7.1.2 (every package listed here), `playwright` / `@playwright/test` ^1.65.2 → ^1.66.1 (graview-face, web), and `@types/react` ^19.3.3 → ^19.3.4 (graview-face).

- [#1263](https://github.com/en-dash-consulting/n-dx/pull/1263) [`e30f182`](https://github.com/en-dash-consulting/n-dx/commit/e30f18203eb84b2daca339cff4a0d845fc39c403) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze` now removes `.sourcevision/zones/` folders, nested sub-zone folders included, for zones the scan no longer finds, so a retired zone no longer reads as current.
  
  Before, a top-level folder survived whenever any sub-zone anywhere shared its name, and folders below the top level were never checked. Pruning now runs level by level: a folder stays only when a zone at that level writes to it, and a zone with no sub-zones keeps no `zones/` folder. A linked folder (symlink or junction) under `.sourcevision/zones/` is never read, removed or written through: analyze leaves it in place and warns with its path.

- [#1272](https://github.com/en-dash-consulting/n-dx/pull/1272) [`0ced14d`](https://github.com/en-dash-consulting/n-dx/commit/0ced14d19973a1bc6d9d26f573959e1aa34bc0d5) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `sourcevision analyze` and `ndx init` build the call graph much faster on large repositories; the analysis output is unchanged.
  
  A call not resolved through imports is now checked against the calling file's own functions only, instead of searching every function analysed so far, and each JavaScript or TypeScript file is parsed once for the call graph instead of twice.

- [#1265](https://github.com/en-dash-consulting/n-dx/pull/1265) [`0204551`](https://github.com/en-dash-consulting/n-dx/commit/0204551e947343fbf8ef048449acbc8d259ea5cc) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: tests that start processes retry their temp-directory removal, so a Windows `EBUSY` at teardown no longer fails a passing test.
  
  One helper, `tests/temp-dir.mjs`, retries 10 times 100 ms apart, then warns on Windows for a lock error (`EBUSY`, `EPERM`, `ENOTEMPTY`) and throws for anything else; the package helpers delegate to it. The branch-health integration tests wait for the git commands they started before removing anything. `tests/e2e/temp-dir-removal-policy.test.js` fails a test file that starts a process, directly or through one of the repository's process wrappers, and removes a directory recursively without retrying.
- Updated dependencies [[`4488c78`](https://github.com/en-dash-consulting/n-dx/commit/4488c78b551e09ee9212eba7913b635c22bc2f80), [`b998cf8`](https://github.com/en-dash-consulting/n-dx/commit/b998cf8641484714f024d655632d32aba1f21c04), [`1c908ff`](https://github.com/en-dash-consulting/n-dx/commit/1c908ffd920fa6842142f3bdb6cbcc5188ebcb70), [`a75295b`](https://github.com/en-dash-consulting/n-dx/commit/a75295ba493cb0da6c0e1469a43889931390f02a), [`d39d897`](https://github.com/en-dash-consulting/n-dx/commit/d39d89775fcdc549d96507fbacd1cd62fcd5de3e), [`2cf2d13`](https://github.com/en-dash-consulting/n-dx/commit/2cf2d13fcf35003e5c6dd5e419f222ff02fdeda4), [`fd2d9dd`](https://github.com/en-dash-consulting/n-dx/commit/fd2d9ddd3790a09a20cc0619126685151c0a7c64), [`16121a9`](https://github.com/en-dash-consulting/n-dx/commit/16121a9a868e2e54e6f6060aae07891135c0612c), [`a1af654`](https://github.com/en-dash-consulting/n-dx/commit/a1af654ee903615fe0cafe9227c880b7802fcee1), [`0204551`](https://github.com/en-dash-consulting/n-dx/commit/0204551e947343fbf8ef048449acbc8d259ea5cc)]:
  - @n-dx/llm-client@1.0.4
  - @n-dx/lang-kit@1.0.4

## 1.0.3

### Patch Changes

- [#1256](https://github.com/en-dash-consulting/n-dx/pull/1256) [`ec02f6d`](https://github.com/en-dash-consulting/n-dx/commit/ec02f6dd9656a21e66ded3d48f2522e25c8b725c) Thanks [@dependabot](https://github.com/apps/dependabot)! - Dependency updates with no intended behavior change.
  
  `@anthropic-ai/sdk` ^1.20.0 → ^1.24.0 (llm-client, hench), `@modelcontextprotocol/sdk` ^1.32.2 → ^1.32.3 (rex, sourcevision, web), `web-tree-sitter` 0.27.2 → 0.27.3 (lang-runtime), and `react-router-dom` ^7.18.7 → ^7.18.8 and `vite` ^8.4.1 → ^8.4.5 (graview-face).
- Updated dependencies [[`55dd59d`](https://github.com/en-dash-consulting/n-dx/commit/55dd59d81f50148dbad65b09101cafdeffd9a83e), [`ec02f6d`](https://github.com/en-dash-consulting/n-dx/commit/ec02f6dd9656a21e66ded3d48f2522e25c8b725c)]:
  - @n-dx/llm-client@1.0.3
  - @n-dx/lang-kit@1.0.3

## 1.0.2

### Patch Changes

- [#1109](https://github.com/en-dash-consulting/n-dx/pull/1109) [`08e5d80`](https://github.com/en-dash-consulting/n-dx/commit/08e5d80d8c3d8900cf1ee40d05fff4599c09c82e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze --help` and `sv analyze --help` now list `--narrate` and say what the default mode, `--narrate`, `--fast` and `--deep` each send to a model.
  
  A new "Model use" section says that the default run sends code facts to the configured model: file paths and roles, the zone structure, each file's leading doc comment and the project's rule documents, but never whole source files. `--fast` sends nothing. `--deep` analyses each sub-package first and adds no model use of its own. `ndx analyze --help` also lists `--wait` now, and no longer describes `--deep` as AI enrichment.

- [#1109](https://github.com/en-dash-consulting/n-dx/pull/1109) [`ceb7b7c`](https://github.com/en-dash-consulting/n-dx/commit/ceb7b7cf8e54a0256e1f26ead099bb49072d9b7a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze` now runs in a repository `ndx init` never touched, and writes nothing outside its own output folder.
  
  The output folder is created where init would put it: `.ndx/sourcevision/`, or `.sourcevision/` beside legacy `.rex`, `.hench` or `.n-dx.json` state. `ndx status`, `ndx work` and the other commands that need init still refuse such a repository.
  
  `sv init` and `sv analyze` no longer append to the project's `.gitignore`. The machine-local `.cache/` is ignored by a `.gitignore` inside the output folder instead, and `sv reset` adds `.backup/` to that file rather than replacing it. Existing projects gain that one file on their next analysis; projects set up with `ndx init` already ignore the cache from the root.
  
  In a repository with no rex or hench state, vendor-CLI calls made during `ndx analyze` are logged to `<output folder>/.cache/claude_commands.log` rather than `claude_commands.log` at the root, unless `NDX_CLI_LOG_PATH` is set. The run no longer reports such a repository as "Project setup incomplete".

- [#1205](https://github.com/en-dash-consulting/n-dx/pull/1205) [`f8a66d9`](https://github.com/en-dash-consulting/n-dx/commit/f8a66d9af743e39b2c65c30ad5c09704a4a07593) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Internal: update `ora` to 10 (rex, sourcevision) and `pdfkit` to 0.21 (sourcevision). No change to commands, output or reports.

- [#1206](https://github.com/en-dash-consulting/n-dx/pull/1206) [`51039f1`](https://github.com/en-dash-consulting/n-dx/commit/51039f122f0fe3e7d9702b681a3ce46c696d4e39) Thanks [@ryrykeith](https://github.com/ryrykeith)! - In n-dx Desktop for macOS, analysis no longer loads language packs from `~/.ndx/packs`, and `sv pack add` refuses.
  
  The app runs only the code it ships with. Go is built in and works as before. Java, PHP, Python and Terraform files get inventory only, and analysis says so once per run instead of suggesting `ndx sv pack add`. To analyse those languages, start a hub from a terminal with an `ndx` you installed; the app joins it. The standalone `ndx` and npm installs are unchanged.

- [#1210](https://github.com/en-dash-consulting/n-dx/pull/1210) [`ec0dc4c`](https://github.com/en-dash-consulting/n-dx/commit/ec0dc4c19cbff14bc8986ed66ed4d5918295ed66) Thanks [@dependabot](https://github.com/apps/dependabot)! - Internal: development-only dependency updates with no behavior change.
  
  Development only: `@types/pdfkit` 0.17.6 → 0.17.7 (sourcevision) and `jsdom` 31.2.0 → 31.3.0 (sourcevision, web).

- [#1110](https://github.com/en-dash-consulting/n-dx/pull/1110) [`18657d8`](https://github.com/en-dash-consulting/n-dx/commit/18657d88d50f5942eee8c4ffa52fcbc93fe08cbb) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Every analysis file `sv analyze` writes (`imports.json`, `zones.json`, `outbound.json`, `readiness.json`, `config.json`, `legacy.json` and the rest) now carries a top-level `schemaVersion`.
  
  It is the same version `manifest.json` carries. `sv validate` still accepts files written before the field existed. Output stays canonical: two analyses of an unchanged repository write byte-identical files.

- [#1110](https://github.com/en-dash-consulting/n-dx/pull/1110) [`0eaf19e`](https://github.com/en-dash-consulting/n-dx/commit/0eaf19ed2c240d1e87f86eb6e94a90d33a0b8510) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `manifest.json` now lists the language packs that ran in the analysis, as `packs: [{ id, version }]` sorted by id.
  
  A pack is listed only when it loaded and ran over files of its language: an installed pack with nothing to read, or one that degraded, is left out, and `[]` means no pack ran. Manifests written before the field existed still validate.

- [#1258](https://github.com/en-dash-consulting/n-dx/pull/1258) [`cd0a6a8`](https://github.com/en-dash-consulting/n-dx/commit/cd0a6a8b0a909436308cd7ca664ebf0e03af84df) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Test-only: every package e2e test that starts an n-dx CLI now builds the child's environment with the hermetic test harness.
  
  The last files on the spawn policy's exemption list are converted and the list is gone, and llm-client's credential store test now starts the credentials CLI and its writer processes through the harness too. The policy test fails any package e2e file that starts one of our CLIs, by a path it recognizes, without `hermeticEnv` or `withHarnessEnv`; it now also recognizes a `"cli/<name>.js"` path joined onto a dist directory held in a variable.

- [#1110](https://github.com/en-dash-consulting/n-dx/pull/1110) [`aef5587`](https://github.com/en-dash-consulting/n-dx/commit/aef5587aa05cd938859a83bd64d7b881e39982b9) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `imports.json` `summary.parseIssues` now has an entry for every language pack that ran, with zero counts when it parsed every file cleanly.
  
  A pack that did not run has no entry, and the field is absent only in analyses made before it existed or when no pack ran. A tree-sitter pack's `parse` report is now returned on every run that is not degraded, with empty lists when all files are clean. A clean parse prints no `[<pack>-parse]` line, as before.

- [#1110](https://github.com/en-dash-consulting/n-dx/pull/1110) [`57483e8`](https://github.com/en-dash-consulting/n-dx/commit/57483e83ccbbcd2a3ef7bd17d7b405101a6c7eb7) Thanks [@ryrykeith](https://github.com/ryrykeith)! - With the PHP pack, `sv analyze` now writes `sites.json`: every dynamic and database-fed PHP site, file by file, instead of only the first five locations in a console notice.
  
  Each site has its notice code (`php-dynamic-include`, `php-host-include`, `php-dynamic-exec`, `php-dynamic-dispatch`, `php-db-exec`, `php-db-dispatch`), construct, line and column. An include lists the files it could load: at most 50, with the total and `truncated: true` past that. A database-fed site lists the tables and `table.column` names it reads, never row data or values. The file carries `schemaVersion`, is byte-identical across runs, and is not written (a stale one is removed) when no site is found. The console notices are unchanged.

- [#1110](https://github.com/en-dash-consulting/n-dx/pull/1110) [`90da656`](https://github.com/en-dash-consulting/n-dx/commit/90da656d118777205b6efb7f83469a6042a338c5) Thanks [@ryrykeith](https://github.com/ryrykeith)! - With the PHP pack, a script a crontab runs now has its cron schedule as a structured field in classifications.json. The field gives the schedule as the crontab writes it (`*/5 * * * *`) and the crontab's path and line. Before, the schedule appeared only in the evidence text. CLI scripts get no schedule, and older classifications.json files still load.

- [#1110](https://github.com/en-dash-consulting/n-dx/pull/1110) [`9d46761`](https://github.com/en-dash-consulting/n-dx/commit/9d46761e762c93794f512cf7e6b9ce45ab8f65ff) Thanks [@ryrykeith](https://github.com/ryrykeith)! - With the PHP pack, `sv analyze` now writes `declarations.json`: each PHP file's namespace and the classes, interfaces, traits and enums it declares, with the short name, fully qualified name and line. A class nothing imports, which imports.json never shows, is listed too.
  
  A class declared inside an `if` block is listed; an anonymous class is not. A file with no namespace has an empty `namespaces` list. The file carries `schemaVersion`, is byte-identical across runs, and is not written (a stale one is removed) when no pack reports declarations, so a repository without PHP is unchanged.

- [#1258](https://github.com/en-dash-consulting/n-dx/pull/1258) [`651f08a`](https://github.com/en-dash-consulting/n-dx/commit/651f08a64a0080de30376eb7c385a7089931d096) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx` runs its own rex when your project depends on a different `@n-dx/rex` version.
  
  In an npm install, a project's direct `@n-dx/rex` is hoisted beside core and core's own copy is nested under `@n-dx/core/node_modules`. Sourcevision, when launched by `ndx`, and the PRD status read by `ndx pair-programming` used the hoisted copy. Both now resolve `@n-dx/rex` from core first, as do core's own `sv` and `sourcevision` commands. `@n-dx/sourcevision` installed without core still uses the rex beside it.

- [#1181](https://github.com/en-dash-consulting/n-dx/pull/1181) [`b202d98`](https://github.com/en-dash-consulting/n-dx/commit/b202d9860b29ebac578209df35cb1bde5e6893d9) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Internal: routine minor and patch dependency updates; no behavior change.
  
  Runtime: `@modelcontextprotocol/sdk` ^1.32.1 → ^1.32.2 (rex, sourcevision, web), `d3-force` and `d3-selection` ^3.0.0 → ^3.0.1 (web), `web-tree-sitter` 0.27.1 → 0.27.2 (lang-runtime), `react-router-dom` ^7.1.1 → ^7.18.7 and `vite` ^8.3.4 → ^8.4.1 (graview-face). Development only: vitest 5.1, Playwright 1.65, `@types/node`, `@types/react`, `@types/react-dom`, `@types/d3-selection` and `axe-core`.

- [#1258](https://github.com/en-dash-consulting/n-dx/pull/1258) [`4050e56`](https://github.com/en-dash-consulting/n-dx/commit/4050e566be3896ae6c900688f19352d57bc1b8c4) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze`, `ndx init --no-llm`, `ndx plan --no-llm`, `ndx sv pr-markdown` and the `sv` and `sourcevision` commands of `@n-dx/core` read the PRD with your n-dx install's rex, never another `rex` on `PATH`.
  
  Action needed: run sourcevision from `@n-dx/core` (`ndx sv pr-markdown .`, or core's `sv` command) when you want PRD work in its output. `@n-dx/sourcevision` installed without core, such as a project that adds `@n-dx/sourcevision` and `@n-dx/rex` itself under pnpm, no longer reads the PRD, and its PR markdown says "No rex CLI in this install".
  
  Sourcevision used to spawn `rex tree` and `rex tree-diff` by bare name, so another checkout's or a global install's `rex` could run, at another version and with its own update check. It now runs the rex script that belongs to its own install with the current Node: the rex beside it, or the one of the `ndx` that launched it: the first of `NDX_CLI_PATH` and `N_DX_CLI_PATH` whose `ndx` would load this same sourcevision. An inherited launcher from a different install is skipped, so it no longer hides a valid one in the other variable, and on Windows a launcher path that differs only in drive-letter case still counts as this install's. When no rex of its own is found, the PR markdown's errors say so instead of reporting the PRD unreadable.
  
  `ndx pair-programming` (`ndx bicker`) now reads the PRD status it hands the agent with core's own rex too, not `rex` from `PATH`.

- [#1109](https://github.com/en-dash-consulting/n-dx/pull/1109) [`c8d446a`](https://github.com/en-dash-consulting/n-dx/commit/c8d446a6eba1b476a282a2e298d3d376b0119ea8) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `sv workspace --discover <dir>` finds the repositories under a folder, analyses each with `analyze --fast`, and aggregates them into one workspace.
  
  A repository root is a folder with `.git` (directory or file) or `.svn`. The walk never descends into a found repository and never follows a symlink; a symlink to a repository outside the folder is reported. A repository that already has an analysis of its current HEAD is not analysed again. Analyses run in child processes with no model or network call and credentials stripped from their environment, `--jobs=<n>` at a time (default 2), each stopped after `--timeout=<s>` seconds (default 600). Repositories that fail, time out or have no supported files are listed with the reason and left out; `--json` prints the found and skipped lists. The folder becomes the workspace root, so a folder that is itself a repository is refused.

- [#1109](https://github.com/en-dash-consulting/n-dx/pull/1109) [`2f5fba3`](https://github.com/en-dash-consulting/n-dx/commit/2f5fba3a34c2da9674f81df0622e2e55a731e205) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `sv workspace --add a --add b ws` now writes the members into `ws`'s config. It used to take `a`, the value of the first `--add`, as the workspace root. The command now reads its `--add` and `--remove` values first (in both the `--add a` and `--add=a` spellings), and the one argument left over is the root. A new `--root=<dir>` option names the root explicitly. Two leftover arguments, or a `--root` that names a different directory from the leftover argument, are refused with an error naming both, and nothing is written. `sv workspace --help` documents the argument order.

- [#1181](https://github.com/en-dash-consulting/n-dx/pull/1181) [`8fbeca4`](https://github.com/en-dash-consulting/n-dx/commit/8fbeca4ce07d843e9e6c1265aa2f9b3f29899047) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Internal: sourcevision's TypeScript analyzers load the TypeScript 6 compiler API from `@typescript/typescript6` instead of `typescript`.
  
  The n-dx packages now build with TypeScript 7, whose `typescript` package ships only the `tsc` binary and no compiler API. Analysis output is unchanged.
- Updated dependencies [[`f8a66d9`](https://github.com/en-dash-consulting/n-dx/commit/f8a66d9af743e39b2c65c30ad5c09704a4a07593), [`f5391f2`](https://github.com/en-dash-consulting/n-dx/commit/f5391f22f29be1aa80e6793be5bb9b8e6060eca6), [`3686383`](https://github.com/en-dash-consulting/n-dx/commit/368638327b006f10cf861e989ef72faa195eac58), [`99c684b`](https://github.com/en-dash-consulting/n-dx/commit/99c684bfbf42843446e95f593b5afbfac1772692), [`cd0a6a8`](https://github.com/en-dash-consulting/n-dx/commit/cd0a6a8b0a909436308cd7ca664ebf0e03af84df), [`aef5587`](https://github.com/en-dash-consulting/n-dx/commit/aef5587aa05cd938859a83bd64d7b881e39982b9), [`57483e8`](https://github.com/en-dash-consulting/n-dx/commit/57483e83ccbbcd2a3ef7bd17d7b405101a6c7eb7), [`90da656`](https://github.com/en-dash-consulting/n-dx/commit/90da656d118777205b6efb7f83469a6042a338c5), [`9d46761`](https://github.com/en-dash-consulting/n-dx/commit/9d46761e762c93794f512cf7e6b9ce45ab8f65ff), [`1f60f98`](https://github.com/en-dash-consulting/n-dx/commit/1f60f9883ff5dad0d44d4664faad0fcd4046ba9a), [`e1a3bcb`](https://github.com/en-dash-consulting/n-dx/commit/e1a3bcbd2b44fb713b2f92390587e54a580d4813), [`c1c977a`](https://github.com/en-dash-consulting/n-dx/commit/c1c977abd8469c93f910d7a46bf19401128e65c5), [`09a2cd9`](https://github.com/en-dash-consulting/n-dx/commit/09a2cd9a3a152698add4eb1ce65353340def55c8), [`442dd78`](https://github.com/en-dash-consulting/n-dx/commit/442dd788d6f385d01abafd185a5ccb5d6212c024), [`442dd78`](https://github.com/en-dash-consulting/n-dx/commit/442dd788d6f385d01abafd185a5ccb5d6212c024), [`7b933fe`](https://github.com/en-dash-consulting/n-dx/commit/7b933fe3c469f9eae1fe0cbf6dd4a753f040baba), [`bd9f90c`](https://github.com/en-dash-consulting/n-dx/commit/bd9f90c6099e58c758721daf2872870a6c3d9b7b), [`46011a2`](https://github.com/en-dash-consulting/n-dx/commit/46011a260ad91c033e22792aeb226a8cd0349607), [`f29e08e`](https://github.com/en-dash-consulting/n-dx/commit/f29e08e855da027f36372bc00f6b70e4984e0918), [`cc6f63f`](https://github.com/en-dash-consulting/n-dx/commit/cc6f63f42e4b716fb6adf86ff4dec3e2d3d2aaf4), [`570aa35`](https://github.com/en-dash-consulting/n-dx/commit/570aa35355b0e501f92129f67e08573e8d446c1f), [`49c5845`](https://github.com/en-dash-consulting/n-dx/commit/49c58452575d704ea86631cd03be218025383b95), [`760f47e`](https://github.com/en-dash-consulting/n-dx/commit/760f47e53926ed85d5c196f49a87dd9fd35fc47f), [`ec0a723`](https://github.com/en-dash-consulting/n-dx/commit/ec0a7230cb50aa28db643e7226e892c38585f2c7), [`06960f9`](https://github.com/en-dash-consulting/n-dx/commit/06960f902349775b76f2279f94b0b5b703abd201), [`0111262`](https://github.com/en-dash-consulting/n-dx/commit/01112620f74f0b06bc05eee06beaa0655aec9ea9)]:
  - @n-dx/llm-client@1.0.2
  - @n-dx/lang-kit@1.0.2

## 1.0.1

### Patch Changes

- Updated dependencies []:
  - @n-dx/lang-kit@1.0.1
  - @n-dx/llm-client@1.0.1

## 1.0.0

### Major Changes

- [#1160](https://github.com/en-dash-consulting/n-dx/pull/1160) [`a7cb90d`](https://github.com/en-dash-consulting/n-dx/commit/a7cb90d31c11220f57687dfa24f9a344064f7617) Thanks [@endash-shal](https://github.com/endash-shal)! - n-dx 1.0.0 is the first stable release: the public surface declared in 0.9.0 is now frozen, and a breaking change to it needs a new major version.
  
  The frozen surfaces are the PRD schema, the MCP tools of both servers, the PRD bundle format, the `.ndx/` directory layout and the commit attribution trailers. Extensions, the Graview projection and the rex TypeScript helpers stay outside the freeze.
  
  This release removes no command and changes no stored format. The entries below it in this changelog are the changes since 0.10.5; the [1.0.0 release notes](https://github.com/en-dash-consulting/n-dx/blob/main/docs/releases/1.0.0.md) give them in short, plain language, starting with the few that may need action.

### Patch Changes

- [#1101](https://github.com/en-dash-consulting/n-dx/pull/1101) [`7134911`](https://github.com/en-dash-consulting/n-dx/commit/71349115660c9bf1ac45a5a29611d5dbe58d2550) Thanks [@endash-shal](https://github.com/endash-shal)! - The Analyze page's codebase map now spans the full width under the top row, marks zones with issues "!" and lights the zones of any recommended fix you hover.
  
  The map replaces the old grid of Zones, Files, Languages, Problems, Suggestions, Architecture and Delivery & infrastructure tiles. Their content now sits in the two tiles above it, "Codebase at a glance" and "Recommended fixes". The Problems, Suggestions, Zones, Files and Architecture pages keep their routes.
  
  Hovering a recommended fix lights the zones it names on the map. When it names no zone the map draws, or acting on it adds files or directories (extracting, splitting, a missing test script or pipeline step), a note beside the map says so. A problem or suggestion that a listed next step already groups is listed only as that step. Problems, suggestions and architecture findings keep their enrichment gates, and the list names the pass that unlocks them.
  
  The embedded isometric map accepts two more host messages: `issues` (zone id to `"warn"` or `"crit"`) puts a "!" on each block that is or holds a listed zone, and `lit` (zone ids, or `null`) lights those blocks and dims the rest.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`0cfeb30`](https://github.com/en-dash-consulting/n-dx/commit/0cfeb308efc47fe3504756429776581df86efe46) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx ci` now passes when a directory it cannot list is in a `ci.restrictedImports` rule's `excludeDirs`: the sourcevision step skips that directory too, instead of failing with `EACCES`.
  
  The sourcevision step receives each such directory through the new, repeatable `ndx analyze --exclude-dir=<dir>` (also `sourcevision analyze --exclude-dir=<dir>`), which keeps every file walk in that analysis out of the directory. An excluded directory is passed on when it, or any directory under it, cannot be listed, so excluding a readable `data/` that holds an unreadable `data/db/` is enough. An excluded directory whose whole tree can be listed is still analysed, so analysis output does not change for projects that merely scope an import rule.
  
  `--exclude-dir` takes a directory relative to the project root. An absolute path, a drive letter, a `..` segment or the root itself is rejected with an error before anything is written. With `--deep`, each sub-package analysis skips the excluded directories under it.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`de53735`](https://github.com/en-dash-consulting/n-dx/commit/de53735bf09d356c63da581fd52100b6eb6bc86f) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx analyze` now maps C# in `callgraph.json`, so god functions, hub functions and hotspot files are reported on .NET projects.
  
  Methods, constructors, properties, indexers, operators and local functions are listed with the calls they make. A call is placed in a file through the types the C# import graph already resolves: a static `Type.Method()` through the type, an instance `field.Method()` through the type the file declares the field, parameter or local with, and a call on the file's own types to the file itself. A call on a `partial` type, whether `Type.Member()` or a bare `Member()` inside the type, lands in the part that declares the member. As in the JavaScript and TypeScript graph, `new T(…)` is not a call edge. Calls inside interpolated strings are not seen.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`a315c79`](https://github.com/en-dash-consulting/n-dx/commit/a315c79c80071604479ad052435d23cd74bde1a1) Thanks [@endash-shal](https://github.com/endash-shal)! - Clicking a zone marked "!" on the Analysis page's Codebase map now filters Recommended fixes to that zone, as clicking it in the visuals tile does.
  
  The embedded isometric map (`ndx iso` in embed mode, and the `/iso-map` skill's script) tells its host page which block the user clicked or picked with Enter, as an `ndx-iso-select` message. The dashboard accepts it only from the map's own frame, and filters only to a marked zone some fix touches, so the list is never filtered to nothing. Clicking still opens the zone's details in the map, and double-clicking still opens it; a second click on the same zone keeps the filter.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`ae552f7`](https://github.com/en-dash-consulting/n-dx/commit/ae552f7576e5ddf896adb17fca524f985cc82a42) Thanks [@endash-shal](https://github.com/endash-shal)! - On Windows, `ndx`, the dashboard and the agent no longer run a `git`, `gh` or other program committed in the project in place of the one on PATH.
  
  Action needed: on Windows, a project command run through `cmd.exe` that starts a script in the project root by bare name, such as `gradlew test` or `build.bat`, needs a `.\` prefix (`.\gradlew test`), as it already does in PowerShell.
  
  Windows looks in the working directory before PATH when it runs a bare command name. Every n-dx entry point (`ndx`, `hench`, `rex`, `sourcevision`, the dashboard server and `ndx graview`) now sets `NoDefaultCurrentDirectoryInExePath` when it starts, so that lookup is off in the process and in every program it starts. The git helpers that answer for a working directory (HEAD, branch, worktree list and root, common git directory, tracked-file checks) also run git by the absolute path PATH gives, so they are covered when another program calls them.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`32f47d4`](https://github.com/en-dash-consulting/n-dx/commit/32f47d441dfd22eae76d53178071765adefd7f06) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx analyze` now classifies a file a language pack marks as an entry point (a PHP script run by cron) as `entrypoint`, even when its folders look like a utility library, such as `app/lib/core/`.
  
  A pack signal is read from the file's content, so the archetype it supports is now the primary one whatever the path scores of the others; the path-based archetype stays a secondary one. Files without pack signals are classified as before.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`522d244`](https://github.com/en-dash-consulting/n-dx/commit/522d2443552b620c3b957deb6b373abb7e5807f8) Thanks [@endash-shal](https://github.com/endash-shal)! - `ndx analyze` on a PHP repository now inventories a `cache/` directory whose PHP sits one folder down, and skips a docroot's `vendor/` (such as `public/vendor/`) when the repository root has a `composer.json`.
  
  Before, `includes/cache/drivers/file.php` was dropped because `includes/cache/` held no `.php` file directly, and a Composer app's `public/vendor/` (Laravel's published package assets) was inventoried as JavaScript source. A Symfony environment cache is still skipped, recognised by its compiled container rather than its name, so a custom environment such as `app/cache/staging/` is skipped like `prod/` and `dev/`; so is a Twig or Doctrine file cache (`cache/3f/3f2a….php`). Both are skipped inside a `cache/` that is kept for its own source too. `tmp/` is still kept only by a `.php` file directly inside it. Any other `vendor/` with no `composer.json` beside it is still inventoried, including Laravel's published view and translation overrides in `resources/views/vendor/` and `lang/vendor/`, and a hand-copied library in a repository with no `composer.json`.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`0302c34`](https://github.com/en-dash-consulting/n-dx/commit/0302c34e458c49163f1dee54fca9ed9040cea9ba) Thanks [@endash-shal](https://github.com/endash-shal)! - `rex`, `hench`, and `sv` report prototype names such as `toString` as unknown commands instead of suggesting invalid orchestrator commands.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`d2a4928`](https://github.com/en-dash-consulting/n-dx/commit/d2a4928035d155e3c9b5b0fae5df8fe04b7d0c53) Thanks [@endash-shal](https://github.com/endash-shal)! - Stopping or killing the dashboard now stops the runs and jobs it started, including a vendor CLI or test runner they ran through a shell.
  
  Graceful shutdown (Ctrl-C, SIGTERM on POSIX) now ends every child's whole process tree, and now covers the job-tray jobs (sv analyze, self-heal, refresh, CI) as well as task runs. A server killed outright, which on Windows is every external kill, runs no shutdown: the `ndx`, `sourcevision` and `hench` CLIs it spawned (`ndx work`, `sv analyze`, self-heal, the `ndx ci`, `ndx refresh` and `ndx init` jobs, a Sidecar `ndx` command, and the epic-by-epic engine's `hench run --loop`) now hold an IPC channel to it, backed by a watch on its pid (`NDX_PARENT_PID`), and stop their own tree as soon as it goes, even when Windows has already given its pid to another process. Before, on Windows, a vendor CLI behind an npm `.cmd` shim kept running and calling the vendor after the dashboard was gone.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`af4af3b`](https://github.com/en-dash-consulting/n-dx/commit/af4af3b41f39f51e617a3fae46d1c7e390a6333c) Thanks [@endash-shal](https://github.com/endash-shal)! - The dashboard's Analysis page and the Graview product map now mark the same zones as needing work, so the map no longer misses zones the page flags.
  
  Which analysis items need work, and which zones that marks, is one sourcevision rule (`deriveNeedsWork`). The dashboard reads it from `GET /api/sv/needs-work` for its Recommended fixes, its "!" zones and its "zones needing attention" counts, and `ndx graview` sets each zone's `needsWork` and `highlighted` from it. A zone a recommended fix touches at warning or above needs work on both, including a problem past the five recommended next steps, which Graview used to leave unmarked. The rule keeps the Problems, Suggestions and Architecture views' enrichment gates: below the pass a kind of finding needs (problems 3, suggestions 4, architecture findings 2, so all of them on a `--fast` analysis), its findings are not listed and mark no zone, and Recommended fixes says which pass unlocks them. While the set has not loaded, or its request failed, the "zones needing attention" counts read "—" rather than 0, and a failed request is retried rather than kept. `sourcevision needs-work [--json]` prints the same set from the last analysis, and `ndx export` runs it to write `api/sv/needs-work.json`, so a static dashboard marks the same zones.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`5a1d39e`](https://github.com/en-dash-consulting/n-dx/commit/5a1d39eabc9194c2b9e3304b2ddc63e400c0b794) Thanks [@endash-shal](https://github.com/endash-shal)! - `sv analyze --deep` records only the root's own run in the root manifest's `lastAnalysis`, `tokenUsage` and the run history, instead of the last sub-package's phases and tokens.
  
  Each nested sub-package analysis reset the shared run ledger, so the root's record started at the last sub-package's start time and carried its phase durations and LLM tokens on top of the root's. Those tokens were then counted twice when usage was summed across packages: once in the sub-package's manifest and again in the root's. The root now resets the ledger after the sub-package analyses.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`a443c57`](https://github.com/en-dash-consulting/n-dx/commit/a443c5736e01893884b8db688daed6dd2e0c6a4d) Thanks [@endash-shal](https://github.com/endash-shal)! - `sv analyze --deep` runs the root analysis with the root's own settings again, including `sourcevision.jev.requestByteCeiling`, after the sub-package analyses.
  
  Each nested sub-package analysis re-pointed the process-wide LLM config, project directory, judgment, rerun and rule caches, and Jev request byte ceiling at that sub-package, and the root's phases then ran with the last sub-package's values. The root's settings are now re-applied before its phases.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`371d27a`](https://github.com/en-dash-consulting/n-dx/commit/371d27ada500330fa175e28abedd0ec8e050bb81) Thanks [@endash-shal](https://github.com/endash-shal)! - `sv analyze` re-runs a full import analysis when the previous `imports.json` is malformed, instead of failing with "prev.external is not iterable".
  
  A legacy or partial `imports.json` whose `edges` or `external` is not an array used to crash the incremental path unless `NDX_SV_SAFE_INCREMENTAL=1` was set. The fallback is now always on, and the variable is no longer read.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`1270a66`](https://github.com/en-dash-consulting/n-dx/commit/1270a66b83cbc81ace5512beb8bf45562bfbb848) Thanks [@endash-shal](https://github.com/endash-shal)! - `sv analyze` keeps hand-written JS or CSS as `source`, not `generated`, when its long line is a Chinese translation string or a spaced one-line data literal such as a country list.
  
  The minified-content check measured its 2,000-character line limit in bytes, so a line of about 700 CJK characters (over 2,000 UTF-8 bytes) counted as long. It now decodes the file's head as UTF-8 and counts characters. The inventory cache is rebuilt once, since the rule changed.
  
  A long line also has to look minified to count: spaces and tabs under 8% of it. A minifier strips every optional space, so real bundles and minified CSS sit near 2%, while a hand-written `["FR", "DE", …]` keeps its separators. A compact line with no spaces, such as pasted JSON, still counts.

- [#1118](https://github.com/en-dash-consulting/n-dx/pull/1118) [`339610c`](https://github.com/en-dash-consulting/n-dx/commit/339610cbec3ae56aa7cb6da1901ab573dd1f371f) Thanks [@endash-shal](https://github.com/endash-shal)! - `sv workspace` refuses a configured member that resolves outside the project, through `..` or a symlink, and names it, instead of copying that folder's analysis into this project's results.
  
  Action needed: a `sourcevision.workspace.members` entry that points outside the project (for example a sibling checkout at `../other`) now stops aggregation; move that checkout inside the project or remove the entry. Sibling checkouts are not supported as members, with no local opt-in: to aggregate one, run  from a directory that contains both.
  
  A member whose analysis directory (`.sourcevision`, or one inside a `.ndx` container) or analysis manifest resolves outside the project is refused the same way. Any other analysis file symlinked out of the project is not read, for configured and auto-detected members alike. `sv workspace --add` refuses such a member before saving the config, and `sv workspace --status` lists one as refused without reading it. Members inside the project aggregate as before.
- Updated dependencies [[`6ab6798`](https://github.com/en-dash-consulting/n-dx/commit/6ab6798bb4d4e494ae64b4a55eb625b38353c04e), [`ceacb1c`](https://github.com/en-dash-consulting/n-dx/commit/ceacb1cddf5a97a7545cf9b272334267a413b5be), [`7fe98c9`](https://github.com/en-dash-consulting/n-dx/commit/7fe98c98da8d3ccd39f1401f964b2d9b43f6cb8c), [`16e897a`](https://github.com/en-dash-consulting/n-dx/commit/16e897aab167e3d303a73344aeeb77c95e365516), [`436d997`](https://github.com/en-dash-consulting/n-dx/commit/436d9977dbc9f7ab436132750593166fad02f20e), [`3c8cc24`](https://github.com/en-dash-consulting/n-dx/commit/3c8cc247f49175ae3e341da59bfd1c9e318f90ca), [`90a371a`](https://github.com/en-dash-consulting/n-dx/commit/90a371a9aab53857d5b595fd0ce789916f13f937), [`e1f0785`](https://github.com/en-dash-consulting/n-dx/commit/e1f07852c0f1e1dd8f43a267d4eab6489d4f505c), [`4a1547b`](https://github.com/en-dash-consulting/n-dx/commit/4a1547b24ef025184089d2b16a3369ca72661115), [`4e0ec4c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ec4cf2b1d84558ee4bac1602a324d262d3453), [`c97f235`](https://github.com/en-dash-consulting/n-dx/commit/c97f235e47ff719ecc7d0f7a59f9ff92502df2cc), [`4f16224`](https://github.com/en-dash-consulting/n-dx/commit/4f16224e9cd9e5353b20e7f0caa043e9fe0c3f92), [`3f1721d`](https://github.com/en-dash-consulting/n-dx/commit/3f1721dc7524d679a3a1056b93e15b17af90af0b), [`8fe4db4`](https://github.com/en-dash-consulting/n-dx/commit/8fe4db43877be96ddcd3cad7f23647050520242b), [`294707b`](https://github.com/en-dash-consulting/n-dx/commit/294707b0c566926f47916c4edef63d05473caa45), [`a7cb90d`](https://github.com/en-dash-consulting/n-dx/commit/a7cb90d31c11220f57687dfa24f9a344064f7617), [`ae552f7`](https://github.com/en-dash-consulting/n-dx/commit/ae552f7576e5ddf896adb17fca524f985cc82a42), [`42b09ac`](https://github.com/en-dash-consulting/n-dx/commit/42b09acefbd2f6b43bd0162721e624485efbb0a5), [`0103405`](https://github.com/en-dash-consulting/n-dx/commit/0103405670975f87ce8e75b7ce301c156ab5414e), [`6334f74`](https://github.com/en-dash-consulting/n-dx/commit/6334f7437e0a7b40578d2ffaa4fb7b56166e1fec), [`8220321`](https://github.com/en-dash-consulting/n-dx/commit/822032155e9c8b6a2d8b4a7731e25afb13658a63), [`522d244`](https://github.com/en-dash-consulting/n-dx/commit/522d2443552b620c3b957deb6b373abb7e5807f8), [`079d37f`](https://github.com/en-dash-consulting/n-dx/commit/079d37ff5c9a59b510b48c56147bc39267c19da6), [`b845420`](https://github.com/en-dash-consulting/n-dx/commit/b845420a4692302522cf1e97146d7fd0448f3433), [`b443577`](https://github.com/en-dash-consulting/n-dx/commit/b443577d69907a180f4625b2c2e3719cf95132cc), [`0547855`](https://github.com/en-dash-consulting/n-dx/commit/0547855004726514aedc2d387b621a9189036779), [`d2a4928`](https://github.com/en-dash-consulting/n-dx/commit/d2a4928035d155e3c9b5b0fae5df8fe04b7d0c53), [`fe16f13`](https://github.com/en-dash-consulting/n-dx/commit/fe16f13c8a52c565c04323c7e308e759ef1df389)]:
  - @n-dx/llm-client@1.0.0
  - @n-dx/lang-kit@1.0.0

## 0.10.5

### Patch Changes

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`c9fc650`](https://github.com/en-dash-consulting/n-dx/commit/c9fc650f18903e44ddb75c58b034bd6018340d2e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze` with TypeSafe judging now sends ambiguous `code.classify` files to the text model 40 at a time across all batches, not one call per batch, and escalates fewer files.
  
  A Jev answer of "no archetype" at probability 0.45 or above is now taken as the answer (was 0.6). On a large legacy repository the escalation pass was most of a deep run's model time, mostly in calls of one to a few files each. Analyze prints one line with the number of files escalated and the calls they took.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`3c39a05`](https://github.com/en-dash-consulting/n-dx/commit/3c39a05a8bffb6bd6bbaa8c87a03a5bd83270fdd) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx plan` and analysis report Codex CLI token usage, including cached input and measured spend from retries.
  
  Structured accounting preserves the exact final response text. Missing or malformed usage is distinguished from measured zero. Sourcevision cache tokens reach CLI and dashboard rollups, and failed completions retain measured spend.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`a01e575`](https://github.com/en-dash-consulting/n-dx/commit/a01e5753f70be4774dab4e2a0bcc673e48d13d0c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Internal: the pack contract gains language-neutral `configReads` and `flagChecks` fact kinds, and `sv analyze` writes them to a new `config.json` when a pack produces them.
  
  No pack produces them yet, so every analysis is unchanged and writes no `config.json`. The facts record keys, flag names, files, positions and the lines a flag check gates, never a value; `normalizeFlagName` gives one flag's spellings one name. The dashboard's data-file list names `config.json` so it is served and watched once it exists.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`55540e2`](https://github.com/en-dash-consulting/n-dx/commit/55540e27ad2f69222d2e24a5a7bb8aa56a289961) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze` now recognises third-party libraries copied into a repository by hand and leaves them out of zones, classification, the call graph, primary-language detection, readiness evidence and migration totals.
  
  Mark them with `sourcevision.thirdParty` globs in the project config, `--third-party=<glob>` or `--third-party-file=<path>`; well-known libraries (PHPExcel, YUI, EditArea, the AuthorizeNet SDK, TinyMCE and others) are recognised from their own headers or directory names. A `!glob` denies a match.
  
  Each such file stays in `inventory.json`, marked `thirdParty` with the reason and counted in `summary.thirdParty`, and imports into it still resolve. Analyze prints one line with the count per reason. `--include-third-party` maps them in `callgraph.json`. `sdlc-profile.json` counts their legacy constructs and dynamic code apart, under `ecosystem.<language>.thirdParty`, and an `outbound.json` call inside one is kept and marked `thirdParty`. A repository whose libraries had been read as application code gets a different, smaller zone map, by design.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`59b22c4`](https://github.com/en-dash-consulting/n-dx/commit/59b22c401d4bcc421af760f0f22f7f884a53a995) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Claude CLI calls now record their token counts, so `ndx analyze` ledgers and run costs include Claude escalations and zone enrichment instead of showing 0 tokens.
  
  The run ledger also keeps prompt-cache tokens per task class (`cacheCreationTokens`, `cacheReadTokens`, omitted when zero), prices them at the model's cache rates, and shows them as `+ N cached` in the per-class and run token lines.
  
  The current Claude CLI prints one JSON result object with its counts nested under `usage`; only top-level counts used to be read. A TypeSafe cascade run that also reached a text model now writes the startup primer instead of skipping it as "cascade mode". When stdout isn't a terminal, analyze notes on stderr, even under `--quiet`, that background zone narration continues after it exits, with the log path and `--wait`.

- [#1029](https://github.com/en-dash-consulting/n-dx/pull/1029) [`a1cf1a2`](https://github.com/en-dash-consulting/n-dx/commit/a1cf1a29169fb953a90353e0fefc23025e5592a1) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `n-dx usage` and the Token Usage dashboard preserve incomplete Hench and Sourcevision measurements instead of presenting them as measured zero spend.
  
  Sourcevision persists measurement completeness when finalizing analysis. Aggregate, model, command, time and budget reports retain missing usage diagnostics while counting recorded tokens once. Older manifests remain readable.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`41e3dec`](https://github.com/en-dash-consulting/n-dx/commit/41e3dec6a7211bf7fb354d8307ec2a801dbc8253) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze --deep` now sizes TypeSafe judgment requests to fit before sending them, and judges a finding too large on its own on trimmed evidence instead of skipping it.
  
  Typed-finding and Jev classification batches are packed so each request stays under a byte ceiling (128 KiB by default) as well as the existing count cap; set `sourcevision.jev.requestByteCeiling` in the project config to change it. A request still refused as too large is split in halves as before. A typed finding refused on its own is asked again with fixed cuts to its evidence (file headers, then declarations and exported symbols, then the file sample, then its edges); no model summarizes it. The summary line counts findings judged on trimmed evidence, and the too-large warning counts only those refused at every level. Runs whose requests already fit are unchanged.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`ec3b1f6`](https://github.com/en-dash-consulting/n-dx/commit/ec3b1f6bf7c998e2afd430324ff3421a1f9cf587) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze --deep` now judges every typed finding and classifies every file on a large repository, instead of stopping when TypeSafe refuses a request as too large.
  
  A request refused with `max_tokens_exceeded` is sent again as two halves, repeatedly, until each fits; one finding or file is never split across requests. An item still too large on its own keeps its derived severity (findings) or stays unclassified (files), with one warning giving the count. Any other TypeSafe failure behaves as before. The typed-finding summary line now counts only findings that were judged, as `N of M judged`, when some were not.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`a4bb77f`](https://github.com/en-dash-consulting/n-dx/commit/a4bb77fe7383886408471d587f687a2ff35fd137) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze` writes `.sourcevision/legacy.json` with the PHP pack: each file's version floor and every removed or deprecated construct it uses, for planning an upgrade file by file.
  
  Uses are listed by rule, status, version and line, sorted by path then position, with third-party files apart and mirror copies left out, so the per-file counts sum to `sdlc-profile.json`'s `ecosystem` totals. No code text and no URLs are written. A repository without such facts gets no `legacy.json`, and one an earlier run left is removed. The dashboard serves and watches the file once it exists.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`77faa2f`](https://github.com/en-dash-consulting/n-dx/commit/77faa2f5b6da92e66b22ec773fd5a1295f98214e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A hand-written `.js`, `.mjs`, `.cjs` or `.css` file with one long line, such as an inline data URI, is no longer treated as a minified bundle.
  
  A file whose name does not say minified is now marked `generated` by content only when lines over 2,000 characters fill at least half of its first 64 KiB. A hand-written file with one inline data URI, SVG or JSON line keeps its role and stays in `callgraph.json` and `components.json`; a bundle behind a licence banner is still generated. Name rules are unchanged, and cached inventories are recomputed.
  
  `analyze` now prints one line counting the files marked `generated` by content, naming the first three, so a wrong mark is noticed.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`5c647ef`](https://github.com/en-dash-consulting/n-dx/commit/5c647eff4109f89137dae0e49fb6b0754bc6400c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze` now leaves minified bundles out of `callgraph.json`; `--include-minified` maps them again.
  
  A file is minified when its name is `*.min.js`, `*.min.mjs`, `*.min.cjs`, `*.min.css`, `*-min.js`, `*.bundle.js` or a JS/CSS source map, or when a JS or CSS file has a line over 2,000 characters in its first 64 KiB. The inventory gives these files role `generated` wherever they sit, and still lists them. The call graph and the component catalog no longer parse files with role `generated` or `asset`, so a committed jQuery or theme bundle no longer adds hundreds of thousands of functions to `callgraph.json`. The analyze log names how many minified files were left out. `callgraph.json` covers JavaScript and TypeScript only; PHP call facts are not in it yet.
  
  Call-cycle counting no longer overflows the stack on a call chain thousands of functions deep.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`7f7a8fe`](https://github.com/en-dash-consulting/n-dx/commit/7f7a8fe8e1140f6322efb8eaa37514001eab1eb8) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze` now detects a folder that is a near-copy of another, such as a legacy `edit/` beside `app/`, and counts its identical files once.
  
  Each identical file of the copy is marked `mirrorOf` in `inventory.json` with its counterpart's path, `summary.mirrored` counts them, and analyze prints one `[mirror]` line per pair. Those files are left out of zones, classification, the call graph and migration totals; files where the copy diverged stay first-party. `sourcevision.mirrors` in the project config sets a pair (`{ "edit/": "app/" }`) or denies one (`{ "edit/": false }`).

- [#1096](https://github.com/en-dash-consulting/n-dx/pull/1096) [`f5b87db`](https://github.com/en-dash-consulting/n-dx/commit/f5b87db435673ff2b7cd145a5b97bd436d081a95) Thanks [@endash-shal](https://github.com/endash-shal)! - Test-only: every package suite can measure line, branch and function coverage with per-line hit counts, and fails below its recorded coverage floor.
  
  `pnpm test:coverage` runs each package's new `test:coverage` script, which writes HTML, lcov and JSON reports to `packages/<pkg>/coverage/`. `pnpm coverage:lines <pkg>` prints how many times the suite executed each line. Shared settings live in `tests/vitest-coverage.mjs`; see TESTING.md, "Code Coverage".

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`98a2c93`](https://github.com/en-dash-consulting/n-dx/commit/98a2c939f2081fe6c3825a5c85fcd629202bfe9e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - With the PHP pack, `classifications.json` now marks a legacy PHP application's command-line and cron scripts as entry points.
  
  A script is a CLI entry point when it starts with a `#!/usr/bin/env php` or `#!/usr/bin/php` shebang, or when it sits under `bin/`, `cli/`, `cron/`, `scripts/` or `jobs/` and checks `PHP_SAPI` / `php_sapi_name()` against `'cli'` or reads `$argv`. A script that a `crontab`, `*.cron` or `cron.d/` file in the repository runs with `php` is a cron entry point. Each one is classified `entrypoint`, and its evidence says why: the shebang or check with its line, or the cron schedule as written with the crontab line. A crontab job whose script is not in the repository is reported as a notice. Without the PHP pack, `classifications.json` is unchanged.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`e5b5f90`](https://github.com/en-dash-consulting/n-dx/commit/e5b5f90b163e340230a7b241a028bc5c5f4c432b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A PHP repository that requires a feature-flag SDK in `composer.json` (`require` or `require-dev`) now scores on the readiness feature-flags dimension, with the `composer.json` line as evidence. Recognized packages include LaunchDarkly, Unleash, Flagsmith, ConfigCat, Split, GrowthBook, OpenFeature, PostHog, Statsig, DevCycle, Optimizely, Flipt, Laravel Pennant, Flagception, qandidate/toggle and opensoft/rollout. Readiness for repositories without a `composer.json` is unchanged.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`6bf5241`](https://github.com/en-dash-consulting/n-dx/commit/6bf5241853c8233ce5202eee62aefcee64ca6927) Thanks [@ryrykeith](https://github.com/ryrykeith)! - With the PHP pack, `sv analyze` marks dynamic-code sites that run or dispatch on database data and names the tables and columns they read.
  
  A site is database-driven when the code `eval` runs, or the callable `call_user_func`, `$f()`, `new $class` or `$obj->$method()` uses, comes from a query result: in the same function or top-level scope (`mysql_fetch_assoc`, `$wpdb->get_results`, `PDOStatement::fetch`, `db_query_range(…)->fetchAssoc()`, `foreach` over a result), or through repository functions and methods that return one, so Drupal 7's menu router dispatch from `menu_router` is found. Each such site lists its tables, `table.column` for a literal SELECT list (`SELECT *` gives the table alone) and the query calls the value comes from, in the new `[php-db-exec]` and `[php-db-dispatch]` notices. A parameter-fed site is never marked, and a flow the analysis cannot decide is left unmarked rather than guessed. Names and locations only, never row data.
  
  The profile's optional `ecosystem.php.dynamicCode.database` counts those sites by kind, table and column; `readiness.json` carries it. The lang-kit `DynamicCodeFact` gains an optional `database`. WordPress's `get_var`, `get_row`, `get_col` and `get_results` now count as embedded-SQL calls. A repository without the PHP pack, or without such a site, writes the same files as before.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`8aefbe2`](https://github.com/en-dash-consulting/n-dx/commit/8aefbe2a7f24f8ffc67cd1ba86e28ca93ebf33f1) Thanks [@ryrykeith](https://github.com/ryrykeith)! - With the PHP pack, `components.json` `serverRoutes` now lists a legacy PHP site's URLs: each page under its document root and each `.htaccess` front controller.
  
  A document root is a `public/`, `web/`, `htdocs/`, `www/` or `public_html/` directory holding `index.php` (one per application), else the repository root holding `index.php`. Each `.php` or `.phtml` page under it is a `GET` and `POST` route at its URL. Files named `*.inc.php`, files holding only function and class declarations, and files `.htaccess` denies (`Deny from all`, `Require all denied`, `<Files>`/`<FilesMatch>`, `RedirectMatch 403`) are left out. A `RewriteRule` or `FallbackResource` that sends requests to a PHP file is a catch-all route on that file, with its pattern as written. Each route's new `source` field names the docroot or the `.htaccess` line it came from. Without the PHP pack, `components.json` is unchanged.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`9eddb9f`](https://github.com/en-dash-consulting/n-dx/commit/9eddb9f8bcf19d50b2de8662cf11c3e84bfc8fab) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze` with the PHP pack now reads Drupal's `.module` and `.install` files, so their classes, includes and `eval` sites are reported.
  
  Before, the pack skipped them: a class declared in a `.module` file (Drupal 7's `FieldException`) became a `php:` external, and `php_eval`'s `eval` went unreported. They count as PHP only in a repository detected as PHP; elsewhere they are still not inventoried, and analysis without the pack is unchanged. Drupal's `.theme`, `.profile`, `.engine` and `.test` files are still not read.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`263d95e`](https://github.com/en-dash-consulting/n-dx/commit/263d95e1bd0d40c52b7e9bab1139a536a3b7b085) Thanks [@ryrykeith](https://github.com/ryrykeith)! - With the PHP pack, `sv analyze` reports each place PHP code runs a string as code or chooses what to run from a value.
  
  These are the parts of a legacy app that reading its files alone cannot explain, such as routes kept in a database table or PHP stored in content.
  
  Code run from a string: `eval`, `assert` with a string, `preg_replace` with the `/e` modifier and `create_function`, marked `literal` when the code is written as literals alone. Code chosen by a value: `call_user_func(_array)` and callback built-ins such as `array_map` and `usort` given a variable callable (`[$this, $name]`, never `[$this, 'save']` or a closure), `$f()`, `new $class`, `$obj->$method()` and `$class::$method()`. Each site comes with its file, line, the expression as written and the enclosing function or method, listed in the new `[php-dynamic-exec]` and `[php-dynamic-dispatch]` notices; never a value.
  
  The profile's optional `ecosystem.php.dynamicCode` counts the sites (`sites`, in `files` files) by kind (`kinds`: `exec`, `dispatch`, and `include` for the includes whose path is built at run time) and by construct (`constructs`), with `literal` exec sites counted apart; `readiness.json` carries it. The lang-kit contract gains the `dynamicCode` fact kind (`DynamicCodeFact`, `DYNAMIC_CODE_KINDS`). A repository without the PHP pack, or without such a site, writes the same files as before.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`a592749`](https://github.com/en-dash-consulting/n-dx/commit/a5927499f0f28212f41c6e494490a6c617fd5511) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze` now detects PHP repositories as PHP instead of analysing them as TypeScript, and `php` is a valid `language` setting in `ndx config` and on Settings › Project.
  
  A repository is PHP when it has a root `composer.json` (weighed by source count against other markers, as for any language), or, with no other marker, a `.php` file at its root or an `index.php` in `public/`, `web/`, `htdocs/`, `www/` or `public_html/`. A TypeScript repository with a few PHP files keeps its detection. PHP files are inventoried and classified only; no PHP pack exists yet, so imports, zones and every other artifact are unchanged for them.
  
  `.inc`, `.module` and `.install` count as PHP only in a PHP repository. There, `vendor/` is skipped only beside a `composer.json`, so hand-copied libraries in a legacy `vendor/` are inventoried, and `cache/`, `tmp/` and `.phpunit.cache/` are skipped unless they directly hold a `.php` file. `.phtml`, `.php3`, `.php4` and `.php5` files are labelled PHP in every repository.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`0a55de6`](https://github.com/en-dash-consulting/n-dx/commit/0a55de6523e6ace586a206f68cec4ad1b80d4d5d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - PHP 5 files that use `$s{0}` string offsets now keep their includes, calls and symbols, and `imports.json` reports them under `summary.parseIssues.php.legacySyntax`, not as syntax errors.
  
  The PHP 8 grammar cannot parse the curly-brace offset, so these valid legacy files used to lose facts and count as broken. The PHP pack now rewrites each offset to `$s[0]` in place, at the same length so every position is the source's, and parses again. `legacySyntax` counts the files and the rewrites by construct (`brace-offset`), and each offset still counts once as a `curly-offset` legacy construct. Short open tags and `each()` were never parse failures; they stay legacy-construct facts.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`80bcac9`](https://github.com/en-dash-consulting/n-dx/commit/80bcac989a958219ad4d4b2ad61ba1dd68f6e72b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - With the PHP pack, `sv analyze` reports each use of a PHP construct later versions removed or deprecated, and `sdlc-profile.json` and `readiness.json` count them per repository.
  
  Each rule cites the php.net page of every version it names: the migration guide from 5.6 on, the PHP 5 changelog for 5.3 to 5.5. Removed: `mysql_*`, `ereg*`/`split`, ASP and `<script language="php">` tags, call-time pass-by-reference, the `session_register` and magic-quotes functions, `mcrypt_*`, `create_function`, `each()`, `$s{0}` offsets, PHP 4 constructors, `(unset)` and `__autoload`. Deprecated: `${}` interpolation, `utf8_encode`/`utf8_decode` and likely dynamic properties. Short open tags `<?` and `==` between a non-numeric string and a number are review notices, never removals. A call of a function the repository declares itself (a polyfill) is not counted, nor is a `<% %>` JavaScript template (Underscore, EJS) inside a `<script>` element.
  
  The profile's optional `ecosystem.php.legacyConstructs` holds `files`, `uses`, `notices`, per-rule counts (`rules`) and uses by the version that removed (`removedIn`) or deprecated (`deprecatedIn`) them. The lang-kit contract gains the `legacyConstructs` fact kind (`LegacyConstructFact`, `LanguageBoundary`, `LEGACY_STATUSES`). `scripts/php-corpus-report.mjs` counts a file whose only parse errors are `$s{0}` offsets as clean, so they are not counted twice. A repository without the PHP pack, or with no such construct, writes the same files as before.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`ba31076`](https://github.com/en-dash-consulting/n-dx/commit/ba31076b239493637a5fd8fff863b681d179e9ef) Thanks [@ryrykeith](https://github.com/ryrykeith)! - With the PHP pack installed, `ndx analyze` connects PHP files to each other through Composer's autoload rules, so PHP code joins zones and the import graph.
  
  `use` imports and class references (`extends`, `implements`, trait `use`, `new`, `X::`, type hints, `catch`, `instanceof`) resolve through every `composer.json`'s PSR-4, PSR-0 and classmap autoload, then to a class declared in exactly one file, which also covers repositories without Composer. Names outside the project become `php:<first namespace segment>` externals (`php:Monolog`, or `php:Zend` for `Zend_Db_Table`); PHP's own classes and global functions never do. Includes are still reported as written and not resolved. Without the pack, every artifact is unchanged. `packages/sourcevision/scripts/php-resolve-report.mjs` measures the resolver over the PHP corpus.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`65fdd56`](https://github.com/en-dash-consulting/n-dx/commit/65fdd56f118fc85dc92bbc54516b6d9d16c47656) Thanks [@ryrykeith](https://github.com/ryrykeith)! - With the PHP pack, `outbound.json` now lists the web services and environment variables PHP code depends on.
  
  HTTP calls come from `curl_init` and `curl_setopt(…, CURLOPT_URL, …)`, `file_get_contents`, `fopen`, `file` and `get_headers` on an `http://` or `https://` URL, `fsockopen`, `new SoapClient`, and Guzzle clients and their request methods. Environment reads come from `getenv`, `$_ENV` and `$_SERVER`; request keys such as `HTTP_HOST`, `REQUEST_URI` or `SERVER_NAME` are not counted as environment variables. A target is the URL when the code spells it out (literals, constants and variables included), the variable name for an environment read, the key for a `$config['…']` value, and empty otherwise. Without the PHP pack, `outbound.json` is unchanged.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`e82bf6b`](https://github.com/en-dash-consulting/n-dx/commit/e82bf6bf3df6532b800181f4d0add3b056670a22) Thanks [@ryrykeith](https://github.com/ryrykeith)! - PHP outbound calls in `outbound.json` now name where they go when the address isn't a plain literal, instead of leaving `target` empty.
  
  A constant or `$config['a']['b']` key that the repository sets to exactly one literal value now resolves to that value, credentials dropped. A constant or config key with no single value is named, with `targetSource: config`. Anything else, such as a property, a parameter or a call result, keeps the argument as written with `targetSource: unknown`. Analyze prints one line counting targets by source.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`fa3e4a3`](https://github.com/en-dash-consulting/n-dx/commit/fa3e4a37c721a7fc427248e2973960fb9c68c50f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx sv pack add php` installs the new opt-in `@n-dx/lang-php` pack, and `ndx analyze` suggests it for PHP repositories in its `Optional packs` line.
  
  The pack parses PHP, including PHP 5 pages with `<?php … ?>` blocks between HTML, with a pinned tree-sitter-php 0.25.1 grammar. Without the pack, PHP files get inventory only and analyze output is unchanged. The grammar build script can now build a grammar from a subdirectory of its release archive.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`966597b`](https://github.com/en-dash-consulting/n-dx/commit/966597bab5a972213e5a2a12edffee0092445a6d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The opt-in PHP pack (`ndx sv pack add php`) now reads each PHP file's includes, `use` imports, declarations and calls, including PHP 5 pages with HTML between `<?php` blocks.
  
  Includes inside conditions, loops and functions are marked conditional. Imports are reported as written and not yet linked to files, so `imports.json` gains no PHP edges; with the pack installed, `ndx analyze` lists PHP among the analysed languages.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`1a0f47c`](https://github.com/en-dash-consulting/n-dx/commit/1a0f47c9b08862999ea1bf09628a43a35b17b883) Thanks [@ryrykeith](https://github.com/ryrykeith)! - PHP sites whose document root is a prefixed `htdocs` folder (`default_htdocs`, `public_htdocs`) or Plesk's `httpdocs` now get their pages and `.htaccess` front controllers in `components.json` `serverRoutes`.
  
  Only a folder named exactly `public`, `web`, `htdocs`, `www` or `public_html` used to count, so such a site had no routes at all. When no document root is found, the PHP pack now says so in one notice. Analyze prints one line counting the files served from each document root.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`f17f946`](https://github.com/en-dash-consulting/n-dx/commit/f17f94636d3a5d9ca51bb5c8615c720965bc0cc9) Thanks [@ryrykeith](https://github.com/ryrykeith)! - With the PHP pack, `sv analyze` reports the oldest PHP version each file's syntax needs, and `sdlc-profile.json` and `readiness.json` count the repository's PHP files by that version.
  
  Each rule dates one construct (namespaces, short arrays, `??`, typed properties, `match`, enums, typed class constants and the rest, PHP 5.3 to 8.3) by the php.net page that introduces it, cited in the rule: the version's migration guide from 5.6 on, the PHP 5 changelog for 5.3 to 5.5, whose guides php.net no longer hosts. The floor is syntax only: functions, extensions and configuration play no part, so it is a lower bound. Two things date nothing: what the parser's error recovery made of code it cannot parse (a PHP 5 `$s{0}` offset), and an attribute alone on its line, which PHP before 8.0 reads as a `#` comment. The lang-kit contract gains the `versionFloor` fact kind (`VersionFloorFact`, `compareLanguageVersions`); the profile's optional `ecosystem.php.versionFloors` holds `floors`, `none` and `highest`. A repository whose PHP has no dated syntax still gets the counts, with no `highest`, so an all-PHP-5 repository is not mistaken for one the pack never read. A repository without PHP files or without the PHP pack writes the same files as before.

- [#1096](https://github.com/en-dash-consulting/n-dx/pull/1096) [`624a286`](https://github.com/en-dash-consulting/n-dx/commit/624a2866587ec56dcb72b05163566b9780cfa835) Thanks [@endash-shal](https://github.com/endash-shal)! - Internal: remove dead code without changing behaviour: empty placeholder modules, unused re-export barrels and shims, unexported helpers and exports nothing imported, and unused locals in the dashboard.
  
  Removed `hench/src/tools/pr-status-trailers.ts`, `hench/src/process/exec-shell.ts`, `hench/src/types/index.ts`, `rex/src/core/compact-single-children.ts` and `sourcevision/src/analyzers/index.ts`; none had an importer. The `./dist/*` subpaths of those files no longer exist; that export is an internal escape hatch with no stability guarantee.

- [#1065](https://github.com/en-dash-consulting/n-dx/pull/1065) [`138bbd8`](https://github.com/en-dash-consulting/n-dx/commit/138bbd81fed2c7fb2d5b7c116c03fc71e1a9c775) Thanks [@endash-shal](https://github.com/endash-shal)! - Internal: refactor sourcevision without changing analysis output: shared TypeScript parsing and token accounting, zones.ts split into derivation and insight modules, and dead helpers removed.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`2f58d1c`](https://github.com/en-dash-consulting/n-dx/commit/2f58d1c309c8ee327a9209f8bff28c67bead098f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `sv analyze --fast` now makes no model or network calls: no TypeSafe (Jev) judgment requests and no `claude_commands.log` in the project, even with a TypeSafe key set.
  
  Action needed: a run that relied on Jev judgments (move, finding, fragility, typed-finding grading) while passing `--fast` gets none now; drop `--fast` to keep them.
  
  Every judgment route resolves to none under `--fast`, and a text-model call is refused, so no phase can reach a model whatever keys or config exist. The `rex tree` and `rex tree-diff` reads behind `pr-markdown.md`, and the `ps` liveness check, are no longer written to `claude_commands.log`: they are not vendor-CLI calls. `pr-markdown.md` is unchanged. `execFileSyncCli` takes `logInvocation: false` for such calls.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`74ae005`](https://github.com/en-dash-consulting/n-dx/commit/74ae0053aac3a2d49c8058849eb63475b7e0b931) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx analyze` finds mirrored folders and reads third-party headers faster on large repositories.
  
  Mirror detection indexes the inventory once instead of rescanning it for each candidate folder pair, and file headers are read 16 at a time instead of one by one. Results are unchanged.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`d4d2866`](https://github.com/en-dash-consulting/n-dx/commit/d4d28664500af935874abbc49084703d7e28871f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `sv analyze` no longer follows a symlinked directory when it looks for sub-analyses, so `--deep` never analyzes or writes outside the project.
  
  Action needed: a symlinked directory is no longer promoted as a sub-analysis. Analyze its target on its own with `sv analyze <target>`.
  
  Before, a link such as `vendor-link -> ../other-project` pulled that project's zones and file paths into this project's `zones.json` and `CONTEXT.md`, and `--deep` ran analyze inside it. Two links back to their own directory made the search branch without end, and analyze hung in the zones phase. A sub-analysis whose `.sourcevision/` resolves outside the project is now also refused.
  
  The IaC, API-contract, `go.mod` and Java package-root scans now read regular files only, as the inventory does, so a symlinked file is never read.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`d5a1113`](https://github.com/en-dash-consulting/n-dx/commit/d5a11132066197c0ad84ef4be705d975ef74f88f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `sv analyze` no longer writes a credential found in source to `.sourcevision/`: URLs lose their `user:password@`, and secret query and connection-string values become `REDACTED`.
  
  Every JSON artifact, `CONTEXT.md`, `llms.txt` and each zone's `context.md` go through one redaction, for every language. Before this, `outbound.json` wrote an HTTP target such as `curl_init('https://u:pw@host/v1')` whole, password included. Scheme, host, port, path and other parameters are kept. Secret-shaped names are `password`, `pwd`, `pass`, `secret`, `token`, `api_key`, `access_key`, `auth`, `key`, `sig`, `signature` and `credentials`, in any case, with `_`/`-` variants.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`a4f0ab9`](https://github.com/en-dash-consulting/n-dx/commit/a4f0ab91e1c6a69c86a296edb0e26bd831126f76) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `sv analyze` now reports language-pack files that do not parse cleanly, in one `[<pack>-parse]` line and in `imports.json` `summary.parseIssues`.
  
  The report counts files with syntax errors, files over the parser's 1 MiB limit, unreadable files and files that are not valid UTF-8, with up to 50 sorted example paths for each. It covers every pack the imports phase runs (PHP, Java, Go, Python). Nothing becomes fatal: facts are still read from a file with syntax errors, and a non-UTF-8 file is still parsed. When every file parses cleanly the field is absent and `imports.json` is unchanged. The field names are new and under review.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`22150df`](https://github.com/en-dash-consulting/n-dx/commit/22150df71a60690a70be66fbfc7c7a4e239453d6) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `sv analyze` no longer treats a project's own `ckeditor/` or `highcharts/` folder, or a comment naming a jQuery version, as copied-in third-party code, and logs each folder it marks.
  
  Action needed: if a copied-in library folder carries neither its banner nor its entry file and now rejoins zones, add its glob (`"js/editor/**"`) to `sourcevision.thirdParty` or pass `--third-party`.
  
  A folder named as a well-known library is marked only when a file under it carries that library's header, or the library's entry file (`ckeditor.js`, `tinymce.min.js`, `PHPExcel.php`, …) sits under it (or beside it, for PHPExcel, HTML Purifier and SimplePie). Version banners (jQuery, Highcharts, Prototype, script.aculo.us, Dojo) are matched only where the library prints them, so `// requires jQuery v1.7 or later` marks nothing.
  
  `analyze` prints one `[third-party]` line per marked folder with the library, the reason (`directory+banner`, `directory+entry`, `header`, `config`, `flag`) and, for a built-in mark, the deny glob that undoes it.

- [#1051](https://github.com/en-dash-consulting/n-dx/pull/1051) [`5e253e4`](https://github.com/en-dash-consulting/n-dx/commit/5e253e4a8e2043ddf5082703e307850f29e1a2ec) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `sv analyze` now removes a URL password that holds `/`, `?` or `#`. Before this, a URL such as `mysql://app:pa/ss@db/app` was written whole, password included. Generated passwords often hold `/`.
  
  The PHP pack's outbound targets follow the same rule. Before this, a password holding `@` or `#` could leave part of itself in the target. A base64 value ending in `=` padding (`abcKey==`) is no longer turned into `abcKey=REDACTED`.
- Updated dependencies [[`3c39a05`](https://github.com/en-dash-consulting/n-dx/commit/3c39a05a8bffb6bd6bbaa8c87a03a5bd83270fdd), [`0915a65`](https://github.com/en-dash-consulting/n-dx/commit/0915a6527b22ed5bada412d6ef89d0dfbef30a07), [`72ff8ef`](https://github.com/en-dash-consulting/n-dx/commit/72ff8efe0997769ddca7ac02a0e3f98f0e70667d), [`388ea30`](https://github.com/en-dash-consulting/n-dx/commit/388ea30de298e7db30f01f9aaf9aba2813d5dabc), [`35c3d57`](https://github.com/en-dash-consulting/n-dx/commit/35c3d574f49f8e6bcbf8b6d3ad409e04a134d6e0), [`5a62b27`](https://github.com/en-dash-consulting/n-dx/commit/5a62b2765a585347ad9e91187623817f2617c090), [`5a62b27`](https://github.com/en-dash-consulting/n-dx/commit/5a62b2765a585347ad9e91187623817f2617c090), [`1d98c43`](https://github.com/en-dash-consulting/n-dx/commit/1d98c439e2ca62fa47a5dfe27894f32a1b91b39f), [`66d672d`](https://github.com/en-dash-consulting/n-dx/commit/66d672d8eda9875885ff6cd48c5503f350d89edb), [`231b98e`](https://github.com/en-dash-consulting/n-dx/commit/231b98e2aab4c0c40dad63618137d9b5a0a1b177), [`5424d95`](https://github.com/en-dash-consulting/n-dx/commit/5424d95cff4272c252493733ced790cd198e822c), [`c225ddf`](https://github.com/en-dash-consulting/n-dx/commit/c225ddfcbca6a9ae128dbf93d86dc2dc58c33af3), [`f2a6963`](https://github.com/en-dash-consulting/n-dx/commit/f2a6963b6fb79981bf884dedc55e971b520489b5), [`a01e575`](https://github.com/en-dash-consulting/n-dx/commit/a01e5753f70be4774dab4e2a0bcc673e48d13d0c), [`59b22c4`](https://github.com/en-dash-consulting/n-dx/commit/59b22c401d4bcc421af760f0f22f7f884a53a995), [`8aefbe2`](https://github.com/en-dash-consulting/n-dx/commit/8aefbe2a7f24f8ffc67cd1ba86e28ca93ebf33f1), [`12f8590`](https://github.com/en-dash-consulting/n-dx/commit/12f85901302afb7e5aa9455cc7e2ed233681d5d4), [`0b2cff4`](https://github.com/en-dash-consulting/n-dx/commit/0b2cff4f72112b52261b2bb41eeaba48ff86d4e2), [`966bfdc`](https://github.com/en-dash-consulting/n-dx/commit/966bfdc0227f593b9040408ed048af28a3e7c14f), [`796e7f7`](https://github.com/en-dash-consulting/n-dx/commit/796e7f7277a95c20bf9baabc6a83ec47b172da9f), [`ebcfab1`](https://github.com/en-dash-consulting/n-dx/commit/ebcfab1180b813b0482ba72b0c01ecda3485dfea), [`be3ca15`](https://github.com/en-dash-consulting/n-dx/commit/be3ca157bec442233a17495296baa6b8dd20eae1), [`144a340`](https://github.com/en-dash-consulting/n-dx/commit/144a3402adafdef7674df3f7611ea5c026eefc2b), [`f5b87db`](https://github.com/en-dash-consulting/n-dx/commit/f5b87db435673ff2b7cd145a5b97bd436d081a95), [`1e55cf9`](https://github.com/en-dash-consulting/n-dx/commit/1e55cf9f2dd1eafa6176f9965cc71e174aef4695), [`98a2c93`](https://github.com/en-dash-consulting/n-dx/commit/98a2c939f2081fe6c3825a5c85fcd629202bfe9e), [`e6b640b`](https://github.com/en-dash-consulting/n-dx/commit/e6b640b9e5956116d088dc775c79159c5d9ca898), [`6bf5241`](https://github.com/en-dash-consulting/n-dx/commit/6bf5241853c8233ce5202eee62aefcee64ca6927), [`9eddb9f`](https://github.com/en-dash-consulting/n-dx/commit/9eddb9f8bcf19d50b2de8662cf11c3e84bfc8fab), [`263d95e`](https://github.com/en-dash-consulting/n-dx/commit/263d95e1bd0d40c52b7e9bab1139a536a3b7b085), [`0c31f42`](https://github.com/en-dash-consulting/n-dx/commit/0c31f4223c595c4ee0d202c64533d411e998e675), [`a592749`](https://github.com/en-dash-consulting/n-dx/commit/a5927499f0f28212f41c6e494490a6c617fd5511), [`0a55de6`](https://github.com/en-dash-consulting/n-dx/commit/0a55de6523e6ace586a206f68cec4ad1b80d4d5d), [`80bcac9`](https://github.com/en-dash-consulting/n-dx/commit/80bcac989a958219ad4d4b2ad61ba1dd68f6e72b), [`f867805`](https://github.com/en-dash-consulting/n-dx/commit/f86780564927ea637da9293cbe34bf042c167921), [`86e8aab`](https://github.com/en-dash-consulting/n-dx/commit/86e8aabd3a8923a40ba44e7ad3649a2688f17862), [`966597b`](https://github.com/en-dash-consulting/n-dx/commit/966597bab5a972213e5a2a12edffee0092445a6d), [`f17f946`](https://github.com/en-dash-consulting/n-dx/commit/f17f94636d3a5d9ca51bb5c8615c720965bc0cc9), [`6d42dbc`](https://github.com/en-dash-consulting/n-dx/commit/6d42dbce2a9121f03a6c4e7a4d23b2b490e5aaa1), [`d5e1f90`](https://github.com/en-dash-consulting/n-dx/commit/d5e1f90f795c8e042c56e003dfad9fd6e1a51198), [`a1cf1a2`](https://github.com/en-dash-consulting/n-dx/commit/a1cf1a29169fb953a90353e0fefc23025e5592a1), [`a1cf1a2`](https://github.com/en-dash-consulting/n-dx/commit/a1cf1a29169fb953a90353e0fefc23025e5592a1), [`196c89c`](https://github.com/en-dash-consulting/n-dx/commit/196c89c94357fe21bb71f97081e60799c33eb9c1), [`c38983e`](https://github.com/en-dash-consulting/n-dx/commit/c38983e92756424a1126f8b553268b07cdcff9fc), [`0248eed`](https://github.com/en-dash-consulting/n-dx/commit/0248eed741f3e48ef39b986dc88e6a7a7fb65ab4), [`1dc0110`](https://github.com/en-dash-consulting/n-dx/commit/1dc01107170e5152c4874798bacd765fa490b8f8), [`2f58d1c`](https://github.com/en-dash-consulting/n-dx/commit/2f58d1c309c8ee327a9209f8bff28c67bead098f), [`d4d2866`](https://github.com/en-dash-consulting/n-dx/commit/d4d28664500af935874abbc49084703d7e28871f), [`a4f0ab9`](https://github.com/en-dash-consulting/n-dx/commit/a4f0ab91e1c6a69c86a296edb0e26bd831126f76), [`5e253e4`](https://github.com/en-dash-consulting/n-dx/commit/5e253e4a8e2043ddf5082703e307850f29e1a2ec)]:
  - @n-dx/llm-client@0.10.5
  - @n-dx/lang-kit@0.10.5

## 0.10.4

### Patch Changes

- Updated dependencies [[`ab81666`](https://github.com/en-dash-consulting/n-dx/commit/ab81666a7198577f0d7ad48ac08986d7ef49a850), [`ae73cd2`](https://github.com/en-dash-consulting/n-dx/commit/ae73cd212bcb64ab4667f2702fbf3446348a9ba9), [`6bd923f`](https://github.com/en-dash-consulting/n-dx/commit/6bd923f35c889904e6a5caac4258857490d2f3db), [`d6b1896`](https://github.com/en-dash-consulting/n-dx/commit/d6b1896792ae0aa5af95c1d940debbf084b5fbc3), [`627f8f4`](https://github.com/en-dash-consulting/n-dx/commit/627f8f4b3158facdd176cae7d562eab8bcd9f776), [`5e1246b`](https://github.com/en-dash-consulting/n-dx/commit/5e1246b96ba207d5b1626b001524f393d7a64411), [`499490c`](https://github.com/en-dash-consulting/n-dx/commit/499490c85cb9ac06f319eb688049f7c4a97ee487), [`a6de03b`](https://github.com/en-dash-consulting/n-dx/commit/a6de03b2be31b0f40f1f15e78ce9d6f72107258d), [`85945fa`](https://github.com/en-dash-consulting/n-dx/commit/85945fa14d4b2d0ff0a835cb8c48998a7d5e328d), [`d007823`](https://github.com/en-dash-consulting/n-dx/commit/d0078230c7ada1b710f97e4cf8b7620ce5888a11), [`913d868`](https://github.com/en-dash-consulting/n-dx/commit/913d86826ac5929e9dbcb40173f93fc42510b37b), [`62ec0da`](https://github.com/en-dash-consulting/n-dx/commit/62ec0dab7a8cb18fa8306412dbb4a7b07c49e890), [`c32fbda`](https://github.com/en-dash-consulting/n-dx/commit/c32fbdaa97af98358f522adff484d6b73fd525e4), [`9bde7d5`](https://github.com/en-dash-consulting/n-dx/commit/9bde7d58dfe64816d4407fb8f809b7be23b59114)]:
  - @n-dx/llm-client@0.10.4
  - @n-dx/lang-kit@0.10.4

## 0.10.3

### Patch Changes

- [#972](https://github.com/en-dash-consulting/n-dx/pull/972) [`b3c5865`](https://github.com/en-dash-consulting/n-dx/commit/b3c5865f723aa1987ee06af7c14cbccb97598f6f) Thanks [@endash-shal](https://github.com/endash-shal)! - The Graview face shows sourcevision's isometric code map. `ndx graview emit` writes the map in embed mode beside the snapshot when the project is analyzed; the face gets a Code map page under Code, and each zone page shows the map with that zone selected. The map's embed contract gains a `focus` message (`{ type: "ndx-iso", focus: "<zone id>" }`) that opens the area scene holding a zone and selects it, expanding each ancestor in place for a sub-zone at any depth; an id the map does not draw leaves the view where it is. A project with no map shows "No code map yet": the face's door answers 404 for it rather than letting Vite serve the face's own page, and `pnpm sync` removes a map left from an earlier sync. The map is served framed by its own origin only (`X-Frame-Options: SAMEORIGIN`, `frame-ancestors 'self'`), so the face can frame it under the hub's `/x/graview-face/` mount and no other site can frame it; a render error removes an earlier map rather than leave it served.

- [#961](https://github.com/en-dash-consulting/n-dx/pull/961) [`6a55e1a`](https://github.com/en-dash-consulting/n-dx/commit/6a55e1a43e84cf20ea863dcf62b7edda1e28e576) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `ndx init` now leaves a clean tree so `ndx work` can start straight after it. In an existing git repository it commits the paths it owns under the project directory that it created or changed, plus any sourcevision output, with the n-dx trailers and without running the project's commit hooks; anything else that changed meanwhile is never committed, init paths the user had already changed are left as they were and listed in the summary, a re-init commits only what it rewrote (no empty commit), and `--no-commit` skips the commit. The hub card's Initialize runs the same path. Init now gitignores the dashboard's pid, port and spend files and the analysis caches, and drops any of them an earlier commit tracked (they stay on disk). The baseline commit after `git init` now includes `.gitattributes` and `.mcp.json` and skips paths the user's global excludes ignore instead of failing.

- [#942](https://github.com/en-dash-consulting/n-dx/pull/942) [`2947bf6`](https://github.com/en-dash-consulting/n-dx/commit/2947bf691d9891c3bd7e2f2a2e7098f6fd2681f2) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Jev availability is visible: `ndx status` prints `jev: available (env|file|helper)` or `jev: unavailable`, rex `get_capabilities` and the sourcevision manifest's `lastAnalysis` carry `jev: {available, source}`, never the key. `llm.typesafe.required: true` warns once per process when a Jev-routed call falls back to a text model, and `ndx config credentials.typesafe --test` makes one request and reports ok, rejected or unreachable with the key's fingerprint.
  
  Soft freeze: `llm.typesafe.required` and `--test` are a new `ndx config` key and flag, and `ndx status` gains a `jev` line. rex `get_capabilities` gains an additive `jev` field and the sourcevision manifest's `lastAnalysis` an optional `jev` field, so MCP output grows but no field changes or disappears.

- [#984](https://github.com/en-dash-consulting/n-dx/pull/984) [`d64421e`](https://github.com/en-dash-consulting/n-dx/commit/d64421ee2a37c0a5102d62e36c60f944b118b57a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A TypeSafe key held behind a helper command no longer reads as available before the helper has run. `ndx status` shows `jev: unverified (helper, not run; …)` and rex `get_capabilities` reports `jev: { available: null, source: "helper" }`, and neither runs the helper. `manifest.lastAnalysis.jev` records what the run's own helper call gave: `available: false` when it failed, `null` when the run never called it. Manifests written before this still validate.

- [#942](https://github.com/en-dash-consulting/n-dx/pull/942) [`aa502f6`](https://github.com/en-dash-consulting/n-dx/commit/aa502f6a067ba2cb77c8922f875ba01b235e526c) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Jev reads its TypeSafe key from the per-user credential store when `TYPESAFE_API_KEY` is not exported, so MCP servers inside a hench run, the hub and a fresh shell find it without the key reaching any child process environment. `resolveJudgmentRoute` now takes `{ env, ndxHome }` options; the new `configuredJudgmentRoute` reports the route config asks for without a key.

- [#909](https://github.com/en-dash-consulting/n-dx/pull/909) [`a3f71a2`](https://github.com/en-dash-consulting/n-dx/commit/a3f71a23b25cce01f42c3731eea2c209d61fbd0d) Thanks [@endash-shal](https://github.com/endash-shal)! - Read sqlc YAML flow-mapping entries and CRLF block lists without treating the next sql entry as a path.
- Updated dependencies [[`cfdc67c`](https://github.com/en-dash-consulting/n-dx/commit/cfdc67c6c577a9543d3aebee17ebb36b5d544fc9), [`ad6d15d`](https://github.com/en-dash-consulting/n-dx/commit/ad6d15d964cd561a8d5c97125bccd13da76c8282), [`7c74c0a`](https://github.com/en-dash-consulting/n-dx/commit/7c74c0a4ae2177c037764e88250d7da8314cceca), [`1d9d42e`](https://github.com/en-dash-consulting/n-dx/commit/1d9d42eb9e68c697b185755779f1514ce123957c), [`d273ed6`](https://github.com/en-dash-consulting/n-dx/commit/d273ed6b775380b42f73fe33461ec1bb7f1e6478), [`487b1f3`](https://github.com/en-dash-consulting/n-dx/commit/487b1f3110e6d483aa954d321ad7e2620f4cc0f5), [`9819d06`](https://github.com/en-dash-consulting/n-dx/commit/9819d060a940af8643aca5a75d56e8f33c282df8), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`00aab92`](https://github.com/en-dash-consulting/n-dx/commit/00aab92e5851881e9a1cc41c9a9da64cc8561b7b), [`a1f8c38`](https://github.com/en-dash-consulting/n-dx/commit/a1f8c38c9cb36811b1ddf1bc59bb1ad90b328d6a), [`0e1a76c`](https://github.com/en-dash-consulting/n-dx/commit/0e1a76cec65ce9dc65ec3631ff8a2e5357ac6e30), [`18f73d1`](https://github.com/en-dash-consulting/n-dx/commit/18f73d1adc74e9270393af01bd8bc08a00d58f31), [`aa24773`](https://github.com/en-dash-consulting/n-dx/commit/aa24773abcc085275cf75aee2969695500b437cf), [`c5c0b9c`](https://github.com/en-dash-consulting/n-dx/commit/c5c0b9cff96aa682dda19250eb1f9a65385ea1e0), [`4e5e18d`](https://github.com/en-dash-consulting/n-dx/commit/4e5e18d93dd694139980d4b3fc0b40c14bd4e014), [`55d304a`](https://github.com/en-dash-consulting/n-dx/commit/55d304a06b9e7547490a64e91888a9c25ac64621), [`c01c1cf`](https://github.com/en-dash-consulting/n-dx/commit/c01c1cfdd02e8140e19816cdc7532a14536b691d), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`2947bf6`](https://github.com/en-dash-consulting/n-dx/commit/2947bf691d9891c3bd7e2f2a2e7098f6fd2681f2), [`d64421e`](https://github.com/en-dash-consulting/n-dx/commit/d64421ee2a37c0a5102d62e36c60f944b118b57a), [`aa502f6`](https://github.com/en-dash-consulting/n-dx/commit/aa502f6a067ba2cb77c8922f875ba01b235e526c), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`a3c5b79`](https://github.com/en-dash-consulting/n-dx/commit/a3c5b794609a0801e17abc192c1531399a1bc3dd), [`db72033`](https://github.com/en-dash-consulting/n-dx/commit/db72033f058aac14532464b04e01bc80c07fdc15), [`52d8828`](https://github.com/en-dash-consulting/n-dx/commit/52d8828fb29763f8796e006685332bc88bd8ae8a), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`91d5b85`](https://github.com/en-dash-consulting/n-dx/commit/91d5b857fd888e1fbf76a6f995aba0662be65493), [`c772b48`](https://github.com/en-dash-consulting/n-dx/commit/c772b48ded3518371cf488f2f2c2806ba4bd0c59), [`59f8bb5`](https://github.com/en-dash-consulting/n-dx/commit/59f8bb54a2b22d65f854d3fe517969497e74aa50), [`6ade936`](https://github.com/en-dash-consulting/n-dx/commit/6ade93699652bcd8b969df739b5cfd290a60dc0e), [`e8abbbd`](https://github.com/en-dash-consulting/n-dx/commit/e8abbbd2175c9bdceb9ca71a5021724a5c6b4093), [`953ec71`](https://github.com/en-dash-consulting/n-dx/commit/953ec71697c023f82e8625120094788ac1d9c1d0), [`a545c96`](https://github.com/en-dash-consulting/n-dx/commit/a545c96e51ff6dd0200744f45c9ba787f8582d6f), [`f1b41dc`](https://github.com/en-dash-consulting/n-dx/commit/f1b41dc389d50716424882a1c4a034375806ed87), [`b640e8c`](https://github.com/en-dash-consulting/n-dx/commit/b640e8c1a54a04101455b9fedec4dd9665294c25), [`2b16b07`](https://github.com/en-dash-consulting/n-dx/commit/2b16b07f012e848dbcfeecd67a86fb2d0d53ca17), [`fc0e78c`](https://github.com/en-dash-consulting/n-dx/commit/fc0e78cdb4fb656a4c4aa493b38a224447ebb807)]:
  - @n-dx/llm-client@0.10.3
  - @n-dx/lang-kit@0.10.3

## 0.10.2

### Patch Changes

- [#891](https://github.com/en-dash-consulting/n-dx/pull/891) [`19816b7`](https://github.com/en-dash-consulting/n-dx/commit/19816b719a347f36cb8c96831089836cc62584f7) Thanks [@endash-shal](https://github.com/endash-shal)! - Correct outbound and workspace connection evidence: respect JavaScript scopes, retain configured HTTP paths, ignore Go documentation strings and SQL/cache payloads, and withhold ambiguous endpoints or repository-local infrastructure identities. Preserve YAML script bodies and nested flow collections, record executable coverage configuration, and recognize explicitly manual deployment jobs.
- Updated dependencies [[`19816b7`](https://github.com/en-dash-consulting/n-dx/commit/19816b719a347f36cb8c96831089836cc62584f7), [`e147a8f`](https://github.com/en-dash-consulting/n-dx/commit/e147a8fd658bb12dd687592b9d983a88697ebdfc), [`c5a6067`](https://github.com/en-dash-consulting/n-dx/commit/c5a6067cfe5db0239e428ecb218a0dc8f92c3a98), [`95875df`](https://github.com/en-dash-consulting/n-dx/commit/95875df8e3ddd5fb6a931df791fa6891c1c0fc07)]:
  - @n-dx/lang-kit@0.10.2
  - @n-dx/llm-client@0.10.2

## 0.10.1

### Patch Changes

- Updated dependencies [[`3668341`](https://github.com/en-dash-consulting/n-dx/commit/3668341ec83e50ded68f9697fb5880833235d8fc), [`fd0913b`](https://github.com/en-dash-consulting/n-dx/commit/fd0913b4cae9d925f39ed90b9479bdf99b974e1e), [`de8bc93`](https://github.com/en-dash-consulting/n-dx/commit/de8bc939849ed25a4376dca29ec18646cc906954), [`c101993`](https://github.com/en-dash-consulting/n-dx/commit/c101993d87650ef58470c03e85584a0ecc3a4481), [`916ed4e`](https://github.com/en-dash-consulting/n-dx/commit/916ed4e7925e23a5f0bd2c059340f733f0a975ab)]:
  - @n-dx/llm-client@0.10.1
  - @n-dx/lang-kit@0.10.1

## 0.10.0

### Patch Changes

- [#839](https://github.com/en-dash-consulting/n-dx/pull/839) [`ef16b52`](https://github.com/en-dash-consulting/n-dx/commit/ef16b523939f3f33dca5122b52130339cc303b40) Thanks [@endash-shal](https://github.com/endash-shal)! - The regex Go import parser, which handles every Go file when the Go pack's grammar is not built, no longer emits an edge to a package directory that holds no inventoried file. Such an import (a directory pruned by `.sourcevisionignore`, or one the inventory never held) is kept as an external package, as the Go pack already does. Previously the edge pointed at a node that did not exist, and the `imports-go-incremental-carryover` test failed on every checkout without the grammar.

- [#838](https://github.com/en-dash-consulting/n-dx/pull/838) [`0fc868e`](https://github.com/en-dash-consulting/n-dx/commit/0fc868e8884455bb11755ee0c1f72ba4508cc1dc) Thanks [@endash-shal](https://github.com/endash-shal)! - Infrastructure discovery no longer reads Terraform or CloudFormation files under `tests/`, `__tests__/`, `fixtures/`, `__fixtures__/`, `testdata/` or `__mocks__/` directories, matched in any case (`Tests/Fixtures/` too), so a test fixture's `.tf` file stops appearing in `infrastructure.json`, on the iso map and in the readiness profile as if it were deployed. A directory named `test` is still read, because it is a common environment name.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`331e040`](https://github.com/en-dash-consulting/n-dx/commit/331e04027029afc39db9b66722fbc1d155d538f3) Thanks [@ryrykeith](https://github.com/ryrykeith)! - inventory.json's `analysedLanguages` lists Java only when the Java pack ran. Without `@n-dx/lang-java` a Java repository no longer reports Java as analysed while imports.json has no Java edges, and an imports-only re-run (`sv analyze --phase=2`) after the pack is removed drops it.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`f0547c4`](https://github.com/en-dash-consulting/n-dx/commit/f0547c402f756734ecf85a26365141d6bc806d03) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Java's `target/`, `build/`, `out/` and `generated/` are skipped only as build output: at the project root or beside `pom.xml`, `build.gradle` or `build.gradle.kts`, never below `src/`. A Java package with one of those names (Spring's `org.springframework.aop.target`) is now in the inventory. Repositories without Java are unchanged.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`a76c462`](https://github.com/en-dash-consulting/n-dx/commit/a76c4623ca1c9917fd5ebcfdd718ca448b36500e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Java is a recognised language. A repository with `pom.xml` or a Gradle build at the root (and no other language marker) is detected as Java, `java` is a valid `language` id, and Java files get inventory roles: tests under `src/test/java` or named `*Test`/`*Tests`/`*IT`, generated output, and Maven/Gradle/Spring config such as `application-*.yml`. Detection for every other repository is unchanged.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`1c9ca5e`](https://github.com/en-dash-consulting/n-dx/commit/1c9ca5e4cfcc161657a9958887463b2f8cd37a2a) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Move language ids and configs, detection, the Go/Maven/Gradle build-file readers and the TOML/XML/YAML parsers from sourcevision into `@n-dx/lang-kit`. lang-kit's detection takes the config override and the Terraform search as arguments; sourcevision supplies both. Analysis output is unchanged.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`f47ebc5`](https://github.com/en-dash-consulting/n-dx/commit/f47ebc52247e319e1f61e6a77b13701da2c06a8e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Define the facts-out pack contract in `@n-dx/lang-kit`: per-file `FileFacts` with imports, symbols and calls produced today and routes, components, outbound calls and resources declared for later packs. sourcevision's Java, Go and SQL packs fill it through a new adapter, and the Java and Go import graph is built from the imports facts. Analysis output is unchanged.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`9ff58a3`](https://github.com/en-dash-consulting/n-dx/commit/9ff58a316861865c0cfe0237b95cbca755375f74) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add `@n-dx/lang-kit`, a foundation-tier package for language facts and the pack contract; sourcevision depends on it.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`380dd67`](https://github.com/en-dash-consulting/n-dx/commit/380dd67fce4a3a4dea57b06681fc9ad3842e0e2f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Java and Go analysis now comes from the `@n-dx/lang-java` and `@n-dx/lang-go` packs, which sourcevision loads at run time: first from the per-user pack directory (`<ndx home>/packs/<sourcevision version>/`), then from the normal install. A pack must match sourcevision's version. Without the Java pack, Java files get inventory only and one notice names the install command (`npm install --prefix <pack dir> @n-dx/lang-java@<version>`); without the Go pack, Go imports come from the regex parser. `@n-dx/lang-kit` adds the pack entry type (`LanguagePackEntry`) and the embedded-SQL table reader.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`295506c`](https://github.com/en-dash-consulting/n-dx/commit/295506cedd33d8d0d7ddaabf9b453b33a5b71413) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add the parser runtime (`@n-dx/lang-runtime`) and the Java, Go, SQL and Terraform language packs. sourcevision loads them at run time; the Go pack installs by default as an optional dependency.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`24e4dba`](https://github.com/en-dash-consulting/n-dx/commit/24e4dba1b2278c4ed2d6309e7fa6a808c5f0ffb0) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add `@n-dx/lang-python`, the package for the opt-in Python language pack. It is empty for now; the grammar, structure queries and import resolver follow.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`bcb494a`](https://github.com/en-dash-consulting/n-dx/commit/bcb494a54b15ba96c66083129f9191426bcb2b6b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The SQL grammar, its table query and the schema reader move into `@n-dx/lang-sql`, and the HCL grammar pin and build into `@n-dx/lang-terraform` (structure only; it produces no fact kinds yet). Both packs are opt-in and not wired into analysis. `@n-dx/sourcevision` ships no grammar or query. `@n-dx/lang-runtime`'s `build-grammars.mjs` now requires `--out`: each pack builds its own grammar with its `build:grammars` script.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`6095466`](https://github.com/en-dash-consulting/n-dx/commit/6095466c148ea9437f3263ebf4923c4484037799) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A missing Terraform, Java or Python pack that the project does not list in `sourcevision.packs` no longer prints a per-language warning. Instead, analyze prints one line at the end naming every such pack: `Optional packs for this repo: … — ndx sv pack add <id>`. A listed-but-missing pack, or one that is refused, invalid or fails while running, still gets a warning. A missing Go pack still warns. Analysis output does not change.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`b7ae2e1`](https://github.com/en-dash-consulting/n-dx/commit/b7ae2e13d965735747f01d882f6a96d54318bc93) Thanks [@ryrykeith](https://github.com/ryrykeith)! - An imports-only re-run (`sv analyze --phase=2`) after the Python pack is removed now drops Python from inventory.json's `analysedLanguages`, instead of keeping it from the earlier run with the pack. A full analyze, with or without the pack, writes the same inventory.json as before.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`1bb77bf`](https://github.com/en-dash-consulting/n-dx/commit/1bb77bf3a8e6935295bcc59686fe79990f7a2a73) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The Python pack resolves imports: absolute, from-import submodule or attribute, relative, src-layout and namespace-package imports become edges to project files across each project's source roots, so Python files join the import graph and zones, beside TypeScript in a mixed repository. Externals are named `python:<top-level module>`, so npm and PyPI packages of the same name stay apart; stdlib is `python:stdlib:<module>` from a pinned Python 3.13 list, and a third-party module is matched to a declared dependency by PEP 503 name only. A target imported only under `TYPE_CHECKING` is a `type` edge. Without the pack every artifact is unchanged.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`22a8d63`](https://github.com/en-dash-consulting/n-dx/commit/22a8d632eb780c0ba39340970e990d84c934bc39) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The Python pack produces `outboundCalls` through a python-clients framework pack, so a Python repository's outbound calls reach outbound.json: `requests`, `httpx` and `aiohttp` HTTP calls (module functions, sessions and clients, `async with` included), `urllib.request`, gRPC channels, confluent_kafka and kafka-python producers and consumers, pika `basic_publish`/`basic_consume`, Celery `send_task` and `os.environ`/`os.getenv` lookups. Targets are literal, env, `settings.X` config or unknown, and confidence is `certain` for an imported module or a bound client, `likely` only for `basic_publish`, `basic_consume` and `send_task` on an unknown receiver. Without the Python pack, or in a repository without Python, every artifact is unchanged.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`bf141e2`](https://github.com/en-dash-consulting/n-dx/commit/bf141e29a91a42da1b2b6c184c291650f088ef92) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The Python pack reads structure: the pinned tree-sitter-python 0.25.0 grammar, imports as written (relative dots kept, `TYPE_CHECKING` and `ImportError`-guarded imports marked, `from __future__` skipped), classes, functions, methods, decorators, module-level names and literal `__all__`, and calls; dynamic imports are counted in its notices. `ndx sv pack add python` installs it. Its imports are not resolved yet, so Python files still get no edges, and without the pack every artifact is unchanged.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`f901248`](https://github.com/en-dash-consulting/n-dx/commit/f9012480fce7578a73592eeddc371f472026fed6) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A Python project's `env`, `build` or `dist` directory is now skipped only when it is not a package: one holding `__init__.py` (poetry's `src/poetry/utils/env/`) is inventoried, while virtualenvs and build output are still skipped. This changes `inventory.json` for Python projects with such packages, whether or not the Python pack is installed; other projects are unchanged.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`7e3cded`](https://github.com/en-dash-consulting/n-dx/commit/7e3cdedf02eb5ac2ef6daeaa11e02e20ef8c8725) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The Python pack produces `routes` through FastAPI, Flask and Django framework packs, so a Python repository's routes reach components.json `serverRoutes`. FastAPI `include_router`, Flask `register_blueprint` and Django `include` are followed across files through the pack's resolver, which a framework now receives as an optional third argument to `FrameworkPack.read`. A prefix or path that is not a literal is kept as written in `${expression}` form and counted in a notice; Django REST framework router registrations are counted, not expanded. Without the Python pack, or in a repository without Python, every artifact is unchanged. Pairing call captures (lang-runtime's `callSites`, and the new `innermostEach`) is now n log n rather than quadratic in a file's size, so large files no longer take seconds per framework.

- [#838](https://github.com/en-dash-consulting/n-dx/pull/838) [`1ce57b0`](https://github.com/en-dash-consulting/n-dx/commit/1ce57b0a9f991d118247806e8f4b1a07bc6561da) Thanks [@endash-shal](https://github.com/endash-shal)! - The SDLC profile no longer reads files under `fixtures/`, `__fixtures__/`, `testdata/` or `__mocks__/` directories, matched in any case. A test fixture's `package.json`, `go.mod`, `CODEOWNERS` or pre-commit config used to count as the repository's own readiness evidence, which could raise a score for a practice the repository does not have. Test files under `tests/` still count. Readiness scores can drop after the next analysis: n-dx's own went from 88 to 74, because its feature-flag, observability and quality-gate evidence came from one test fixture.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`5036736`](https://github.com/en-dash-consulting/n-dx/commit/5036736f9c2ac584d09bab8cba121f8b531a3f3f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - sourcevision no longer depends on `web-tree-sitter` and ships no grammar or query; the parser runtime and grammars come only with the language packs it loads at run time.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`8e49fb7`](https://github.com/en-dash-consulting/n-dx/commit/8e49fb7984f76c5efc30a2b0d423e02be55aec92) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The Java pack reads Spring Boot request routes and outbound calls (RestTemplate, WebClient, RestClient, Feign, `java.net.http`, Kafka, JMS, Rabbit, gRPC channels and `System.getenv`). With the pack installed, sourcevision records them in `components.json` server routes and `outbound.json`, reading them in the same parse as Java imports. lang-kit's outbound-call fact gains an optional `confidence`, and lang-runtime's framework-pack slot is implemented.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`100afd3`](https://github.com/en-dash-consulting/n-dx/commit/100afd3d1de9bbbecf2212e35c3f45ae50fffe1b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Migration-tool detection parses `sqlc.json` as JSON, so `schema` and `queries` arrays in either version's `sql`/`packages` entries yield every path. YAML configs also read a flow list followed by a comma or spread over several lines.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`6becaf1`](https://github.com/en-dash-consulting/n-dx/commit/6becaf1a9863ea1dd585835b1755270501be5a64) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Build the tree-sitter Java grammar to WASM from a pinned release.
  
  `pnpm --filter @n-dx/sourcevision build:grammars` downloads tree-sitter-java
  0.23.5 and the tree-sitter 0.27.0 CLI binary, checks each against a SHA-256
  pinned in `scripts/build-grammars.mjs`, and writes
  `build/grammars/tree-sitter-java.wasm` (gitignored). The wasi-sdk 34.0 and
  binaryen 132 toolchains the CLI compiles with are fetched the same way, each
  checked against a per-platform SHA-256 and handed to the CLI through
  `TREE_SITTER_WASI_SDK_PATH` and `TREE_SITTER_BINARYEN_PATH`, so the CLI
  downloads nothing unverified. No Docker, emscripten or native compiler is
  needed.
  `web-tree-sitter` 0.27.0 is added as an exact-pinned dependency; no native
  addon is added. Nothing in analysis uses the grammar yet.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`796c395`](https://github.com/en-dash-consulting/n-dx/commit/796c395e3607c53378572e4af25bfe853537fa60) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Classify Go files that declare themselves generated as `generated`.
  
  A `.go` file with a `// Code generated ... DO NOT EDIT.` line before its
  `package` clause (the convention protoc, sqlc, ent, mockgen and stringer
  follow) now has role `generated` instead of `source`, even when its path
  matches no generated-file pattern. This applies when sourcevision treats
  the project as Go: a `go.mod` at the analyzed root, or a `go` language
  override. The inventory's `summary.byRole`
  moves those files from `source` to `generated`, and they
  drop out of `classifications.json`, which covers source files only.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`ee61f46`](https://github.com/en-dash-consulting/n-dx/commit/ee61f46e39a4fa763cf44bb20acbd6a8a831fdae) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `sv analyze` now builds Go import edges with the Go language pack (tree-sitter queries plus a resolver that reads `go.mod`, `go.work` and `vendor/modules.txt`) instead of the regex parser. Projects with nested modules and no root `go.mod` gain internal edges between packages that were previously reported as external imports. Imports of a required module nested under the project's own module path are now external imports, where the regex parser drew edges to project directories that do not exist. So is an import of a project directory that holds no inventoried `.go` file, such as a module `replace`d into `third_party/` or another directory the inventory skips. The pack does not parse Go files over 1 MB (generated code such as `zz_generated.openapi.go`, large `.pb.go` files, bindata); their imports come from the regex parser instead, so they keep their edges. If the Go grammar is not built or cannot run, a single notice says so and Go edges come from the regex parser as before, so no Go repository loses its import graph.

- [#833](https://github.com/en-dash-consulting/n-dx/pull/833) [`bb5c3a8`](https://github.com/en-dash-consulting/n-dx/commit/bb5c3a8242af4d0672e1abffdb2929704af8317b) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Incremental import analysis keeps Go edges again. The [#744](https://github.com/en-dash-consulting/n-dx/issues/744) carry-over guard
  accepted only edge targets that are inventoried files, but Go edges point at
  the imported package's directory, so an incremental analyze dropped every
  unchanged Go file's internal edges. A target may now be an inventoried file or
  a directory holding one; edges to a directory whose files are no longer
  inventoried are still dropped.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`1e68e16`](https://github.com/en-dash-consulting/n-dx/commit/1e68e164223627e1d987ed2a4488a4df6f47a1db) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Read Gradle builds into the in-memory build model: version catalogs (`gradle/*.versions.toml`) exactly, and plugins, string and `libs.*` dependencies, the Java toolchain and the Spring Boot version from `build.gradle(.kts)`. Values read from a script are marked `bestEffort`; computed values stay unresolved.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`94eaddd`](https://github.com/en-dash-consulting/n-dx/commit/94eaddd9b6bb7652033934bb1296f62ac64446b3) Thanks [@ryrykeith](https://github.com/ryrykeith)! - An incremental `sv analyze` reuses `inventory.json` entries only when `.sourcevision/.cache/inventory-fingerprint.json`, a hash of the sourcevision version and the merged language config, matches. The first incremental analyze after upgrading therefore rebuilds the whole inventory and writes that file. It is machine-local and safe to delete; a missing fingerprint, like `--full`, rebuilds the inventory in full.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`7806b8b`](https://github.com/en-dash-consulting/n-dx/commit/7806b8bca81d6b776f016f5ac1e98ae255867450) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `sv analyze` now builds the import graph for Java. In a Java project, `.java` files go through the Java pack's tree-sitter queries and resolver, which produce file-to-file import edges and external imports by package, named `java:<package>` so they never merge with another language's externals; JDK packages (`java.*`, `jdk.*` and the JDK's own `javax` packages) are `java:stdlib:<package>`. When several files declare one class, a reference links to the one in its own module and source set (`<module>/src/<set>/java/`), and main code never links to test code. Zones, cohesion, coupling and findings follow from those edges. If the Java grammar has not been built, Java files are inventoried only, a single notice says so, and the analysis still succeeds. Output for other languages is unchanged.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`c8e9543`](https://github.com/en-dash-consulting/n-dx/commit/c8e9543d95de373d92e0b5ab109317c870b33fc1) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add the internal Java reference resolver. It resolves single-type, wildcard, static and nested-type imports, plus same-package references that need no import, to the files that declare them, in Java's lookup order. References to packages outside the project are recorded as external, by package. The pack resolver contract now indexes the whole project once through `prepare`.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`763f08f`](https://github.com/en-dash-consulting/n-dx/commit/763f08f1b0b76322a17901d4eb00af2b39653728) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A `pom.xml` or Gradle build beside another language's marker no longer hides that language's files. Java as a secondary language skips only `target/` and `.gradle/` and flags nothing as generated, so TS, Python and Go files under `out/`, `build/` or `generated/` keep their inventory entries and import edges. Java-primary repositories are unchanged.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`0625c57`](https://github.com/en-dash-consulting/n-dx/commit/0625c57081759d7195798af283a18dc14cc8bee3) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add the internal Java language pack: tree-sitter queries for packages, imports (single, wildcard, static), type declarations with spans, method and constructor line spans, method calls with receiver and string-literal arguments, and type references, with provenance naming the grammar version and verification date.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`334737b`](https://github.com/en-dash-consulting/n-dx/commit/334737bd41f40251a6217bfc409e7558509177e1) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add the internal language-pack type and a built-in pack loader that reports grammar availability per language and degrades a language with no built grammar to inventory-only.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`6d20bd4`](https://github.com/en-dash-consulting/n-dx/commit/6d20bd4e52f04a469ba11da408c9cbdba5bf16b6) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Read Maven `pom.xml` dependencies, managed versions, BOM imports, and the Java and Spring Boot versions into an in-memory build model. Parents and BOMs outside the repository leave their versions marked unresolved.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`d29704c`](https://github.com/en-dash-consulting/n-dx/commit/d29704ccf8729095614409dddbc354afde1a4bfa) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `sv pack --help` and the sourcevision docs now say that `sv pack add --from` runs the bundle's entry module while validating it, before anything is installed, so only bundles from a trusted source should be added.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`5059d70`](https://github.com/en-dash-consulting/n-dx/commit/5059d70192fcb3a313dda6d829c66e7e39bca88f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add `sv pack add`, `pack list` and `pack remove` to install language packs into the per-user pack directory; missing-pack notices now name `ndx sv pack add <lang>`.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`1c042fb`](https://github.com/en-dash-consulting/n-dx/commit/1c042fb2f764c7153fa035c46361413b1fef94c5) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `sv pack add --from` refuses a bundle that inflates past 512 MiB as "not a usable pack bundle" instead of running out of memory.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`af2fe02`](https://github.com/en-dash-consulting/n-dx/commit/af2fe02832e7ac2e9a601a3b6983c137ab17a3ef) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `sv pack bundle` no longer follows symbolic links in the installed prefix: it leaves each one out and names it, so a link loop cannot hang it and a link out of the tree cannot copy files from elsewhere into the bundle.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`953c449`](https://github.com/en-dash-consulting/n-dx/commit/953c449983359a3ffc0e94d5c1e4e969c897b9ae) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Ship built tree-sitter grammars in the published package.
  
  `@n-dx/sourcevision` now includes `build/grammars/*.wasm`, built by the
  release workflow, so an npm install gets structure mode for Java instead of
  inventory-only. When a grammar is missing, the notice names a step the reader
  can run: `pnpm --filter @n-dx/sourcevision build:grammars` in a source
  checkout, or reinstalling n-dx for a published install.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`7c2324e`](https://github.com/en-dash-consulting/n-dx/commit/7c2324e728bd5fed0b34e0a9a0b005f072d6db4f) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Terraform files enter the inventory. In every repository, `.tf`, `.tfvars`, `terragrunt.hcl` and `*.tftest.hcl` files now get `inventory.json` entries, so `.tf` and `.tfvars` no longer appear in `summary.skippedExtensions`. A repository with a Terraform file at any depth also gains `terraform` in `manifest.languages`; Terraform is secondary beside any language marker or Java build file, and a repository with no marker keeps TypeScript primary and Terraform secondary whenever it has any source the TypeScript fallback is for; Terraform is primary only when there is none. Terraform files produce no import edges, and `infrastructure.json` is unchanged.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`faf4d18`](https://github.com/en-dash-consulting/n-dx/commit/faf4d183cfdb0d3191c688f99e8ea7d2aaf8fcad) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Recognise Terraform files (`.tf`, `.tfvars`, `terragrunt.hcl`, `*.tftest.hcl`) as the Terraform language. Changes to analysis output:
  
  - Detection: Terraform is detected at any depth. Detection walks the project with the inventory's skip sets and ignore files, so a deep Terragrunt leaf such as `live/prod/us-east-1/vpc/app/terragrunt.hcl` is counted. Any of the four file kinds counts as a Terraform marker. Terraform is a secondary language beside any language marker or Java build file. A repository with no language marker keeps TypeScript primary and Terraform secondary whenever it has any JS/TS source (or source in a language with no config), counting source under directories only JS/TS skips such as `dist/`; such source is still not inventoried. Terraform is primary only when there is no such source at all.
  - `.terraform/` skip: `.terraform/` is skipped as a vendored directory in every repository. Downloaded module code in a `.terraform/` that is not gitignored (for example `.js`, `.py` or `.sh` under `.terraform/modules/`) is no longer inventoried, even in a repository with no Terraform.
  - Roles: Terraform files get the role `config`, so classification does not read them. A Terraform file under another language's test path (such as `tests/fixtures/infra/main.tf` in a TypeScript repository) gets the role `test`. A `.tftest.hcl` name alone does not make a file a test.
  - Zones: Terraform files are left out of zone detection. Adding Terraform to a repository leaves `zones.json` unchanged. The files stay in `inventory.json`.
  - Infrastructure linking: `computeInfrastructure` never links a Terraform file as a user of the resource it declares. It recognises the same file set as the inventory, with the same case rules: `.tf` and `.tfvars` by extension in any case, `terragrunt.hcl` and `*.tftest.hcl` by exact, case-sensitive name.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`51e3582`](https://github.com/en-dash-consulting/n-dx/commit/51e35829bb4bcca200d775418daa6fad09b70ec3) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add an internal tree-sitter runner that parses a file with a language pack's grammar, runs its query files, and returns captures with positions plus whether the tree has ERROR or MISSING nodes. Grammars load once per process, trees and queries are freed, and oversized files are skipped and counted.

- [#760](https://github.com/en-dash-consulting/n-dx/pull/760) [`df60182`](https://github.com/en-dash-consulting/n-dx/commit/df601824a2589d91c43f469cdffcf777cfb9270e) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The Terraform pack now reads Terraform. `@n-dx/lang-terraform` ships structure
  queries and an in-memory model of resources, data sources, module calls, provider
  requirements, the backend, variables, outputs, locals and references. Its pack entry
  produces `resources` facts.
  
  `@n-dx/lang-kit` now lists `resources` as a produced fact kind. `ResourceFact` gains
  optional `module`, `provider`, `references` and `attributes` fields. The attributes
  are engine, engine version, runtime, image and cluster version, each kept exactly as
  written, except when the optional `instance` field is set: then an attribute may hold
  the value resolved through that module instance rather than the value as written.
  `instance` carries the call path, the root call site and, per resolved attribute, the
  `written` expression, its `confidence` and the `from` location. A resource gets one
  fact per distinct resolution. `@n-dx/lang-runtime`'s `createPackEntry` takes a
  `projectFacts` reader for fact kinds that need the whole project.
  
  In a Terraform-first repository, Terraform files under `tests/` or `test/` and
  `.tftest.hcl` files now get the test role. Repositories led by any other language
  keep their roles.
  
  With the Terraform pack installed (`ndx sv pack add terraform`), Terraform
  resources that `infrastructure.json` already lists gain optional fields: `module`
  (the module call path, absent in a root module), `provider` (`{ name, version? }`,
  the version constraint as written), `references` (ids of listed resources in the
  same module directory) and `attributes` (`engine`, `engineVersion`, `runtime`,
  `image`, `clusterVersion`). Values are as written; an attribute set through a
  module call keeps its resolved value only when every instance agrees. No resource,
  link or seam is added or removed, and without the pack `infrastructure.json` is
  unchanged. The field names are proposals for review.
  
  Terraform database resources are now a database-engine candidate source alongside
  dependencies, images and config. Those candidates stay in memory and are not
  written to any analysis artifact.

- [#846](https://github.com/en-dash-consulting/n-dx/pull/846) [`2471bd7`](https://github.com/en-dash-consulting/n-dx/commit/2471bd7263746886671f0c29cb8abe94bf28b8c1) Thanks [@endash-shal](https://github.com/endash-shal)! - The Windows spawn guard now refuses what cmd.exe would actually expand. [#790](https://github.com/en-dash-consulting/n-dx/issues/790) refused a `%NAME%` token only when `NAME` was in the environment, but cmd.exe also expands variables it computes itself (`%CD%`, `%RANDOM%`, `%CMDCMDLINE%`, the undocumented `%__APPDIR__%` and `%__CD__%`, …) and reads the name before a `:~` or `:a=b` modifier, so `%CMDCMDLINE:~-1%` slipped through and expanded to a bare `"` that ended the argument. A token carrying a line break is refused too, since cmd.exe silently drops everything after it. Every cmd.exe invocation passes `/v:off`, and sourcevision's `execFileSyncCli` is llm-client's, so there is one recipe. Those sourcevision spawns (`rex tree`, `ps`) now appear in `claude_commands.log` like every other spawn through these helpers.

- [#839](https://github.com/en-dash-consulting/n-dx/pull/839) [`0e03074`](https://github.com/en-dash-consulting/n-dx/commit/0e0307419bbbf9a6a8a0222908f523ebdfac06ea) Thanks [@endash-shal](https://github.com/endash-shal)! - Windows: no more console windows from n-dx's child processes. `exec()` and `spawnCli` in llm-client gain a `windowsHide` option that defaults to true, and every other production spawn in the monorepo passes it; a new root policy test (`windows-hide-policy`) fails any spawn that does not. The vendor-CLI log `claude_commands.log` is now gitignored by `ndx init` and discounted by hench's uncommitted-work gate, so a fresh project's first agent run no longer refuses completion over it. The Overview page's isometric hero shows its Options button again.
- Updated dependencies [[`fe61362`](https://github.com/en-dash-consulting/n-dx/commit/fe613620a2f05fd1ae1d10008ad054d865850ac2), [`ae7a6cf`](https://github.com/en-dash-consulting/n-dx/commit/ae7a6cfea0ecb476b8ff3df58dc2e7c9cec323f4), [`f0547c4`](https://github.com/en-dash-consulting/n-dx/commit/f0547c402f756734ecf85a26365141d6bc806d03), [`02fb706`](https://github.com/en-dash-consulting/n-dx/commit/02fb706ebe718b2feb133cd5c1c9134bcaf24676), [`1c9ca5e`](https://github.com/en-dash-consulting/n-dx/commit/1c9ca5e4cfcc161657a9958887463b2f8cd37a2a), [`f47ebc5`](https://github.com/en-dash-consulting/n-dx/commit/f47ebc52247e319e1f61e6a77b13701da2c06a8e), [`9ff58a3`](https://github.com/en-dash-consulting/n-dx/commit/9ff58a316861865c0cfe0237b95cbca755375f74), [`380dd67`](https://github.com/en-dash-consulting/n-dx/commit/380dd67fce4a3a4dea57b06681fc9ad3842e0e2f), [`6144a9c`](https://github.com/en-dash-consulting/n-dx/commit/6144a9cd36eb62a872b0578dda68016c01f314e9), [`4443ec0`](https://github.com/en-dash-consulting/n-dx/commit/4443ec08e1432dd0648c5e1c8f972408d3bff5c9), [`166e33f`](https://github.com/en-dash-consulting/n-dx/commit/166e33fc06eee3b00482fa5283eb0e3731af6efe), [`2b00932`](https://github.com/en-dash-consulting/n-dx/commit/2b00932c9219ba7eb18f446493e2549170aafe48), [`ec5f864`](https://github.com/en-dash-consulting/n-dx/commit/ec5f86406c203d43858144c24e0b8f73a96b64f5), [`1bb77bf`](https://github.com/en-dash-consulting/n-dx/commit/1bb77bf3a8e6935295bcc59686fe79990f7a2a73), [`bf141e2`](https://github.com/en-dash-consulting/n-dx/commit/bf141e29a91a42da1b2b6c184c291650f088ef92), [`f901248`](https://github.com/en-dash-consulting/n-dx/commit/f9012480fce7578a73592eeddc371f472026fed6), [`8e49fb7`](https://github.com/en-dash-consulting/n-dx/commit/8e49fb7984f76c5efc30a2b0d423e02be55aec92), [`df60182`](https://github.com/en-dash-consulting/n-dx/commit/df601824a2589d91c43f469cdffcf777cfb9270e), [`2471bd7`](https://github.com/en-dash-consulting/n-dx/commit/2471bd7263746886671f0c29cb8abe94bf28b8c1), [`0e03074`](https://github.com/en-dash-consulting/n-dx/commit/0e0307419bbbf9a6a8a0222908f523ebdfac06ea)]:
  - @n-dx/lang-kit@0.10.0
  - @n-dx/llm-client@0.10.0

## 0.9.1

### Patch Changes

- [#809](https://github.com/en-dash-consulting/n-dx/pull/809) [`cb236e9`](https://github.com/en-dash-consulting/n-dx/commit/cb236e93e169b0f10301f47ffa26e0bf681c9259) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Update `@anthropic-ai/sdk` to 0.133 (hench, llm-client) and `zod` to 4.6.7 (hench, rex, sourcevision, web). Both are additive releases with no change to n-dx behaviour.

- [#627](https://github.com/en-dash-consulting/n-dx/pull/627) [`8507518`](https://github.com/en-dash-consulting/n-dx/commit/8507518864af56e93cf8a6c2aad6c3bb9a9236a1) Thanks [@dependabot](https://github.com/apps/dependabot)! - Dev dependencies bumped, including vitest 5. No runtime change: the published packages ship the same code, and the one test that vitest 5 rejected (a `vi.mock` written inside a test body) now declares its mock at module scope.

- [#627](https://github.com/en-dash-consulting/n-dx/pull/627) [`00e7462`](https://github.com/en-dash-consulting/n-dx/commit/00e74627b65fe3bcc453d4330ef5d9969b82d177) Thanks [@dependabot](https://github.com/apps/dependabot)! - Production dependencies bumped: zod 4, ink 8, react 19.3, @anthropic-ai/sdk 0.131, @modelcontextprotocol/sdk 1.32.1 and pdfkit 0.20. TypeScript stays on 6.x because sourcevision parses source with its compiler API, which TypeScript 7 does not ship, and preact stays on 10.x until its web test and leave-guard changes are worked through. Schemas move to zod 4's two-argument `z.record`; reserved and loosely-typed state keys are declared optional, since zod 4 no longer treats a missing `z.unknown()` key as optional; and the SDLC evidence list keeps its at-least-one rule as a tuple so it still infers the non-empty type.

- [#741](https://github.com/en-dash-consulting/n-dx/pull/741) [`70f49fa`](https://github.com/en-dash-consulting/n-dx/commit/70f49fa920586f70243c1089d33c5394e33f9f6e) Thanks [@endash-shal](https://github.com/endash-shal)! - `rex recommend --accept` and `rex analyze --accept` now serve a v2 PRD, creating a change per proposal instead of refusing. A v2 tree has no container above a change, so the proposal hierarchy does not cross: only the deepest node that names work becomes a change — a feature's tasks, or the feature when it proposed none, or the epic when it proposed no features. The run's epic and its zone+category features are not created.
  
  Each change goes through the same `rex add` door, so it lands in the Inbox needing placement and the rules rank the capability or constraint it amends or touches, printed with the `rex change place` line that records it. That is sourcevision's one door into the product map.
  
  The baseline a v1 accept writes — the items a scanner marks completed because the code already does them — is not written on v2. That is the product layer, which `rex migrate-plan` establishes and a change amends; `analyze` reports how many proposals it skipped for that reason rather than opening them as pending work nobody will do.
  
  Sourcevision's pull-request markdown no longer parses `.rex/prd.md` or `.rex/prd.json` directly. The epic resolver read them itself and fell back from one to the other; both are legacy formats a folder-tree or v2 project does not have, and the read was wrapped in a `catch` returning "no PRD". No user saw an empty Completed Work section from this: the only code path reaching it, `resolveWorkedEpicTitlesForRange`, has no caller. This removes the legacy parse from that helper — part of retiring the direct reads — so a future caller does not inherit the bug. It now goes through the same `rex tree --format=json` spawn the branch work collector uses.

- [#741](https://github.com/en-dash-consulting/n-dx/pull/741) [`35a5632`](https://github.com/en-dash-consulting/n-dx/commit/35a5632bc20dbb8e80d186330aad55395f2591b5) Thanks [@endash-shal](https://github.com/endash-shal)! - Re-run decisions are judgments rather than hashes. On a cascade re-run, Jev is asked per changed zone whether the delta alters what a maintainer would say about its purpose, boundaries or risks — at or above 0.7 the zone is re-narrated, at or below 0.3 its description stands, in between it is kept and named as unconfirmed — and per previously-judged finding whether it still holds, carrying it forward, lowering its confidence to the probability, or dropping it as resolved below 0.3. Both go in one request per batch over one shared zone state, and a finding Jev could not decide is named in the zone's own narration call to confirm or refute. The content and header hashes remain as a pre-filter, so an unchanged zone is never asked about. Pass 0 and unjudged findings keep the content-hash rule. Counts land on `manifest.lastAnalysis.rerun` and the CLI prints one `[rerun]` line; resolved findings are logged to `.sourcevision/.cache/rerun-log.jsonl`. Inert without `TYPESAFE_API_KEY`.

- [#741](https://github.com/en-dash-consulting/n-dx/pull/741) [`9edf876`](https://github.com/en-dash-consulting/n-dx/commit/9edf8765d3b822e9cd93597900682af894bfb5fe) Thanks [@endash-shal](https://github.com/endash-shal)! - Zone judgments see what the code calls itself, and findings point at files. A zone's evidence now carries the symbol names its inbound import edges name, the exported top-level declarations of its sampled files, and its test file names, fed to the naming, fragility, heuristic and finding-evidence requests; a run with neither an import graph nor a project directory produces the state it always did. Zone names gain three candidates beside the directory ones — the subject its exported symbols share (`StandupService`, `StandupRepo`, `useStandup` → "Standup"), the title of the nearest README, and the package description — deduplicated against each other. Six finding kinds are now derived from the graph and anchored on the edges that produced them: layering violation, cycle member, hub file, test-only module, dead export, and a cross-zone crossing that bypasses the target's entry points; each is judged against those same edges, standing at or above 0.7 and dropping to `info` at or below 0.3. The per-zone cohesion, coupling, breadth and entry-point-width lines they replace now emit at `info`, since they restate a metric and name no file. Finally, a project's own architecture rules are extracted once from `CLAUDE.md`, `ARCHITECTURE.md`, `AGENTS.md` or `hints.md` — cached by document hash — and each cross-zone edge class is checked against them, with a confirmed violation becoming an `anti-pattern` that quotes the line it breaks. Extraction runs only with enrichment, never under `--fast`: `hints.md` is one of those sources and analyze writes it on init, so every project has at least one document and "a repository that declares none makes no call" was never true of a fast run. All judging is inert without `TYPESAFE_API_KEY`; the findings and their anchors are produced either way.

- [#746](https://github.com/en-dash-consulting/n-dx/pull/746) [`273148b`](https://github.com/en-dash-consulting/n-dx/commit/273148b94449bd07dd5e299d8480d3e2f94bc933) Thanks [@dnaniel](https://github.com/dnaniel)! - C# projects get a real import graph ([#743](https://github.com/en-dash-consulting/n-dx/issues/743)). `.cs` files are resolved through the types they declare and the `using` directives that bring them into scope: block and file-scoped namespaces, `partial` types across files, `global using`, `using static`, aliases and attribute names all resolve to the declaring file. ASP.NET WebForms markup (`.aspx`, `.ascx`, `.master`, `.ashx`, `.asmx`) is inventoried and linked to its code-behind, master page, registered user controls and `Inherits`/`Class` type. A `*.sln` or `*.csproj` within three levels of the root marks a C# project, `csharp` is accepted as the `language` override, and when several languages are present the primary is chosen by counting source files three levels deep rather than at the top level only, ignoring minified JavaScript.
  
  Incremental analysis no longer carries forward call-graph functions and edges, import edges, or component definitions from files that have left the inventory ([#744](https://github.com/en-dash-consulting/n-dx/issues/744)). A path added to `.sourcevisionignore` after an earlier analysis was not a deletion against the previous inventory, so its stale entries survived and produced false critical "God function" findings about ignored files.
  
  WebForms code-behind classes are scoped to their page. Copy-pasted pages that each declare `partial class _Default` are separate classes in a Web Site project, so they no longer link to each other or form false circular chains; a page's own `.aspx.cs` and `.aspx.designer.cs` parts still pair, and partial classes elsewhere still link every part.
  
  Zone detection damps files imported by a large share of the project (base pages, data services, shared models), so feature folders that all lean on the same hubs are zoned by folder rather than by who uses the hub. The zone algorithm version is bumped, so existing partitions are re-derived. A first analysis now records a partition review, and a zone holding more than half the files is reported even when its sub-zones are balanced.
  
  Findings from earlier enrichment passes are no longer dropped by later ones. Content hashes were keyed to the enriched zone ids by array position, which put each hash under another zone's id whenever enrichment reordered zones; every carried global finding then read as stale.
  
  The isometric map zooms faster on a trackpad pinch and slightly faster on ⌘/Ctrl + scroll; no single wheel event zooms more than 2×.

- [#694](https://github.com/en-dash-consulting/n-dx/pull/694) [`d0398e5`](https://github.com/en-dash-consulting/n-dx/commit/d0398e50aa2749b6384d3e5e9f4b5a602b80d73d) Thanks [@endash-shal](https://github.com/endash-shal)! - Test-only: fixture git repositories take their identity, line-ending and signing config from one gitconfig that the shared vitest setup writes and points `GIT_CONFIG_GLOBAL` at, instead of two to five `git config` spawns per repository. hench's `initGitFixtureRepo` is now a bare `git init`. No production code changed.

- [#694](https://github.com/en-dash-consulting/n-dx/pull/694) [`8228a7e`](https://github.com/en-dash-consulting/n-dx/commit/8228a7eb48c34ea6eb394a1b56d2736c7e759553) Thanks [@endash-shal](https://github.com/endash-shal)! - Test-only: each package's vitest config splits its files into a shared-worker project and an isolated one for files that mock modules or globals, through `tests/vitest-isolation.mjs`. Same tests, less per-file worker and module-graph cost. No production code changed.

- [#694](https://github.com/en-dash-consulting/n-dx/pull/694) [`173f13e`](https://github.com/en-dash-consulting/n-dx/commit/173f13e17743c32f839c1619fc221e7d8c584148) Thanks [@endash-shal](https://github.com/endash-shal)! - Test-only: vitest keeps console output for failing tests and drops it for passing ones (`silent: "passed-only"`). A green run of the monorepo no longer prints thousands of lines of task briefs, init summaries and fixture warnings. No production code changed.
- Updated dependencies [[`02aa8af`](https://github.com/en-dash-consulting/n-dx/commit/02aa8afe08842e6d56b65f52d3364007485b72c2), [`0fa0251`](https://github.com/en-dash-consulting/n-dx/commit/0fa0251bb16de71d69aabbe9243a86bf2325dadb), [`1923d4d`](https://github.com/en-dash-consulting/n-dx/commit/1923d4d06a947f1d6b296acbf7418e694c304cad), [`cb236e9`](https://github.com/en-dash-consulting/n-dx/commit/cb236e93e169b0f10301f47ffa26e0bf681c9259), [`8507518`](https://github.com/en-dash-consulting/n-dx/commit/8507518864af56e93cf8a6c2aad6c3bb9a9236a1), [`d7c49c3`](https://github.com/en-dash-consulting/n-dx/commit/d7c49c3927f08f5743f43274034dee29f6843ecb), [`2cd2e40`](https://github.com/en-dash-consulting/n-dx/commit/2cd2e40b5927eb23a9633aaddc37bbce559c3101), [`090e111`](https://github.com/en-dash-consulting/n-dx/commit/090e111efc45edac8a0bcdf420fd55b2baabc117), [`0562de4`](https://github.com/en-dash-consulting/n-dx/commit/0562de42cb52dda567b9b1358d987e380519b51a), [`65731af`](https://github.com/en-dash-consulting/n-dx/commit/65731afcf429ea011d2bb1ee4e5f537a6739b0e4), [`00e7462`](https://github.com/en-dash-consulting/n-dx/commit/00e74627b65fe3bcc453d4330ef5d9969b82d177), [`8228a7e`](https://github.com/en-dash-consulting/n-dx/commit/8228a7eb48c34ea6eb394a1b56d2736c7e759553), [`173f13e`](https://github.com/en-dash-consulting/n-dx/commit/173f13e17743c32f839c1619fc221e7d8c584148), [`7a6eeab`](https://github.com/en-dash-consulting/n-dx/commit/7a6eeabfe2a97d511ebbc980f0e1155134e88d48), [`e41d31f`](https://github.com/en-dash-consulting/n-dx/commit/e41d31fff91f9599ffc1e85d38cf1fad8da9e162), [`c357d36`](https://github.com/en-dash-consulting/n-dx/commit/c357d364ff0609368c12f8a797e468960fed53f6), [`6f9db39`](https://github.com/en-dash-consulting/n-dx/commit/6f9db391476e7a2afff41389cb7f6d6dd85f6fa1)]:
  - @n-dx/llm-client@0.9.1

## 0.9.0

### Patch Changes

- [#569](https://github.com/en-dash-consulting/n-dx/pull/569) [`c1af698`](https://github.com/en-dash-consulting/n-dx/commit/c1af6987f02b0620edea263c4415fa1219b03d4e) Thanks [@endash-shal](https://github.com/endash-shal)! - Close every known dependency vulnerability ahead of the release.
  
  `pnpm audit` reported two critical and three high advisories. One was reachable from shipped code: `@modelcontextprotocol/sdk` 1.30.0 (GHSA-6qxp-vccf-f47h, an OAuth client that could send credentials to an authorization server the MCP server chooses), a direct dependency of rex, sourcevision and web. It moves to 1.32.0.
  
  The other four are transitive and are pinned with overrides in the same style as the existing ones: `proxy-addr` ≥ 2.0.8 (GHSA-jqcg-44mw-7w3h, IP spoofing — reached from shipped code through the MCP SDK's express), plus three that only ever load in development tooling — `shell-quote` ≥ 1.11.0 (GHSA-pqg4-j6r4-53mv, via `@changesets/cli`) and `vue` ≥ 3.5.42 with `source-map-js` ≥ 1.2.2 (GHSA-g2v6-rqmx-r4w6 and GHSA-68fv-2mgg-jv7q, both via vitepress's docs build).
  
  `pnpm audit` now reports no known vulnerabilities.

- [#588](https://github.com/en-dash-consulting/n-dx/pull/588) [`1dfc0c7`](https://github.com/en-dash-consulting/n-dx/commit/1dfc0c7e7947ffa6054cb6ef9efc214805253a16) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Each package's full build now ends by writing `dist/.build-stamp.json`, a hash of the source it compiled. The repository's affected test gate uses it to tell a current build from a stale one by content rather than by file times, so a partial build no longer hides stale compiled code and an identical-content rewrite no longer demands a rebuild.
   The stamp is excluded from the published tarballs.

- [#599](https://github.com/en-dash-consulting/n-dx/pull/599) [`168b80c`](https://github.com/en-dash-consulting/n-dx/commit/168b80c1edfe45f408cedb75d6ca0efc2cbc8e29) Thanks [@endash-shal](https://github.com/endash-shal)! - Report repo identity and scan counts on `GET /api/status`, and name the repository on each hub card.
  
  The sv section of the status response gains `repo` (the analysis manifest's repo identity), counts for `outbound` and `infrastructure`, and `readiness` — an explicit `null` until the SDLC readiness scorer exists, so the field is part of the contract now rather than a second response shape later. Every field is present on an unanalysed project, carrying null or zero instead of being absent.
  
  The hub's `ProjectCard` carries `repoName` and `remoteHost`, and the home page shows them under each card's title. A project's registered name is the worktree's; the repo name is the repository's, so two worktrees of one repository now read as what they are. The hub still makes no direct read of any `.sourcevision/` path — all of this arrives through the child's HTTP API.
  
  `RepoIdentity`, `InfrastructureData` and its members are exported from `@n-dx/sourcevision` and re-exported through web's `domain-gateway.ts`.

- [#532](https://github.com/en-dash-consulting/n-dx/pull/532) [`eff0f79`](https://github.com/en-dash-consulting/n-dx/commit/eff0f79db748ee2ec71c27abbde166fdcfbfc722) Thanks [@ryrykeith](https://github.com/ryrykeith)! - The Jev client and its judgment cache move from sourcevision into `@n-dx/llm-client`, so rex can ask judgment-shaped questions without importing a sibling domain package. Behaviour, the cache file location and its format are unchanged. Per-call ledger accounting, which a foundation-tier module cannot reach upward for, is now an injection seam: sourcevision registers its run ledger through `setJevObserver` when `sv analyze` starts.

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

- [#596](https://github.com/en-dash-consulting/n-dx/pull/596) [`31c0647`](https://github.com/en-dash-consulting/n-dx/commit/31c0647830a5b33d965e661acc41911d84ec5673) Thanks [@endash-shal](https://github.com/endash-shal)! - Detect Go outbound clients into `outbound.json`.
  
  The fourth and last outbound slice. `analyzers/go-outbound-detection.ts` reports `net/http` (`http.Get`/`Post`/`NewRequest`, and the `client.Do` that issues a request) and `google.golang.org/grpc` (`Dial`, `DialContext`, `NewClient`, and generated `New…Client` stubs) as `kind: "http"` and `"grpc"`; the AWS SDK's SQS and SNS clients across both generations, and `sarama`, as `"queue"`; `go-redis` as `"cache"`; and `database/sql` as `"database"`. `outbound-detection.ts` dispatches `.go` files here, exactly as `server-route-detection.ts` dispatches them to `go-route-detection.ts`, so a mixed-language repository produces one canonically sorted artifact whose consumer never learns which detector found what.
  
  Same record and same two-field rule as the JS/TS slices: a literal address, the `os.Getenv` variable's name, or a struct-field or viper key in `targetSource`, and nothing but reach in `confidence`. An import alias stays `certain` — renaming a package at the import is not indirection at the call site.
  
  No second Go parser: `extractGoImports` resolves which local name each package is bound to, and `stripGoComments` (now exported from `go-route-detection.ts`) removes what must not be matched. That stripper now replaces a block comment with the newlines it spanned rather than a single space, so an offset's line number survives it — without that, every detection after the first multi-line comment named the wrong line.
  
  Two rules came out of probing the detector against this repository's own Go fixtures, where it initially reported both:
  
  - **A method name alone rarely identifies a client.** `r.Header.Get("Authorization")` — a server-side header read — was reported as an outbound HTTP call, because `Get` is in `net/http`'s vocabulary and nothing else in the file contradicted it. Each family now declares which of its methods are strong enough to carry a detection on a receiver the file never binds; for `net/http`, `go-redis` and `database/sql` that set is empty, because `Get`, `Set`, `Do`, `Query` and `Exec` are method names on everything. A bound receiver is unambiguous and still reports.
  - **A positional target is read from its position only.** `sql.Open("postgres", dsn)` with `dsn` a parameter reported `"postgres"` — the driver name — as the address of the database, because an unresolved target fell back to scanning the other arguments for a literal. An unresolved target is now `unknown`; it is never the next literal in the call.

- [#596](https://github.com/en-dash-consulting/n-dx/pull/596) [`1a39dd5`](https://github.com/en-dash-consulting/n-dx/commit/1a39dd59ebf8ad3338e28e7ce111c6f3c52bbd25) Thanks [@endash-shal](https://github.com/endash-shal)! - Detect JS/TS HTTP and gRPC call sites into `outbound.json`.
  
  The second outbound slice fills in what the first one left empty. `analyzers/outbound-detection.ts` now reports call sites for `fetch` (global and `node-fetch`), axios, got, ky and undici as `kind: "http"`, and gRPC client construction — on the module object, through a `loadPackageDefinition` result, or a generated `*Client` stub — as `kind: "grpc"`.
  
  Detection runs through the TypeScript compiler API, never a regular expression over source text. A regex cannot tell `axios.get(url)` from `cache.get(key)`, and that difference is the whole value of the artifact. The walk resolves which local names reach a client library first — imports, `require`, destructuring, aliases, and instances from `axios.create()` / `new Pool()` — and only reports calls made through those names, so an unrelated `.get()` on an unrelated object is structurally incapable of being reported.
  
  The two graded fields stay independent, as the schema specifies. `targetSource` says where a call points: a URL literal, the name behind `process.env.X` (including inside an interpolated URL), a config key path, or nothing. `confidence` says only how directly the call was reached — `certain` for a direct call on an imported client, `likely` for an alias or a configured instance, `inferred` for a dynamic member access. A literal target and an env target on equally direct calls therefore grade identically, which is pinned by a test so the two fields cannot drift into stating one fact twice.
  
  Files are read from the inventory, so the same ignore rules, skip directories and incremental caching apply as everywhere else; test and docs roles are skipped, since a call site in a fixture is not a dependency the repository has. Still deterministic: no LLM, no network, canonically ordered.

- [#596](https://github.com/en-dash-consulting/n-dx/pull/596) [`9c16798`](https://github.com/en-dash-consulting/n-dx/commit/9c167986b258634de6a91abe3221c477fab5d2b4) Thanks [@endash-shal](https://github.com/endash-shal)! - Detect JS/TS queue, database and cache clients into `outbound.json`.
  
  The third outbound slice completes JS/TS coverage. `analyzers/outbound-detection.ts` now reports SQS and SNS through both AWS SDK generations, Kafka (`kafkajs`) and RabbitMQ (`amqplib`) as `kind: "queue"`; `pg`, `mysql`, `mysql2`, `mongodb` and `mongoose` as `kind: "database"`; and `redis` and `ioredis` as `kind: "cache"`. Same compiler-API path and the same two-field rule as the HTTP slice — a connection string, a queue URL, a topic ARN or the environment variable's name in `targetSource`, and nothing but reach in `confidence`.
  
  Four shapes needed more than a row in the client table, because these libraries do not put the destination where an HTTP client does:
  
  - **AWS SDK v3 states the target on a command object**, not on the client and not as an argument to `send`. A constructed object's options are now read through, so `send(new SendMessageCommand({ QueueUrl }))` reports the queue rather than an unknown target.
  - **A connection is often awaited**, and a channel comes from the connection, so `await` is no longer counted as a hop and a factory inherits the target its source was configured with. `amqp.connect(url)` reports the broker, and the channel's `sendToQueue` reports the queue.
  - **A broker list is an array**, sometimes built by splitting an environment variable, so both resolve to the one fact a cross-repo matcher can use.
  - **`ioredis` exports its constructor as the default**, so the local name carries no information. The spec says the default is constructible once, rather than keying on whatever the importer called it — which also makes an aliased constructor resolve, at `likely`, as the alias rule already required.
  
  The base-fallback rule that made `api.get("/orders")` report the host it was configured with is now explicit rather than universal. A bare path matches no producer and needs the base; a queue name is a whole target, so the broker never displaces it. The fallback still applies to any client whose call names nothing at all.

- [#596](https://github.com/en-dash-consulting/n-dx/pull/596) [`48eaa38`](https://github.com/en-dash-consulting/n-dx/commit/48eaa386916bdcaf8b208924716906793f903008) Thanks [@endash-shal](https://github.com/endash-shal)! - Add `outbound.json`: the shape, the file, and the pipeline wiring.
  
  SourceVision detects only the provider side of HTTP — `server-route-detection.ts` and `go-route-detection.ts` record the routes a repository serves. Without the consumer side, a repository that calls another repository is invisible, which is what makes a cross-repo scan impossible.
  
  This lands the first slice: `OutboundDependency` in `schema/v1.ts`, a zod schema in `schema/validate.ts`, `outbound.json` registered in `schema/data-files.ts` and web's mirror, and `analyzers/outbound-detection.ts` wired into `sv analyze`. Call-site detection is deliberately empty — JS/TS HTTP and gRPC, JS/TS queue/database/cache, and Go each follow as their own change, and each now adds detections to a file consumers already read rather than introducing the file and its readers at once.
  
  What the detector does find today is declared contracts: OpenAPI/Swagger documents and `.proto` files, with their paths. These are not found through the inventory alone, because `.proto` and `.yaml` are not programming languages and the default `codeOnly` inventory omits them — both sources are consulted and merged, rather than widening the inventory and changing the input to zone detection for every project.
  
  `confidence` grades the call, not the target: a direct client call is `certain` whether its target is a URL literal or an environment variable name, and only indirection in reaching the call lowers it. `targetSource` separately says where the call points, so the cross-repo matcher has a category to switch on rather than a threshold to guess at. The three-level vocabulary it uses was `SdlcConfidence`, named for having had exactly one user; now that a second, unrelated record grades its detections with it, it is `Confidence` — still one definition, so the two cannot drift.
  
  Deterministic throughout: no LLM, no network, and canonically ordered, so re-analysing an unchanged tree produces a byte-identical file.

- [#550](https://github.com/en-dash-consulting/n-dx/pull/550) [`4910d78`](https://github.com/en-dash-consulting/n-dx/commit/4910d7843de364099da985ccbb1fb43ed733d516) Thanks [@endash-shal](https://github.com/endash-shal)! - Persist infrastructure discovery as `infrastructure.json`.
  
  Runtime infrastructure and injection seams — the two things the import graph structurally cannot show — were discovered inside the iso export, so what they found existed only in a rendered HTML page and nothing else could read it. Discovery moved to `analyzers/infrastructure.ts`, runs during `sv analyze`, and is written to `infrastructure.json` alongside the other data files.
  
  The logic is the same logic, moved: the same fixture renders to the same sha256 before and after. The export reads the file instead of recomputing and falls back to discovering it when there is none — a repository scanned with no analysis, which is how the standalone iso-map skill runs on an arbitrary repo, and an analysis made before the file existed.
  
  The persisted shape keeps links apart from resources, each carrying whether a person declared the use or source names the resource. Neither array is re-sorted on the way to disk: discovery emits config-declared resources first and a config `usedBy` in written order, so sorting would reorder the map's nodes.

- [#550](https://github.com/en-dash-consulting/n-dx/pull/550) [`7009820`](https://github.com/en-dash-consulting/n-dx/commit/7009820fc4f80df48c03940161756ea7454c2260) Thanks [@endash-shal](https://github.com/endash-shal)! - Record the repository's identity on the analysis manifest.
  
  `manifest.json` had `targetPath` and nothing else, so two analyses could not be told apart or correlated once they left their own directory. `Manifest.repo` now carries `name`, `remoteUrl`, `remoteHost`, `remotePath` and `defaultBranch`, populated on every run. A directory with no remote — or no git at all — still gets a populated identity, named after the directory, with the remote fields `null`: "looked and found no remote" is something the artifact can now say.
  
  Reading the remote moved into `util/git-remote.ts`, which the iso export's source links now use too, so there is one implementation rather than two that can disagree. The field is optional, so an analysis produced before it existed still validates.
  
  `remoteUrl` is the redacted remote: an origin such as `https://user:token@github.com/acme/widget.git` is recorded as `https://github.com/acme/widget.git`. Redaction happens in the reader, so no caller can hold the credentialed form — the manifest is designed to be committed and must not carry a token. scp-like `git@host:path` remotes are left intact; that username is not a secret.

- [#592](https://github.com/en-dash-consulting/n-dx/pull/592) [`f042e50`](https://github.com/en-dash-consulting/n-dx/commit/f042e5007066f8f61062e92ef5abe267df945177) Thanks [@endash-shal](https://github.com/endash-shal)! - Build the sdlc-profile analyzer, and write `sdlc-profile.json` on every analyze.
  
  `analyzers/sdlc-profile.ts` discovers what a repository can actually do — its commands, CI pipelines with classified jobs and steps, deployments, containers, migrations, quality gates, test suites, observability and feature flags — each claim carrying the file that proves it.
  
  It walks for itself rather than reading the inventory, because the `codeOnly` filter drops the YAML, TOML and Dockerfiles it needs and widening it would pollute zone detection. `inventory.ts` is untouched; its `IgnoreFilter` is reused so there is no second `.gitignore` interpreter. The walk is bounded on depth, file count and per-file size, and each bound is covered by a test.
  
  The four CI dialects share one small YAML-subset parser rather than four line scanners. It refuses anchors, aliases, merge keys, tags and multi-document streams instead of returning a half-read document — a job silently missing its steps would read downstream as "this project does not test".
  
  A recognised file that cannot be read is recorded in a new `parseFailures` section with its path, so "no CI is configured" and "CI is configured and unreadable" stay distinguishable. `SdlcCiPipeline.jobs` now carries jobs with their steps rather than job names, which the schema as first declared could not express.
  
  Deterministic throughout: no LLM call, no network, no clock, and two runs over an unchanged tree produce byte-identical output.

- [#550](https://github.com/en-dash-consulting/n-dx/pull/550) [`d254b19`](https://github.com/en-dash-consulting/n-dx/commit/d254b19f7074d487f59f052063fa0ca918079bd8) Thanks [@endash-shal](https://github.com/endash-shal)! - Declare the `SdlcProfile` schema and register `sdlc-profile.json`.
  
  Evidence-based CI/CD maturity for a repository: sections for commands, tests, ci, cd, rollback, migrations, featureFlags, qualityGates, observability, containers and iac. Every detection carries at least one piece of evidence — `{ kind, path, line?, excerpt?, confidence }` — and `SdlcEvidenceList` is a non-empty tuple, so a detection with no proof does not compile. The validator enforces the same rule at the boundary for profiles written by anything else.
  
  The `commands` section models test, lint, typecheck, build, deploy and migrate uniformly, shaped so `test-command-resolver.ts`, rex's `.rex/config.json` `test` key and `readme-generator.js`'s `detectCommands` can adopt it later. Nothing is wired to it here — the analyzer and the scorecard are separate work.

- [#572](https://github.com/en-dash-consulting/n-dx/pull/572) [`2543aa7`](https://github.com/en-dash-consulting/n-dx/commit/2543aa77b70af8133a28d8317cde4be32eb81739) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `sv analyze` installs its SIGTERM/SIGINT handlers before the progress file first says `running`, so a stop sent on seeing it is always recorded and exits 128 + signal instead of killing the process outright ([#562](https://github.com/en-dash-consulting/n-dx/issues/562)).

- [#520](https://github.com/en-dash-consulting/n-dx/pull/520) [`0ec098a`](https://github.com/en-dash-consulting/n-dx/commit/0ec098ae8fe51a8f62a7a8e8400eba9e47971a1d) Thanks [@ryrykeith](https://github.com/ryrykeith)! - `sv mcp .` now serves the worktree named by the client's MCP roots, so a Claude desktop session in a linked worktree reads that worktree's `.sourcevision/` and `set_file_archetype` writes its config rather than the main checkout's ([#499](https://github.com/en-dash-consulting/n-dx/issues/499)). A root naming another worktree of the same repository that has no `.sourcevision/` refuses `set_file_archetype`; reads fall back to the startup directory with a warning. An explicit directory (`sv mcp /abs/path`) and the dashboard's HTTP MCP keep the directory they were given. The startup directory must still hold `.sourcevision/`. `get_overview` now reports the project name, not the full path, on Windows.

- [#592](https://github.com/en-dash-consulting/n-dx/pull/592) [`e188d87`](https://github.com/en-dash-consulting/n-dx/commit/e188d87cf3204ffa7f40bf5597ec78707a0564a0) Thanks [@endash-shal](https://github.com/endash-shal)! - Add the SDLC readiness scorecard, `analyzers/readiness-score.ts`.
  
  Turns the `sdlc-profile.json` detections into a weighted score, keeping the shape of rex's PRD structure health (`packages/rex/src/core/health.ts`) so the dashboard can render repo readiness and PRD health with one component: dimensions scored 0-100, overall as the weighted sum, suggestions aimed at the weakest dimension.
  
  - The nine weights — testing, ci, cd, rollback, migrations, featureFlags, qualityGates, observability, agentSafety — live in one exported `READINESS_WEIGHTS` constant. Nothing restates them, and the report order and the tie-break between equally weak dimensions are both read from it.
  - Every dimension's `evidence` is carried through from the profile's own detections rather than recomputed, so a score traces back to the artifact the analyzer saw. A dimension with no evidence scores zero with a gap explaining the absence, rather than being credited for a section nobody looked at.
  - Gaps are the useful output: `ReadinessGap.wouldRaiseScore` is required, so a gap that only complains does not compile.
  - `agentSafety` reads `repo-trust` findings from `@n-dx/llm-client`, which is unchanged; it is injectable so scoring is a pure function of its inputs.
  
  The scorecard is heuristic — it reports whether tests exist, run, and where the holes are, not whether they are good — and consumers must label it as such. Nothing is surfaced through the CLI, MCP or the dashboard yet.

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

- [#597](https://github.com/en-dash-consulting/n-dx/pull/597) [`5941241`](https://github.com/en-dash-consulting/n-dx/commit/594124123ada89c08571274f80b425e84d17b2dc) Thanks [@endash-shal](https://github.com/endash-shal)! - Derive cross-repo workspace crossings from outbound HTTP calls and shared infrastructure, not only npm imports.
  
  `analyzers/workspace-crossings.ts` had one signal: an external import naming a sibling member's package. It now has three, all in that same module — no second aggregator. Every cross-repo crossing carries `source: "npm" | "http" | "infra"` and an `evidence` sentence naming both sides, because an edge no import supports is unreadable without one. Intra-repo crossings carry neither; they come from the import graph Louvain partitioned, which is none of these three.
  
  **http** reads each member's `outbound.json` and resolves its `http` and `grpc` calls against the other members. A literal target is matched on two independent signals: the host being a member's declared `baseUrl` host (a person said so), and the path being a route that member's `components.json` says it serves (its own analysis said so). Both hold, or a declared host with no path to check, is `certain`; either alone is `likely`. The edge lands on the file that handles the route, not the package entry point.
  
  **infra** joins two members that reference one resource: the same `infra:` id is `certain`, the same name for a queue, topic, bucket or stream is `likely`. The rule is restricted to those kinds deliberately — two repos both having a `database` called `primary` are not talking to each other. A shared resource has no direction, so one edge is emitted per member pair per resource, oriented by member id so repeated runs produce the same graph.
  
  Two questions this settles:
  
  - **Matching an env-var name to a producer.** Neither side's convention is taken as canonical. Both the variable name and the host are reduced to their identity words — the ones that say *which* thing rather than *what* it is — so `ORDERS_URL` and `orders.internal` meet in the middle without either repo adopting the other's spelling. `WorkspaceMember` gains `baseUrl` for members to declare where they serve; an env match against a declared base URL is `likely` and is drawn, an env match against a member's *name* alone is not.
  - **The threshold.** `certain` and `likely` are drawn, `inferred` is withheld — every `inferred` rule here rests on two names resembling each other and nothing else, and a name collision between repositories is ordinary. A wrong edge in a cross-repo map is read as architecture, which is worse than a missing one.
  
  Withheld candidates are reported rather than dropped: `sourcevision workspace` prints each one with its reason, which is nearly always a member that has declared no `baseUrl` — a one-line fix the operator cannot make if the near-miss is invisible. `sourcevision workspace --status` prints edge counts broken down by source.
  
  `sortCrossings` now tie-breaks on `source`, because two sources can draw the same file pair and without it `zones.json` stopped being byte-stable. Web mirrors the two new fields in its schema and zone-crossing validator; a zod object strips undeclared keys, so leaving them out would have made the evidence vanish between the analyzer and the dashboard rather than fail loudly.
- Updated dependencies [[`1dfc0c7`](https://github.com/en-dash-consulting/n-dx/commit/1dfc0c7e7947ffa6054cb6ef9efc214805253a16), [`eff0f79`](https://github.com/en-dash-consulting/n-dx/commit/eff0f79db748ee2ec71c27abbde166fdcfbfc722), [`cf19d5a`](https://github.com/en-dash-consulting/n-dx/commit/cf19d5a29ffa9ad4df8bb2befb2dd3f266785e05), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`f46b952`](https://github.com/en-dash-consulting/n-dx/commit/f46b95235daf551cd0cc7c13ae162204aff74527), [`8bae238`](https://github.com/en-dash-consulting/n-dx/commit/8bae2381270ebcd2c419b4c8d8c90ffd87ac3047), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`86751c5`](https://github.com/en-dash-consulting/n-dx/commit/86751c571f74bb04949e8b5cc1007eddf4ea1e21), [`fefc307`](https://github.com/en-dash-consulting/n-dx/commit/fefc3072a4a1f7a902a5f456fa4475faeebb5b71), [`5802bc2`](https://github.com/en-dash-consulting/n-dx/commit/5802bc221ecab89d6be697b65e90d6db8c138674), [`0ec098a`](https://github.com/en-dash-consulting/n-dx/commit/0ec098ae8fe51a8f62a7a8e8400eba9e47971a1d), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b), [`ce25794`](https://github.com/en-dash-consulting/n-dx/commit/ce2579434098c1994c73d91b1964f2b54b8f202f), [`b671123`](https://github.com/en-dash-consulting/n-dx/commit/b6711238559f132c7f0f7099b525d08108cfc445), [`59d6000`](https://github.com/en-dash-consulting/n-dx/commit/59d60002596915310e72da11605c6ebcc3dbd70b)]:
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

- [#502](https://github.com/en-dash-consulting/n-dx/pull/502) [`21e086d`](https://github.com/en-dash-consulting/n-dx/commit/21e086d6bade2453e179578ab3c5a102a1f445b6) Thanks [@dnaniel](https://github.com/dnaniel)! - The Analysis page now opens on the isometric codebase map. It sits under a one-line bar with the analysis branch, commit, age and the Re-analyze controls, and is followed by a row of stat tiles (files, zones, circular deps, average cohesion and coupling, signals) and a Next Steps panel that collapses to one summary line. Expand takes the map full screen, and Terrain starts collapsed since the page already leads with the map.
  
  `renderIsoMap` gains an `embed` option, requested by the dashboard with `GET /api/iso-map?embed=1`: the document fills its frame without scrolling, keeps only the level crumbs and camera tools as floating controls, drops the footer, and opens the details panel only for a selection. A plain scroll wheel is left to the host page, so scrolling past the map scrolls the page; Ctrl/⌘ + scroll or a pinch zooms, and the host can turn plain-wheel zoom on (full screen) and set the colour scheme over `postMessage`. New-tab and download links, `sv iso` and the `/iso-map` skill still produce the standalone page.
  
  Legend filters on the map now match nested zones: an area stays lit when any zone or sub-zone inside it has an active kind, the matching tiles on its face take the kind's colour, and each legend entry shows how many zones of that kind exist at every depth.
  
  The Plan page opens on a one-row Smart Add bar (description, Generate, and a "More" toggle for batch import, project scan and recent activity) instead of the full form, and the Work dashboard's duplicate Smart Add card is gone. The Plan page's Tasks section reads title → progress → one toolbar row (search, status and tag filters, item actions) → tree, with the hierarchy explainer moved to an ⓘ beside the title. Stage page headers are one compact line, and both pages fit any viewport: the top navigation scrolls inside its bar on phones, the side stage links give way there, and tooltips stay on screen.

- [#496](https://github.com/en-dash-consulting/n-dx/pull/496) [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A running `sv analyze` now publishes structured progress to `.sourcevision/.cache/analyze-progress.json`: mode, current phase and every phase's start and end, the enrichment pass, its batch k of n, judgment-cache hits and misses, and LLM calls, tokens and time per task class so far. The file is marked complete or failed when the run ends, and a file whose process has died reads as `interrupted`, never `running`. `GET /api/commands/sv-analyze/status` gains a `progress` field with that report and the previous same-mode run's per-phase timings, for terminal- and dashboard-started runs alike, and the server pushes an `sv:analyze-progress` WebSocket frame within about a second of each change.

- [#496](https://github.com/en-dash-consulting/n-dx/pull/496) [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A running analysis now refreshes its progress file every 15 s, and a `running` file not refreshed for two minutes reads as interrupted even when its pid is alive and its command line cannot be read (Windows, no `ps`). Stop on /live/analyze refuses such a file on every platform.

- [#496](https://github.com/en-dash-consulting/n-dx/pull/496) [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918) Thanks [@ryrykeith](https://github.com/ryrykeith)! - A stale analyze progress file whose pid the OS has given to another program no longer shows as a running analysis, and Stop on /live/analyze refuses to signal a process whose command line is not an analyze, saying why.

- [#444](https://github.com/en-dash-consulting/n-dx/pull/444) [`0f927d1`](https://github.com/en-dash-consulting/n-dx/commit/0f927d1c8026fb17d997b2e6b83d017795f8898a) Thanks [@endash-shal](https://github.com/endash-shal)! - Read the project config through the layout resolver, not a `.n-dx.json` literal
  
  On a project with `.ndx/` the config lives at `.ndx/config.json`, but every
  sourcevision reader still named the legacy path — `analyze`'s risk-justification
  and zone-type loaders by deriving it as `resolve(svDir, "..")` plus
  `.n-dx.json`, which on the new layout resolves to `.ndx/.n-dx.json`, a file
  nothing ever writes. A missing config is a legitimate state, so each reader fell
  back to its default without an error: `sourcevision.riskJustifications`,
  `sourcevision.zones.types`, the `language` and inventory overrides, archetype
  overrides, workspace members and the declared seams and infrastructure on the
  iso map were all silently ignored, and the analysis still succeeded with
  different results.
  
  The standalone iso bundle cannot reach the resolver, so it gains a hand-written
  `projectConfigFor` twin alongside `analysisDirFor`, pinned to the canonical
  implementation by `tests/integration/layout-resolver-contract.test.js`.

- [#505](https://github.com/en-dash-consulting/n-dx/pull/505) [`1bcd1e2`](https://github.com/en-dash-consulting/n-dx/commit/1bcd1e25c063cb34a6bba3615b55a7d25adc4fef) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Claude API requests now send `llm.effort` as `output_config.effort`, and Claude Opus 5.5 defaults to `high` effort. `llm.effort` was parsed but never sent. With no matching rule, `claude-opus-5-5` gets `high` so the move from Opus 5 keeps its reasoning depth (Opus 5.5's API default is `medium`), and other models are unchanged. Effort is never sent to a model that rejects it (Haiku 4.5, Sonnet 4.5 and older) or when the value is not `low`, `medium`, `high`, `xhigh` or `max`; both cases print a warning. Claude Code CLI runs are unchanged.

- [#496](https://github.com/en-dash-consulting/n-dx/pull/496) [`6a07165`](https://github.com/en-dash-consulting/n-dx/commit/6a07165eb8bdc87e2cf28a7c657a04905faa0918) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Add the analysis page at `/live/analyze`: the six phases with what each does, its result once done and its time against the previous run of the same mode; enrichment passes 0 to 4 under Zones with the current batch and judgment-cache reuse; the stdout tail with follow (dashboard-started runs); model calls by task class and cost so far; the `.sourcevision/` files written; notes and recent analyses. Terminal- and dashboard-started analyses update within two seconds. `GET /api/live/analyze` serves the page, and `POST /api/live/analyze/stop` stops a terminal-started analysis by its recorded pid. `sv analyze` now records its command and the last error line in `analyze-progress.json`, and on SIGTERM or SIGINT marks the open phase as an error in the manifest, records the run as failed and exits 128 + the signal, so a stopped analysis names the phase it stopped in.

- [#439](https://github.com/en-dash-consulting/n-dx/pull/439) [`39c6d80`](https://github.com/en-dash-consulting/n-dx/commit/39c6d80441aba2c3dd71d94494b58bf42fc5a4a0) Thanks [@endash-shal](https://github.com/endash-shal)! - Route rex and sourcevision file access through their paths modules
  
  Every site that composed its own `.rex/` or `.sourcevision/` path now asks the
  layout resolver instead, so both packages follow whichever folder layout a
  project is on rather than assuming the legacy one. `REX_DIR` and `SV_DIR` are
  gone — a bare directory name is the thing that made the layout a decision taken
  at ~120 call sites.
  
  Behaviour on a legacy project is unchanged. Three user-visible details moved
  from a fixed string to the resolved location: the legacy-PRD migration banner
  now names the folder tree the migration actually wrote (reported by
  `ensureLegacyPrdMigrated` as `folderTreePath`), `rex export`'s refusal message
  names the PRD directory the project actually uses, and `sv analyze`'s background
  narration log path follows the analysis directory.
  
  `packages/sourcevision/src/export/` bundles into the dependency-free standalone
  iso-map skill and so cannot import the resolver; it carries a hand-written twin,
  `analysisDirFor`, pinned to the canonical implementation by
  `tests/integration/layout-resolver-contract.test.js`.

- [#442](https://github.com/en-dash-consulting/n-dx/pull/442) [`f958d86`](https://github.com/en-dash-consulting/n-dx/commit/f958d865e70b66761f7c619b2b471601cc5ebc50) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Point SourceVision's pull-request markdown at the folder tree through rex, fixing an empty Completed Work section.
  
  The branch-work collector read `.rex/prd.md`, which no longer exists once a project has migrated to `.rex/prd_tree/`. On every folder-tree project the Completed Work section therefore found nothing and said so, with no error to explain it. It now asks rex two questions instead — `rex tree --format=json` for the PRD and `rex tree-diff --json` for what this branch completed — so no code path reads `prd.md` or `prd.json` for PR markdown.
  
  The collector's own copy of the completion diff is gone with it. "What did this branch finish" is rex's question, and it was previously answered by three implementations (the CLI, the dashboard's PRD delta, and this one) that were free to drift apart.
  
  `rex tree --format=json` is new: the machine-readable rendering of the same hierarchy `rex tree` prints, filtered identically. It is the folder-tree replacement for the `rex parse-md --stdin` seam that let a consumer outside rex read the PRD without a second parser.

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

- [#454](https://github.com/en-dash-consulting/n-dx/pull/454) [`d6a6c0c`](https://github.com/en-dash-consulting/n-dx/commit/d6a6c0c0d0f01674e58b8eddd9855909787b01fa) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Fix the branch guard, `rex tree-diff` and SourceVision's PR markdown in the cases the 0.8.0 B2 review found.
  
  - A stale `origin/HEAD` (one that still names a pruned branch, such as `origin/master` after a rename) is no longer trusted. The branch guard and a bare `rex tree-diff` check the ref exists and otherwise fall back to `main`/`master`, so a user on `main` is no longer refused on their own default branch.
  - `rex tree-diff` no longer runs the repository's git hooks when it extracts a tree at a ref, so a failing or slow `post-checkout` hook can't break it.
  - When the baseline ref predates the PRD tree, `rex tree-diff`'s text output now says so instead of listing every item as added.
  - `sv pr-markdown` warns when either side of the diff has no PRD tree, instead of rendering an empty or whole-project Completed Work section. It no longer forces a local `main` as the base: without an explicit base branch it uses tree-diff's default (`origin/HEAD`, then `main`/`master`) and reports the base tree-diff actually used.
  - hench's slug-migration offer and the dashboard's migration route no longer bypass the branch guard. On a feature branch they show rex's refusal, naming the branch.
  - `rex ready --item` without a value, including the space-separated `--item <id>`, now refuses and names `--item=<id>`, as `rex log` and `rex export` already do.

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
- Updated dependencies [[`66705e6`](https://github.com/en-dash-consulting/n-dx/commit/66705e69a1d66651644ef9a5f5ff684669ebf2e9), [`1bcd1e2`](https://github.com/en-dash-consulting/n-dx/commit/1bcd1e25c063cb34a6bba3615b55a7d25adc4fef), [`1bcd1e2`](https://github.com/en-dash-consulting/n-dx/commit/1bcd1e25c063cb34a6bba3615b55a7d25adc4fef), [`1bcd1e2`](https://github.com/en-dash-consulting/n-dx/commit/1bcd1e25c063cb34a6bba3615b55a7d25adc4fef), [`05a8115`](https://github.com/en-dash-consulting/n-dx/commit/05a811560a19baf95e69bc19a8c906dad2b3fea9), [`39c6d80`](https://github.com/en-dash-consulting/n-dx/commit/39c6d80441aba2c3dd71d94494b58bf42fc5a4a0), [`29c576a`](https://github.com/en-dash-consulting/n-dx/commit/29c576a196ed033d77a35a2dd87952ca6f32902f), [`ccad056`](https://github.com/en-dash-consulting/n-dx/commit/ccad05698ce562b0ae47b283a59854b299884f5c), [`0e3623e`](https://github.com/en-dash-consulting/n-dx/commit/0e3623edbc25e417982a93db53aa7ae6b70fae2f), [`2b144b8`](https://github.com/en-dash-consulting/n-dx/commit/2b144b897262afc597ab9e964febb6cd6c7d9f91), [`aa0ca02`](https://github.com/en-dash-consulting/n-dx/commit/aa0ca024713788ec46248f12df84e7390c64e2c7), [`1bcd1e2`](https://github.com/en-dash-consulting/n-dx/commit/1bcd1e25c063cb34a6bba3615b55a7d25adc4fef), [`d3c2169`](https://github.com/en-dash-consulting/n-dx/commit/d3c21692f2a8f7582a114fc69fba1c88a7a0205e), [`161da3d`](https://github.com/en-dash-consulting/n-dx/commit/161da3d04bb668f80ffe1a52c3be880cdeafbab1), [`0bca3ea`](https://github.com/en-dash-consulting/n-dx/commit/0bca3ea0f0336ec4f317504fb518320c6ac6856d), [`03590e4`](https://github.com/en-dash-consulting/n-dx/commit/03590e4fa8069232774dce4e1d0fe460b969e530), [`66705e6`](https://github.com/en-dash-consulting/n-dx/commit/66705e69a1d66651644ef9a5f5ff684669ebf2e9), [`ccad056`](https://github.com/en-dash-consulting/n-dx/commit/ccad05698ce562b0ae47b283a59854b299884f5c), [`cceceb5`](https://github.com/en-dash-consulting/n-dx/commit/cceceb563ba1650f4e70b9cbe63eec9bbd954e4d)]:
  - @n-dx/llm-client@0.8.0

## 0.7.2

### Patch Changes

- Updated dependencies []:
  - @n-dx/llm-client@0.7.2

## 0.7.1

### Patch Changes

- [#410](https://github.com/en-dash-consulting/n-dx/pull/410) [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4) Thanks [@dnaniel](https://github.com/dnaniel)! - The dashboard's Architecture, Problems and Suggestions views now unlock after a cascade analysis. They were gated on generative passes 2–4, which a cascade run never performs even though its single judged pass already produces all of those findings, so they stayed locked however often the project was re-scanned. `zones.json` now records `enrichmentMode`. For files written before that field existed, the dashboard falls back to the manifest's last run mode.

- [#410](https://github.com/en-dash-consulting/n-dx/pull/410) [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4) Thanks [@dnaniel](https://github.com/dnaniel)! - Product logos, the per-view favicon and the notification icon load again when the dashboard is served through the hub at `/p/<id>/`. The dashboard's Isometric Map now behaves like the `sv iso` output: "Open on its own" and the breadcrumb switch scenes in place (they were dead inside the dashboard's sandboxed frame), and the map regenerates when a new analysis or background narration lands.

- [#410](https://github.com/en-dash-consulting/n-dx/pull/410) [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4) Thanks [@dnaniel](https://github.com/dnaniel)! - Areas on the architecture map expand in place. Double-click an area (or use **Expand here**) and its zones appear on a platform where the area was, with the rest of the map shifting to make room and connectors staying attached. Several areas can be open at once; **Open on its own** still shows one area by itself.

- [#410](https://github.com/en-dash-consulting/n-dx/pull/410) [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4) Thanks [@dnaniel](https://github.com/dnaniel)! - When an area is expanded on the architecture map, its connectors to other areas now leave from the specific zones that import, drawn as arcs over the blocks. They end at the other area, or at its zones when that area is expanded too. A zone's panel lists what it imports in other areas and what imports it.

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

- [#410](https://github.com/en-dash-consulting/n-dx/pull/410) [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4) Thanks [@dnaniel](https://github.com/dnaniel)! - Zones stay balanced. A subdivision that leaves one child holding most of its parent is retried, and dropped if it can't be balanced, so nested zones no longer form a chain of one dominant child plus slivers. When the zone count is capped, the zones most tightly bound to a neighbour are merged first, so one zone no longer absorbs whole features. An oversized zone now makes the partition borderline. Test directories nested in code (`__tests__`, `packages/x/tests/<suite>`) form one zone per parent or suite instead of one project-wide test zone. The iso map draws sub-zones as tiles on their parent block and lists them in its side panel.

- [#410](https://github.com/en-dash-consulting/n-dx/pull/410) [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4) Thanks [@dnaniel](https://github.com/dnaniel)! - A fragmented zone partition is no longer frozen. Before a previous partition is reused or used as the Louvain seed, sourcevision checks its health: one where at least 40% of zones hold two files or fewer is rebuilt from scratch, and in the borderline band Jev decides. The rebuild happens once per input fingerprint and needs no `sv reset`. Background narration no longer loses work: a new `analyze` stops a still-running narrator and queues what it had not finished. `ndx status` and the dashboard overview report pending or failed narration, and `ndx plan` waits for narration before `rex analyze`.

- [#403](https://github.com/en-dash-consulting/n-dx/pull/403) [`6bee073`](https://github.com/en-dash-consulting/n-dx/commit/6bee073fd946866760cced673afd9ac4fcaa0675) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Lead Next Steps and Problems titles with plain language, not the metric.
  
  Findings and their Next Step titles read metric-first — "Zone X has critical
  risk (score: 0.65, cohesion: 0.30, coupling: 0.70) — requires refactoring…",
  "N zones exceed architectural risk thresholds (cohesion < 0.4, coupling > 0.6):
  …", "Low cohesion (0.2) — files are loosely related…" — and the 80-character
  title truncation could cut a title off mid-metric, hiding the explanation. An
  outside first-use review could not tell what a finding meant without opening
  its detail.
  
  - Architectural-risk findings (`risk-scoring.ts`) now lead with the problem
    ("Zone X is fragile and needs refactoring before new feature development",
    "N zones are fragile: they hold loosely related files and depend heavily on
    other zones") and put the cohesion, coupling and score numbers after an
    em-dash. The Problems view, CONTEXT.md and llms.txt show this new wording.
  - Next Step titles drop any trailing metric clause after an em-dash, and
    strip a leading "<Metric label> (<value>) —" or "<Metric label>:" prefix
    from findings that still start with one, so a title is plain language even
    when truncated. The full finding text, metric included, is still the Next
    Step's description.
  - A grouped Next Step states its count first ("2 related findings: …")
    instead of appending "(+N related)".
  
  The findings and next-steps JSON shapes, and the CONTEXT.md and llms.txt
  section structure, are unchanged; only wording changed. Anything that matched
  on the old risk-finding wording should match on the new text.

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

- [#410](https://github.com/en-dash-consulting/n-dx/pull/410) [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4) Thanks [@dnaniel](https://github.com/dnaniel)! - Zones get sub-zones again, and the map opens them at any depth. A zone is split whenever the split is balanced once it reaches 15% of the project's files, capped at 30 files (and never below 12) — previously the 15% trigger was uncapped, so large projects never split their zones. Slivers are folded into their siblings, and sub-zones are named the same way zones are, with numbered sub-zone ids following their chosen names. On the architecture map, any block with tiles on top expands in place: areas into zones, zones into sub-zones, and so on. Connectors are drawn from the deepest visible block at each end.

- [#410](https://github.com/en-dash-consulting/n-dx/pull/410) [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4) Thanks [@dnaniel](https://github.com/dnaniel)! - Zones understand file-based routing. React Router/Remix, Next and SvelteKit route roots are detected from the inventory. Route directories no longer name zones (no more `routes-2`, `routes-3`, …), each route feature's files are grouped together instead of by the shared components they import, and a zone's route path is offered as a name. The zone algorithm version is now recorded in `zones.json`; a partition from an older version is re-derived rather than reused or used as a seed, and names chosen earlier carry over to the new zones.

- [#403](https://github.com/en-dash-consulting/n-dx/pull/403) [`6bee073`](https://github.com/en-dash-consulting/n-dx/commit/6bee073fd946866760cced673afd9ac4fcaa0675) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Show analysed, inventoried-only, and skipped languages with counts on the Files page.
  
  The Files table only ever showed `byLanguage`, so a project with a language sourcevision doesn't recognize (e.g. Zig) had its files silently dropped from the inventory during the code-only walk — nothing on the page said so. `analyzeInventory`'s summary now additionally records `skippedExtensions` (extension -> file count, for files the walker saw but excluded) and `analysedLanguages` (the subset of `byLanguage` whose files take part in import-graph and zone analysis). Both fields are optional and additive, so inventories written before this change still load.
  
  The Files page now renders a strip above the table stating which languages were analysed, which were inventoried only, and which extensions were skipped, each with counts — reading the new fields when present and degrading to a single neutral "Inventoried" group when they're absent.

- [#417](https://github.com/en-dash-consulting/n-dx/pull/417) [`737b396`](https://github.com/en-dash-consulting/n-dx/commit/737b39611b68c04dbfdebfb94933102483ee9417) Thanks [@ryrykeith](https://github.com/ryrykeith)! - test: make test results independent of machine load
  
  Tests and test configuration only. No production code changes, so published output is unaffected; these packages ship `dist` only.
  
  - **web:** viewer tests now commit every preact render, update and unmount inside `act()`. Previously, a render outside `act()` left preact's after-paint fallback timer pending, and if it fired after jsdom teardown it threw `ReferenceError: cancelAnimationFrame is not defined`, failing a suite whose summary said every test passed. A new setup file, `tests/setup/preact-frame-leak-guard.ts`, fails any test file that still leaves that timer pending, and names the file.
  - **web:** the watcher-based waits in the worktree integration tests now scale with `NDX_TEST_TIME_MULTIPLIER`, and their git fixtures are removed with retries.
  - **sourcevision:** every spawn in `cli-hints.test.ts` gets a load-scaled kill budget instead of a fixed 10 seconds.

- [#410](https://github.com/en-dash-consulting/n-dx/pull/410) [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4) Thanks [@dnaniel](https://github.com/dnaniel)! - The architecture map opens on areas instead of every zone. `zones.json` now groups zones into 4–10 areas: route-app containers and monorepo packages start as areas, the rest are grouped by imports without letting one area take over, and test suites join the area they test. Areas with a composite name get a judged or generated one. The iso map draws one block per area with its zones as tiles, **Open on its own** shows one area's zones with a breadcrumb back (double-click or **Expand here** opens an area in place), and an over-tall dependency column now wraps into several instead of drawing as one long diagonal.

- [#410](https://github.com/en-dash-consulting/n-dx/pull/410) [`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4) Thanks [@dnaniel](https://github.com/dnaniel)! - Zone ids and names stay readable across runs. A placeholder name left over from an earlier numbered id ("Routes 8" on `routes-6`) is renamed instead of being kept as if someone chose it. A numbered zone with a chosen name takes its id from that name, and the old id still works in pins and `get_zone`. IDs come from the most specific directory the files share, and filename-based IDs split camelCase and drop route syntax. Renaming a zone renames its sub-zones too, and two zones no longer share a name.
- Updated dependencies [[`89990ff`](https://github.com/en-dash-consulting/n-dx/commit/89990ffa0c86f7ca9bc41d10eeb3b295973b6ac4), [`fdd864c`](https://github.com/en-dash-consulting/n-dx/commit/fdd864c4db245e5d69a0ae78534f07c0cc752c0e), [`11634bb`](https://github.com/en-dash-consulting/n-dx/commit/11634bb4c60b66ecf9afda843ac4f03ea9b6a396)]:
  - @n-dx/llm-client@0.7.1

## 0.7.0

### Patch Changes

- Updated dependencies [[`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`f4ab3bb`](https://github.com/en-dash-consulting/n-dx/commit/f4ab3bbc072e1f99b860cfa0e3d306bf80d92fc3), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d), [`9fd0ce7`](https://github.com/en-dash-consulting/n-dx/commit/9fd0ce7b388cffcd1d6f15fa10683756f363b44d)]:
  - @n-dx/llm-client@0.7.0

## 0.6.0

### Patch Changes

- [#351](https://github.com/en-dash-consulting/n-dx/pull/351) [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e) Thanks [@endash-shal](https://github.com/endash-shal)! - Discover isometric-map infrastructure from CloudFormation and SAM templates, not only Terraform. `.yaml`/`.yml` files are scanned for a top-level `Resources:` block plus a namespaced `Type:` — strict enough that a CI workflow or a k8s manifest is never mistaken for infrastructure — and resource types are normalised (`AWS::SQS::Queue` → `aws_sqs_queue`) so both dialects share the one classification table instead of each carrying its own. Name literals come from `BucketName`/`QueueName`/… properties but never from a `!Ref` or `!Sub`, which is not a name. A project on CloudFormation now gets infrastructure nodes with nothing declared by hand in `.n-dx.json`.

- [#351](https://github.com/en-dash-consulting/n-dx/pull/351) [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e) Thanks [@endash-shal](https://github.com/endash-shal)! - Check declared injection seams against the call graph on the isometric map. A seam declared under `sourcevision.isoMap.injectionSeams` was previously drawn on trust, so a refactor could leave the declaration behind and the map would keep asserting a relationship nothing invokes. Where `callgraph.json` is available, each named callback is now looked for on the receiving side: a corroborated seam's panel names the file and expression that matched, a seam the call graph does not support is drawn thinner and fainter with a sparser dash and labelled "unverified", and callbacks nothing calls are listed in the page footer. A view with no call graph reports the seams as unchecked rather than marking them unverified.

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

- [#366](https://github.com/en-dash-consulting/n-dx/pull/366) [`25d7aa6`](https://github.com/en-dash-consulting/n-dx/commit/25d7aa662c414e831fc41dbfc259db94782e0bda) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Spawn the vendor CLI (Claude CLI provider) with `cwd` set to the project directory being analyzed, instead of inheriting the calling process's own cwd.
  
  `rex analyze <dir>` and `sv analyze <dir>` (and the other LLM-assisted commands that share the same module-level client — `reorganize`, `prune`, `reshape`, `smart-add`, and the reorganize MCP tool) now call `setProjectDir(dir)` alongside `setClaudeConfig`/`setLLMConfig`, so the vendor CLI resolves its own project context (CLAUDE.md, `.mcp.json`) against the directory being analyzed rather than wherever the command was invoked from. Matches the fix already applied to the dashboard's Ask route.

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

- [#354](https://github.com/en-dash-consulting/n-dx/pull/354) [`72609db`](https://github.com/en-dash-consulting/n-dx/commit/72609db1c4572f94ef25a2178d5cac2c17e241dc) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Fix `analyze` promoting git worktree checkouts as sub-analyses.
  
  Sub-analysis discovery walked into `.claude/worktrees/<name>/` and other in-repo
  worktrees. Each is a full checkout carrying its own `.sourcevision/`, so every
  live worktree injected a duplicate copy of the parent's zones — one observed run
  returned 120 zones, 87 of them duplicates.
  
  `findSubSvDirs()` now skips `.claude`, and additionally skips any directory that
  `git worktree list --porcelain` reports as a registered worktree nested inside
  the analysis root. Worktree resolution is best-effort: if git is unavailable or
  the directory is not a repository, the scan behaves exactly as before. The root
  itself is never skipped, so analyzing a project that is itself a worktree still
  works.
- Updated dependencies [[`25d7aa6`](https://github.com/en-dash-consulting/n-dx/commit/25d7aa662c414e831fc41dbfc259db94782e0bda), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`8a117e9`](https://github.com/en-dash-consulting/n-dx/commit/8a117e930e44eec6ff73f7844fc32c05e999cb13), [`94dc3bb`](https://github.com/en-dash-consulting/n-dx/commit/94dc3bb9b2e7e82b3d13e73059e43a78f69e30a9), [`d21d0ab`](https://github.com/en-dash-consulting/n-dx/commit/d21d0ab9d291fe444726d038415d8cddd5fc8e8e), [`94dc3bb`](https://github.com/en-dash-consulting/n-dx/commit/94dc3bb9b2e7e82b3d13e73059e43a78f69e30a9)]:
  - @n-dx/llm-client@0.6.0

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

- [#350](https://github.com/en-dash-consulting/n-dx/pull/350) [`3bd5f65`](https://github.com/en-dash-consulting/n-dx/commit/3bd5f65fe3c41f2f0ae93aac6333f7e0c9480fe8) Thanks [@dnaniel](https://github.com/dnaniel)! - Fix the isometric map being unresponsive to clicks. Blocks listened on both `pointerup` and `click` while selection toggled, so one physical click fired twice and deselected immediately — the map appeared inert. Blocks now listen on `click` only and selection is set rather than toggled. Connectors are also clickable now, with a widened transparent hit target and a panel describing the dependency and both its ends, and the detail panel scrolls into view on narrow layouts where it sits below the map.

- [#350](https://github.com/en-dash-consulting/n-dx/pull/350) [`3bd5f65`](https://github.com/en-dash-consulting/n-dx/commit/3bd5f65fe3c41f2f0ae93aac6333f7e0c9480fe8) Thanks [@dnaniel](https://github.com/dnaniel)! - The isometric map can now show the two things an import graph structurally cannot: injection seams and runtime infrastructure.
  
  **Injection seams.** A callback or event seam runs the opposite way at runtime from the import that static analysis sees, so the map used to draw an arrow that was backwards for the behaviour people care about. Seams declared under `sourcevision.isoMap.injectionSeams` in `.n-dx.json` are now drawn in the runtime control-flow direction, in a distinct colour, with a panel listing the injected callbacks and stating plainly that the relationship was declared rather than inferred. `from`/`to` accept a zone id, a file path or a directory prefix.
  
  **Runtime infrastructure.** Queues, buckets, caches and databases have no import signature at all. Terraform `resource` blocks are now scanned and classified, and anything IaC does not cover can be declared under `sourcevision.isoMap.infrastructure`. Both render as a trailing column, attributed to the zones whose source names them — weaker evidence than an import, and the panel says so. Resource types with no architectural meaning (IAM roles, security groups) are skipped, and names too short or too generic to match on are refused.
  
  A declaration that cannot be drawn — both ends inside one zone, or naming a file no zone owns — is reported in the page footer rather than silently dropped.

- [#350](https://github.com/en-dash-consulting/n-dx/pull/350) [`3bd5f65`](https://github.com/en-dash-consulting/n-dx/commit/3bd5f65fe3c41f2f0ae93aac6333f7e0c9480fe8) Thanks [@dnaniel](https://github.com/dnaniel)! - Fix two isometric-map defects the new UI smoke test exposed.
  
  `ndx init` writes empty `.sourcevision/` data files before anything has been analyzed, so `hasSourcevision()` was true on a freshly-initialized project and auto mode never fell back to a scan. A project full of source that had not been analyzed yet reported "nothing to map". Auto now falls back when the analysis parses but contains no zones.
  
  `GET /api/iso-map` answered 404 for "this project has nothing to map yet". That is a state of the map, not a missing resource, and a 4xx on a `fetch` writes a network error into the browser console — which `tests/e2e-ui/navigation.spec.ts` requires every view to load without. It now answers 200 with an `x-iso-map-empty` marker header and a readable empty-state page, so the viewer still renders its own empty card and anyone opening the URL directly gets a page rather than a JSON blob. Genuine faults (bad parameter, wrong method, build failure) remain 4xx/5xx.
  
  Also adds the `iso-map` and pre-existing `pr-markdown` views to the navigation smoke test, whose list is meant to track every `ViewId`.

- [#350](https://github.com/en-dash-consulting/n-dx/pull/350) [`3bd5f65`](https://github.com/en-dash-consulting/n-dx/commit/3bd5f65fe3c41f2f0ae93aac6333f7e0c9480fe8) Thanks [@dnaniel](https://github.com/dnaniel)! - Iso map: one implementation, several gaps closed.
  
  The standalone skill script is now generated from `packages/sourcevision/src/export/` by `scripts/build-iso-skill.mjs` rather than hand-maintained, so the map has a single source of truth; `tests/e2e/iso-skill-drift.test.js` fails if the committed bundle goes stale, and also executes it. This removed a real divergence where the two copies disagreed on zone colours because one counted archetypes before mapping them to kinds and the other after — kinds are now resolved per file and counted once, which answers "what does this zone do" rather than "what is its most common file type".
  
  Also: the project scanner moved into the package (`iso-scan.ts`) and gained tsconfig `paths`, workspace-package and Go `go.mod` resolution, so a monorepo's own packages stop looking third-party; call-graph data, when present, adds per-edge runtime call counts with a Weight: imports/calls toggle and surfaces call-only edges as injected seams; output is reproducible (timestamps default to the HEAD commit time); key files link to source via the git remote; multi-layer edges route through corridors between rows instead of cutting through blocks; and the page gained a light theme, reduced-motion support, kind glyphs alongside colour, a skip link, and a tab order of one stop per zone instead of one per connector.
  
  New: `ndx iso`, `sourcevision iso --source=scan`, and `GET /api/iso-map` in the web dashboard.

- [#350](https://github.com/en-dash-consulting/n-dx/pull/350) [`3bd5f65`](https://github.com/en-dash-consulting/n-dx/commit/3bd5f65fe3c41f2f0ae93aac6333f7e0c9480fe8) Thanks [@dnaniel](https://github.com/dnaniel)! - New opt-in `sourcevision iso` command renders `.sourcevision/iso-map.html`: a standalone, dependency-free isometric map of the codebase. Each architectural zone becomes an extruded 3D block — footprint from file count, height from line count, colour from its dominant archetype — with import relationships drawn as connectors, click-to-inspect detail panels (metrics, insights, findings, key files, cross-zone edges), pan/zoom, and a legend that filters by kind. Never generated by `analyze`.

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

- [#346](https://github.com/en-dash-consulting/n-dx/pull/346) [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec) Thanks [@endash-shal](https://github.com/endash-shal)! - Cap the three sourcevision artifacts that grew without bound with repository
  size.
  
  These files are read by agents, not people, so their size is a token cost paid
  on every run that consumes them — and each of the three had a section that
  scaled with the repository while everything around it was already summarized.
  
  The `llms.txt` file-inventory table is capped at 400 rows; it was the file's
  largest section by far, measured at 75 KB of a 108 KB file. `CONTEXT.md`'s
  routes section is capped at 15 handler groups and 15 routes per group, matching
  the caps already applied to findings and next steps directly below it — it was
  the one section in that file with no bound, at 54% of the file on a route-heavy
  project. The `sourcevision://zones` MCP resource no longer returns the whole of
  zones.json pretty-printed (~80K tokens in one tool result): it now returns the
  cross-zone map — identity, cohesion, coupling, file counts, entry points,
  crossings — as compact JSON, and names the `get_zone` tool for the per-zone
  files and findings it omits.
  
  Every cap states what it dropped, with both the omitted count and the total. A
  silently truncated index is worse than a large one, because a reader cannot
  tell whether a path is absent from the repository or merely unlisted.

- [#345](https://github.com/en-dash-consulting/n-dx/pull/345) [`0c9c31d`](https://github.com/en-dash-consulting/n-dx/commit/0c9c31da941fc92ec6ce14e6ed2e3d6c3fcfecae) Thanks [@endash-shal](https://github.com/endash-shal)! - Stop git-backed sourcevision tests timing out on Windows CI
  
  `branch-work-collector`, `pr-markdown`, and `pr-markdown-reviewer-output` build
  real git repositories in a temp directory. The heaviest tests spend 8-13
  synchronous `git` spawns each — init/config/commit/checkout in the fixture, plus
  the collector's own `rev-parse` and two speculative `git show` calls. Those run
  in 230-540ms locally, but Windows process creation and on-access scanning of the
  temp worktree pushed three of them past vitest's 5000ms default.
  
  Sourcevision was the last package with git-spawning integration tests still on
  that default, so its `testTimeout` now matches hench and rex at 30s. No
  production code changed.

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
- Updated dependencies [[`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`f0cf5d3`](https://github.com/en-dash-consulting/n-dx/commit/f0cf5d3bab556b80251a47206ad5fdc0ee587e93), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec), [`4e0ca1c`](https://github.com/en-dash-consulting/n-dx/commit/4e0ca1c4c220f58855ade454e72c9500391dd0ec)]:
  - @n-dx/llm-client@0.5.2

## 0.5.1

### Patch Changes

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
- Updated dependencies [[`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce), [`b6be7f7`](https://github.com/en-dash-consulting/n-dx/commit/b6be7f7f80232fe9b1b45479040db6f81bf6bbce), [`a7b3227`](https://github.com/en-dash-consulting/n-dx/commit/a7b3227e42f778bedb0e19343cf42443f545c167), [`a1ab6cc`](https://github.com/en-dash-consulting/n-dx/commit/a1ab6cc90d5ae171fddcc623c670a1e1c0df2a12), [`cfdd3b5`](https://github.com/en-dash-consulting/n-dx/commit/cfdd3b5d3f53ad7e6a032fa855ba66a359818be9)]:
  - @n-dx/llm-client@0.5.1

## 0.5.0

### Patch Changes

- [#328](https://github.com/en-dash-consulting/n-dx/pull/328) [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4) Thanks [@endash-shal](https://github.com/endash-shal)! - Pass-gated SourceVision views (Architecture P2, Problems P3, Suggestions P4) are now navigable before their data exists: the sidebar no longer disables locked tabs, and each locked view shows an unlock page with two actions — run enrichment up to just the pass that view needs, or run the full analysis (all passes). Backed by a new `sourcevision analyze --target-pass=<N>` flag and a `targetPass` option on `POST /api/commands/sv-analyze` (async with status polling, like full runs).

- [#328](https://github.com/en-dash-consulting/n-dx/pull/328) [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4) Thanks [@endash-shal](https://github.com/endash-shal)! - Self-heal and n-dx workflow visibility in the dashboard. The dashboard can now run and observe the full n-dx flow: self-heal with live iteration/phase progress and a stop control, full sourcevision analysis with async progress, rex fix/reshape/CI actions with dry-run previews, a Commands reference with inline run triggers, and views for the previously UI-less requirements, adaptive-optimization, and activity-log APIs. Command references throughout the dashboard and hench prompts resolve from the project's detected CLI name.

- [#298](https://github.com/en-dash-consulting/n-dx/pull/298) [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad) Thanks [@endash-shal](https://github.com/endash-shal)! - Classify `*.config.*` build/tooling artifacts as `config` instead of `source`. `classifyRole` derived the `config` role from a finite, hardcoded per-language `configFilenames` set, so any config file it did not enumerate — `drizzle.config.ts`, `playwright.config.ts`, `tsup.config.ts`, `cypress.config.js`, project-specific configs, and configs from newer tools — fell through to the `source` role and polluted source-logic analysis (archetype classification and enrichment both key off `role === "source"`). A universal convention heuristic now matches `<name>.config.<ext>` for JS/TS and data-config extensions (`ts/tsx/js/jsx/mjs/cjs/mts/cts/json/yaml/yml/toml`), so these artifacts are separated from source logic and rescans are less noisy. Matching requires the literal `.config.` segment, so genuine source files such as `config.ts`, `configuration.ts`, and `db-config.ts` are unaffected, and the pattern only fires for the listed extensions, leaving Python/Go/other source untouched.

- [#298](https://github.com/en-dash-consulting/n-dx/pull/298) [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad) Thanks [@endash-shal](https://github.com/endash-shal)! - Exclude vendored third-party dependency directories from analysis in every project. Vendored deps are excluded via skip-directories (like `node_modules`), but only per-language configs skipped them (Go's `vendor/`, Python's virtualenvs) — the universal skip set held only `.git` and n-dx tooling dirs. A TS-primary repo with a committed `vendor/`, `third_party/`, `bower_components/`, `jspm_packages/`, etc. would therefore walk and classify those files as source, inflating language stats and distorting source-logic analysis. A new universal `VENDOR_SKIP_DIRS` set (`vendor`, `vendored`, `third_party`, `third-party`, `thirdparty`, `bower_components`, `jspm_packages`, `web_modules`, `Godeps`, `.yarn`) is now merged into the skip set for all projects. Directories are matched by exact name at any depth, so a plural `vendors/` directory or a `vendor-utils.ts` source file remains included.

- [#328](https://github.com/en-dash-consulting/n-dx/pull/328) [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4) Thanks [@endash-shal](https://github.com/endash-shal)! - Surface the remaining sourcevision capabilities in the dashboard: a Next Steps recommendations panel on Overview (GET /api/sv/next-steps), an Archetype column with override control in the Files tab (GET /api/sv/classifications, POST /api/sv/archetype), and public exports of deriveNextSteps/setArchetypeOverride consumed through the web sourcevision gateway.

- [#334](https://github.com/en-dash-consulting/n-dx/pull/334) [`4206697`](https://github.com/en-dash-consulting/n-dx/commit/42066975f4b7ffcec402df7446d2a0101ff929c6) Thanks [@ryrykeith](https://github.com/ryrykeith)! - Security and modernization pass over all dependencies. Resolves all 45 `pnpm audit` findings (2 critical, 16 high) via updated direct dependencies and refreshed pnpm overrides (hono, @hono/node-server, fast-uri, ip-address, js-yaml, nanoid, postcss, qs, vite, ws, body-parser). Modernizes major tooling: TypeScript 6.0, vitest 4.1.10, ink 7, ora 9, jsdom 30, esbuild 0.28, @modelcontextprotocol/sdk 1.30, @anthropic-ai/sdk 0.117, changesets 3. Raises the supported Node.js floor from 18 to 22 (Node 18 and 20 are both end-of-life; CI already runs Node 22).

- [#299](https://github.com/en-dash-consulting/n-dx/pull/299) [`ab24172`](https://github.com/en-dash-consulting/n-dx/commit/ab241723f3822cca76e801d4628289b3c45b0b84) Thanks [@stevemikedan](https://github.com/stevemikedan)! - Harden CLI spawning on Windows so launching `.cmd` shims (claude, codex, rex) no longer fails. Node can't spawn a `.cmd` directly (post-CVE-2024-27980), and the previous `shell: process.platform === "win32"` workaround triggered the `[DEP0190]` deprecation and broke on paths containing spaces.
  
  - **New `spawnCli` helper** (`@n-dx/llm-client`) routes CLI binaries through `cmd.exe /d /s /c` with `windowsVerbatimArguments` and never uses `shell:true`. Argument quoting follows the Microsoft ArgvQuote / cross-spawn rules (unconditional quoting, backslash-run doubling before quotes, embedded-quote doubling) so paths with spaces and tokens with cmd.exe metacharacters (`& | < > ^ ( )`) are handled. The orchestration tier (`@n-dx/core`) carries an equivalent `win-spawn.js` twin (it cannot import `@n-dx/llm-client`), kept in lockstep by a cross-package parity test.
  - **All CLI-binary spawn sites** are routed through the helper: the claude and codex providers, the hench agent loop and its adapters, the `ndx config` CLI-path validator, `ndx pair-programming`'s reviewer, and sourcevision's `rex` invocations.
  - **Prompts are delivered via stdin** for the codex hench adapter and the pair-programming reviewer (previously passed as an argv token), preventing multi-line prompt truncation and command injection through `cmd.exe`.
  - **`diagnoseCliInvocation`** produces an actionable message when a CLI binary is missing or not invokable — distinguishing a not-found binary, a configured absolute path that doesn't exist, and a binary present on PATH but failing to run — and works from the close/non-zero-exit path on Windows (where a missing `.cmd` never raises `ENOENT`). Detection is anchored to the spawned binary so a legitimate run's own error output isn't misclassified.
  - A **regression guard test** fails CI if any CLI spawn site reintroduces the `shell:true` + args (`DEP0190`) pattern.
  
  No behavior change on macOS or Linux.
- Updated dependencies [[`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`68616e5`](https://github.com/en-dash-consulting/n-dx/commit/68616e550d0b062cee6add7e18df69a65164dd92), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`1031719`](https://github.com/en-dash-consulting/n-dx/commit/1031719e295722833e2982c720e93ff56a929fad), [`18b36f7`](https://github.com/en-dash-consulting/n-dx/commit/18b36f73c0b18bdf508b956e3fb42e5bbf5aeabd), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`615cead`](https://github.com/en-dash-consulting/n-dx/commit/615ceadaa1ac6ea261b143d0a5c3a2d4881b17f4), [`1146047`](https://github.com/en-dash-consulting/n-dx/commit/11460479eb2c3806de00fd3fb5a4e42e1164b056), [`21283a2`](https://github.com/en-dash-consulting/n-dx/commit/21283a22fcd2b68d5f016fe923e49908c141ebf0), [`b0efffd`](https://github.com/en-dash-consulting/n-dx/commit/b0efffdd35449d1e70e2ecd0df8a058aeb2c79ff), [`4206697`](https://github.com/en-dash-consulting/n-dx/commit/42066975f4b7ffcec402df7446d2a0101ff929c6), [`261c839`](https://github.com/en-dash-consulting/n-dx/commit/261c839396af3063f1d0f9a50657e86dd275a22d), [`ab24172`](https://github.com/en-dash-consulting/n-dx/commit/ab241723f3822cca76e801d4628289b3c45b0b84)]:
  - @n-dx/llm-client@0.5.0

## 0.4.6

### Patch Changes

- [#243](https://github.com/en-dash-consulting/n-dx/pull/243) [`925d9a8`](https://github.com/en-dash-consulting/n-dx/commit/925d9a846e35ca8cbd98084ff5aa0152bc486f99) Thanks [@dnaniel](https://github.com/dnaniel)! - Keep the zone structure when LLM enrichment fails. Previously, when every enrichment batch failed (e.g. the model timed out), the pass returned only the templated build/asset/docs/config zones and silently dropped the un-enriched code zones — collapsing the analysis to a handful of structural zones with zero cross-zone crossings, despite logging "using algorithmic names". Now a failed pass falls back to the algorithmic Louvain names for the un-enriched code zones (merged with unchanged and templated zones), so a transient LLM outage costs only AI-polished names, not the zone graph or its crossings.

- [#239](https://github.com/en-dash-consulting/n-dx/pull/239) [`b9570fd`](https://github.com/en-dash-consulting/n-dx/commit/b9570fd2d7528c6e315f1a1fc6b3aa33e8537da2) Thanks [@endash-shal](https://github.com/endash-shal)! - Added Google integration

- [#243](https://github.com/en-dash-consulting/n-dx/pull/243) [`925d9a8`](https://github.com/en-dash-consulting/n-dx/commit/925d9a846e35ca8cbd98084ff5aa0152bc486f99) Thanks [@dnaniel](https://github.com/dnaniel)! - Fix stale zone-partition cache surviving a sourcevision upgrade. `analyzeZones` reuses a cached partition when the input fingerprint is unchanged, but the fingerprint omitted the partitioning-algorithm version — so after an upgrade that changes how files are grouped, projects with unchanged files kept serving the old algorithm's zones (surfacing as, e.g., an empty codebase map). A new `ZONE_ALGORITHM_VERSION` is folded into the fingerprint and bumped, so the next `analyze` recomputes instead of reusing a stale partition — no manual `.sourcevision` deletion or zone pins required.

- Updated dependencies [[`925d9a8`](https://github.com/en-dash-consulting/n-dx/commit/925d9a846e35ca8cbd98084ff5aa0152bc486f99), [`579d831`](https://github.com/en-dash-consulting/n-dx/commit/579d831018b949938f6ad18a0a637315a2b9b352), [`545d611`](https://github.com/en-dash-consulting/n-dx/commit/545d611c9a47a372ada5e9b65f2a48d034d37482), [`b9570fd`](https://github.com/en-dash-consulting/n-dx/commit/b9570fd2d7528c6e315f1a1fc6b3aa33e8537da2)]:
  - @n-dx/llm-client@0.4.6

## 0.4.5

### Patch Changes

- [#222](https://github.com/en-dash-consulting/n-dx/pull/222) [`75fe836`](https://github.com/en-dash-consulting/n-dx/commit/75fe8361174f0913d21b8cb7d393dca05cf5fa0f) Thanks [@endash-shal](https://github.com/endash-shal)! - reduce code size, improve skills for claude

- Updated dependencies [[`75fe836`](https://github.com/en-dash-consulting/n-dx/commit/75fe8361174f0913d21b8cb7d393dca05cf5fa0f), [`6bdf00b`](https://github.com/en-dash-consulting/n-dx/commit/6bdf00b7af631518bbb829bb89160638b500507b)]:
  - @n-dx/llm-client@0.4.5

## 0.4.4

### Patch Changes

- Updated dependencies []:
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

## 0.4.2

### Patch Changes

- [#224](https://github.com/en-dash-consulting/n-dx/pull/224) [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8) Thanks [@dnaniel](https://github.com/dnaniel)! - Cut enrichment LLM cost and wall-clock without quality regression.

  **Skip the LLM on structural-only zones.** Zones whose files are entirely
  non-source (build scripts, assets, docs, config — `inventory.role !==
"source"` for every file) get a templated name and description derived
  from their dominant role and top-level directory. On a typical small repo
  this skips ~30–40 % of zones entirely (gotobed: 4 of 9 — Build & CI
  Scripts, App Bundle Resources, Product Website, Project Root). Quality
  loss is negligible because there's nothing for the LLM to analyze in
  these zones beyond "which directory is this in" — the previous LLM
  output was effectively the same templated paraphrase.

  **Use Haiku for pass 1 (naming-dominant), Sonnet for pass 2+.** Pass 1's
  job is mostly zone naming + initial observations; Haiku does that
  accurately in roughly 1/3 the wall-clock of Sonnet and at a fraction of
  the cost. Pass 2+ (cross-zone relationships, anti-patterns, suggestions)
  stays on the standard model so analytical quality doesn't regress.
  Respects `claude.lightModel` / `codex.lightModel` overrides in
  `.n-dx.json` for users who want to pin a specific cheap model.

- [#224](https://github.com/en-dash-consulting/n-dx/pull/224) [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8) Thanks [@dnaniel](https://github.com/dnaniel)! - Phase 0 of the context-graph rework: introduces three foundational primitives
  that downstream finding/zone consumers will gate on.

  - `Zone.evidenceSources?` (imports / proximity / declared / pinned) and
    `Zone.confidence?` so consumers can distinguish import-graph-backed zones
    from proximity-only fallbacks.
  - `Finding.anchors?` (file/line/symbol coordinates) and `Finding.confidence?`
    so unverified hypotheses can be filtered before reaching the user.
  - New `.sourcevision/project-profile.json` (`ProjectProfile` type) capturing
    primary language, detected frameworks (SwiftUI, AppKit, React, …),
    release infrastructure (release-please, changesets, Cargo, pyproject,
    git-tag build scripts), build and CI surfaces, and import-graph quality.

  No behavior changes yet — schema fields are optional and the profile file is
  emitted but not yet consumed by the finding prompt. Subsequent commits gate
  structural findings on `importGraphQuality` and suppress recommendations
  that contradict detected release infrastructure.

- [#224](https://github.com/en-dash-consulting/n-dx/pull/224) [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8) Thanks [@dnaniel](https://github.com/dnaniel)! - Zone clustering now uses an explicit edge-weight model. `ImportEdge` gained an
  optional `weight` field; Louvain prefers it when set (falling back to
  `symbols.length` for any resolver that hasn't opted in). The Swift resolver
  now reports raw reference counts (a file that references `AppEnvironment` 20
  times is structurally more coupled than one that mentions it once), with each
  edge capped at weight 10 so a single hot edge can't dominate zone assignment.
  Net effect on Swift codebases: composition-root files cluster with the layer
  that uses them heavily, not with the layer whose types they happen to
  import.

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

- [#224](https://github.com/en-dash-consulting/n-dx/pull/224) [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8) Thanks [@dnaniel](https://github.com/dnaniel)! - Stop fabricating findings against documented files. The enrichment prompt now
  includes each batched file's leading doc-comment block as an authoritative
  header excerpt (TS/JS/Swift/Rust/Python/Go/HTML/MD comment conventions are
  recognized). The LLM is explicitly told not to call a documented file
  "undocumented".

  Adds a defensive backstop that drops findings whose text begins with a
  hypothesis ("If X then…", "Should/Might/May/Could/Possibly/Perhaps…",
  "It may/might/could/appears/seems…"). Dropped findings are logged with a
  single-line count so the user knows what was filtered. The prompt guard
  already discouraged these; this filter catches the leaks.

  Also marks `projectDir` as in-memory-only on `ProjectProfile` so the
  on-disk `.sourcevision/project-profile.json` stays portable across machines.

- [#224](https://github.com/en-dash-consulting/n-dx/pull/224) [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8) Thanks [@dnaniel](https://github.com/dnaniel)! - Extend the reference-count edge-weight model to JS/TS imports. The resolver
  now counts how many times each named-import binding actually appears in the
  file body (after the import statement itself) and uses that as the edge
  weight, capped at 10. Same hub-attraction problem the Swift resolver had: a
  file that imports `cheap-helper` and uses it once shouldn't drag toward
  `cheap-helper`'s zone as hard as a file that uses it 30 times. Wildcard and
  default imports keep the baseline weight 1 because there's no parseable
  local alias to count.

- [#224](https://github.com/en-dash-consulting/n-dx/pull/224) [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8) Thanks [@dnaniel](https://github.com/dnaniel)! - Feed the detected project profile into the LLM finding prompt with hard
  constraints that suppress recommendations that don't fit the project's shape:

  - When `importGraphQuality` is `sparse` or `absent` (e.g. a Swift, Rust, or
    Python project with no resolvable JS/TS imports), the LLM is told NOT to
    emit structural findings — those zones come from file-tree proximity and
    can't carry meaningful coupling/cohesion claims.
  - When the repo already has release infrastructure (release-please,
    changesets, package.json, Cargo, pyproject, git-tag build scripts), the LLM
    is told NOT to recommend introducing a VERSION file or competing release
    scheme.
  - When SwiftUI is detected as a framework, the LLM is told not to recommend
    MVVM coordinator/view-model transplants or protocols-for-testability by
    default.
  - When the primary language is anything other than TS/JS, the LLM is told not
    to propose JS/TS-specific patterns (e.g. Combine `.replaceError` on a sink
    whose `Failure` is `Never`).
  - Conditional "If X then Y" findings must be confirmed and rewritten as facts
    or omitted.

- [#224](https://github.com/en-dash-consulting/n-dx/pull/224) [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8) Thanks [@dnaniel](https://github.com/dnaniel)! - Add a Swift import + symbol-reference resolver so sourcevision produces a real
  file→file graph on Swift codebases instead of falling back to proximity-only
  zone detection. Swift's `import X` references modules, not files, so a literal
  import parser would produce zero internal edges — this resolver does two
  passes: (1) external `import X` for framework detection (Foundation, SwiftUI,
  AppKit, etc., classified against an Apple stdlib list), and (2) a project-wide
  declaration index (`class/struct/enum/protocol/actor/extension/typealias`)
  plus a reference scan that emits an internal edge for each project-declared
  symbol used in another file. Comments and string literals are stripped before
  both passes so doc-comment mentions don't produce phantom edges.

  The result is that `importGraphQuality` flips from `"absent"` to `"rich"` on a
  typical SwiftUI app — Louvain produces meaningful zones with real cohesion,
  and the prompt-side gating no longer needs to suppress every structural
  finding on the project.

- [#224](https://github.com/en-dash-consulting/n-dx/pull/224) [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8) Thanks [@dnaniel](https://github.com/dnaniel)! - Register Swift as a first-class language in the language registry so `.swift`
  files are actually discovered and reach the Swift import resolver. Without
  this, `Package.swift` / `.xcodeproj` projects were being treated as TypeScript
  fallback — `.swift` was filtered out of `parseableExtensions` before phase 2
  ran, leaving the import graph empty even though the Swift resolver was wired
  in. Adds the `swiftConfig` (extensions, test/generated patterns, build/skip
  directories, `Package.swift` as module file), wires it through
  `detectLanguage` / `detectLanguages`, and adds Swift to `VALID_LANGUAGE_IDS`.
  Tiebreak preference on tied counts: TypeScript > Swift > Go (preserves the
  legacy "TS wins go.mod+package.json tie" behavior).

- [#224](https://github.com/en-dash-consulting/n-dx/pull/224) [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8) Thanks [@dnaniel](https://github.com/dnaniel)! - Two complementary partitioning fixes that target the "29-file blob with three
  concerns glued together" failure mode on small/medium repos.

  **A. Quarantine out-of-package tests.** When a test file lives in a
  test-only directory (Swift `Tests/<suite>/...`, Vitest/Jest `tests/...`),
  strip it out of Louvain entirely and drop it into its own per-suite
  `tests-<suite>` zone. Tests routinely import production code heavily, which
  previously made Louvain glue the test to whatever it asserted against (a
  classic anti-pattern in the partition).

  Tests COLOCATED with their package (Go's `internal/foo/foo_test.go` next
  to `foo.go`) keep their existing behavior — they stay with the package
  because the directory they live in also contains production code, signaling
  "this test belongs here." Detection: a test directory is "test-only" iff
  no production file shares its directory.

  **B. Project-relative subdivision threshold.** `SUBDIVISION_THRESHOLD` was
  a flat 50 files, meaning a 29-file zone in a 111-file project (26 % of
  the codebase!) never got recursively subdivided. Now `max(12,
floor(totalFiles * 0.15))` — any zone over 15 % of the project triggers
  subdivision regardless of how high its measured cohesion is, because high
  cohesion at large size usually means "many concerns connected by shared
  vocabulary," not "one tight thing."

- [#211](https://github.com/en-dash-consulting/n-dx/pull/211) [`d85139f`](https://github.com/en-dash-consulting/n-dx/commit/d85139fab48b4ad66d5b6b1619243b505b96f0fc) Thanks [@dnaniel](https://github.com/dnaniel)! - SourceVision zone-pin determinism, analyze stability, and Map UX.

  **SourceVision** — Stop spurious enrichment-pass resets on a no-op `analyze`
  (partition-independent input fingerprint reused when code/config is unchanged).
  Zone pins whose target zone did not form are no longer silently dropped — a
  grouped warning finding is emitted (issue [#210](https://github.com/en-dash-consulting/n-dx/issues/210), part 1). New
  `sourcevision.zones.anchors` config declares a named zone from a file glob that
  is forced to exist, making single-target pin consolidations deterministic
  across runs (issue [#210](https://github.com/en-dash-consulting/n-dx/issues/210), part 2). `.rex/` and `.hench/` are excluded from the
  file inventory so generated PRD markdown / run logs no longer skew Overview
  language stats.

  **Web** — Codebase/Zone Map overhaul: deterministic grouped grid layout (no
  overlap), flexbox-centered node labels, cursor-anchored bounded zoom/pan
  (wheel + touch pinch), near-fullscreen File Street View modal, Escape as a
  hierarchical back, and a non-hijacking hover hint. Quick Add now resolves the
  rex CLI from the server's own install (fixes `Cannot find module` for non-n-dx
  projects) with a longer smart-add timeout and an actionable no-API-key error.

- Updated dependencies [[`29bd146`](https://github.com/en-dash-consulting/n-dx/commit/29bd14608135ee9b0ae1168f77226113436da67a), [`29bd146`](https://github.com/en-dash-consulting/n-dx/commit/29bd14608135ee9b0ae1168f77226113436da67a), [`aca6ede`](https://github.com/en-dash-consulting/n-dx/commit/aca6ede08e1182b5307a27e17ee320a33066b8a8)]:
  - @n-dx/llm-client@0.4.2

## 0.4.1

### Patch Changes

- Updated dependencies [[`d512d05`](https://github.com/en-dash-consulting/n-dx/commit/d512d05fe8726aafa635f04b98275dc2520482e4)]:
  - @n-dx/llm-client@0.4.1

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

## 0.3.4

### Patch Changes

- [#197](https://github.com/en-dash-consulting/n-dx/pull/197) [`3aabfef`](https://github.com/en-dash-consulting/n-dx/commit/3aabfefc59c0e6246767e1af0ee4e0ddf0ce8307) Thanks [@endash-shal](https://github.com/endash-shal)! - added more documentation changes

- Updated dependencies [[`3aabfef`](https://github.com/en-dash-consulting/n-dx/commit/3aabfefc59c0e6246767e1af0ee4e0ddf0ce8307)]:
  - @n-dx/llm-client@0.3.4

## 0.3.3

### Patch Changes

- Updated dependencies []:
  - @n-dx/llm-client@0.3.3

## 0.3.2

### Patch Changes

- [#189](https://github.com/en-dash-consulting/n-dx/pull/189) [`907c5fe`](https://github.com/en-dash-consulting/n-dx/commit/907c5fe8ace0139ab44f323f6a411ed35abb1363) Thanks [@dnaniel](https://github.com/dnaniel)! - Refresh the SourceVision Map experience with cohesive zone/import exploration, remove obsolete Zones navigation, gate PR Markdown behind a feature flag, and dedupe promoted sub-analysis zones.

- [#174](https://github.com/en-dash-consulting/n-dx/pull/174) [`9237f50`](https://github.com/en-dash-consulting/n-dx/commit/9237f509d505659f134f52a9effa6a4f9666fe48) Thanks [@dnaniel](https://github.com/dnaniel)! - Add sourcevision LLM eval harness under `tests/gauntlet/sourcevision-evals/` with fixture projects, golden recording pipeline (`pnpm gauntlet:evals:record`), and gated scoring tests (`pnpm gauntlet:evals`). Enables measured eval-score deltas on future optimization PRs (model swaps, payload reduction, heuristic-first classification).

- Updated dependencies []:
  - @n-dx/llm-client@0.3.2

## 0.3.1

### Patch Changes

- Updated dependencies []:
  - @n-dx/llm-client@0.3.1

## 0.3.0

### Patch Changes

- [#167](https://github.com/en-dash-consulting/n-dx/pull/167) [`9ce5ee5`](https://github.com/en-dash-consulting/n-dx/commit/9ce5ee50f9c2a8f90099f2a0fed17475441d55c7) Thanks [@endash-shal](https://github.com/endash-shal)! - more documentation additions and sourcevision token optimizations

- [#165](https://github.com/en-dash-consulting/n-dx/pull/165) [`60c684e`](https://github.com/en-dash-consulting/n-dx/commit/60c684e42a97f12c22ee83a0ad299ade64c57589) Thanks [@endash-shal](https://github.com/endash-shal)! - Added more documentation, small fixes and increased base timeout

- Updated dependencies [[`9ce5ee5`](https://github.com/en-dash-consulting/n-dx/commit/9ce5ee50f9c2a8f90099f2a0fed17475441d55c7), [`04c8310`](https://github.com/en-dash-consulting/n-dx/commit/04c8310e0ea15eb329b4839b71518d015f5f755f), [`04c8310`](https://github.com/en-dash-consulting/n-dx/commit/04c8310e0ea15eb329b4839b71518d015f5f755f)]:
  - @n-dx/llm-client@0.3.0

## 0.2.3

### Patch Changes

- [#155](https://github.com/en-dash-consulting/n-dx/pull/155) [`46184f2`](https://github.com/en-dash-consulting/n-dx/commit/46184f2130fef7c6394a2dba1581e3c350b3b817) Thanks [@endash-shal](https://github.com/endash-shal)! - model and quality of experience improvements

- Updated dependencies [[`46184f2`](https://github.com/en-dash-consulting/n-dx/commit/46184f2130fef7c6394a2dba1581e3c350b3b817)]:
  - @n-dx/llm-client@0.2.3

## 0.2.2

### Patch Changes

- [#138](https://github.com/en-dash-consulting/n-dx/pull/138) [`deb1b73`](https://github.com/en-dash-consulting/n-dx/commit/deb1b731a25ae3b97e833ecff82b5fa5e9045bba) Thanks [@endash-shal](https://github.com/endash-shal)! - This change optimizes some code, adds timeouts and big fixes for major use cases. No new functionality is added.

- Updated dependencies [[`deb1b73`](https://github.com/en-dash-consulting/n-dx/commit/deb1b731a25ae3b97e833ecff82b5fa5e9045bba)]:
  - @n-dx/llm-client@0.2.2

## 0.2.1

### Patch Changes

- Updated dependencies []:
  - @n-dx/llm-client@0.2.1

## 0.2.0

### Patch Changes

- Updated dependencies []:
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

- [#109](https://github.com/en-dash-consulting/n-dx/pull/109) [`9c2963f`](https://github.com/en-dash-consulting/n-dx/commit/9c2963fcb95e9e80c4702878c958f486bf5f9fbb) Thanks [@dnaniel](https://github.com/dnaniel)! - ### SourceVision

  - **Zone stability:** Louvain community detection now seeds from previous zone assignments, preserving topology across runs. Files stay in their previous zones unless import structure genuinely shifts.
  - **Zone identity preservation:** Zones with >50% file overlap with a previous zone inherit its ID and name, preventing the LLM from inventing new names each run.
  - **Stability bias:** Synthetic co-zone edges reinforce previous zone membership during Louvain optimization. Configurable weight (default 0.5x median import edge).
  - **Stability reporting:** New `stability` field in zones.json tracks file retention, persisted/new/removed zones, and reassigned files between runs.
  - **Finding category taxonomy:** Findings now carry a `category` field (`structural`, `code`, `documentation`) enabling downstream filtering. LLM prompts request categories; regex heuristic classifies when LLM doesn't provide one.
  - **Finding staleness validation:** Findings referencing deleted/moved files are automatically skipped during `rex recommend`.
  - **Weighted cohesion metrics:** Project-wide averages weighted by zone file count. Zones with <5 files excluded from aggregates (unreliable metrics). Both weighted and unweighted averages reported.
  - **Small-zone merge logging:** Configurable merge threshold with debuggability logging.
  - **Git SHA refresh:** `manifest.gitSha` now updated at analysis start, not just init time.

  ### Rex

  - **Self-heal: exclude structural findings:** `--exclude-structural` flag on `rex recommend` skips zone boundary opinions. Self-heal loop passes it by default.
  - **Self-heal: file-level regression guard:** Progress signals shifted from zone-relative (weighted cohesion) to zone-independent metrics (circular deps, code findings, unused exports).
  - **Zone pin discoverability:** `ndx analyze` suggests zone pins when structural findings detected. `ndx config --help` documents `sourcevision.zones.pins`. `rex recommend` shows pin tip for structural findings.
  - **Workflow split:** Base n-dx workflow in `n-dx_workflow.md` (always updated on init) + user customizations in `workflow.md` (preserved across re-init). Prohibited changes section prevents lint-suppress-only commits.
  - **Stats fix:** Childless features now counted in `get_prd_status` totals.
  - **Config routing:** `sourcevision.*` config keys now route to `.n-dx.json` for zone pin management.

  ### Web Dashboard

  - Zone slideout shows "pinned" badge on files with zone pin overrides.
  - Server augments `/api/sv/zones` response with zone pins from `.n-dx.json`.

  ### CLI

  - Fix release workflow: use bash wrapper script for changeset version command (changesets/action splits on whitespace without a shell).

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

- Updated dependencies [[`616c799`](https://github.com/en-dash-consulting/n-dx/commit/616c799ef0ef2ed9f96acadb6ba5540270a07a82), [`d940a48`](https://github.com/en-dash-consulting/n-dx/commit/d940a48af8ca288642efebf90a5786ee59bf6a88), [`17e486a`](https://github.com/en-dash-consulting/n-dx/commit/17e486a391d85a65e62d231539bff0a2ee212dc8)]:
  - @n-dx/llm-client@0.1.9

## 0.1.8

### Patch Changes

- Updated dependencies []:
  - @n-dx/llm-client@0.1.8
