---
id: "22e4c58c-6192-4640-bc57-f52f3c6f72b4"
type: "change"
title: "Test health A: fix host-dependent failures, enforce the unit tier, add a hermetic e2e harness, and measure every tier"
slug: "test-health-a-fix-host-dependent"
shortTitle: "Test health A: fixes, tier contract, harness, measurement"
summary: "Makes n-dx's own test suite give the same verdict on any machine and reports how much of the code each kind of test covers. It fixes six tests that fail on a developer machine today, one of which hides a real bug where a no-network command can still contact the npm registry."
intent: "First of two test-health changes for n-dx's own suite, from the December 2026 test review.\n\nFindings this change acts on:\n- Six tests fail on a developer machine and pass in CI, all from ambient state leaking in: a `rex` binary on PATH (sourcevision's branch-work-collector spawns `rex tree` from PATH, and that child runs its own update check, so `ndx init --no-llm` and `analyze --fast` can reach the npm registry); the XDG default git ignore file (`~/.config/git/ignore`) hiding `.env`; real total memory deciding hub pressure; a GOPATH that does not exist; a PHP skip guard that checks the pack loads rather than that its grammar is built.\n- TESTING.md defines the unit tier as \"no I/O, no network\" but nothing enforces it. By pattern matching, about 176 of 1,518 unit test files spawn a process, bind a port or call localhost (74 of the port binders are web `unit/server` tests), and about 146 use a real sleep before asserting.\n- Root suites (tests/unit, tests/integration, tests/e2e) are documented as unmeasurable. Vitest 5's `coverage.autoAttachSubprocess` measures them: packages/core is 74.7% line covered (2,466 uncovered lines) and has no floor.\n- Per-test-file coverage shows 29% of package test files add no unique line, but there is no script to reproduce that.\n\nDecisions already taken with the user:\n- Unit tests may read and write under a temp directory they create. Spawning a process, binding a port, any network call and a real sleep are forbidden at the unit tier and enforced at runtime. A unit test that needs a spawned `git` is an integration test.\n- Existing offenders go on a register that shrinks, like the wall-clock register. Web `unit/server` tests move to `integration/` first; rewriting them to call handlers directly is later work.\n- The hermetic harness consolidates the existing setup files (session env, ndx home, sandbox env, git config) and adds a scrubbed PATH, a temp home, the git ignore file and network blocked by default. The scrubbed PATH is an allow-list computed on the runner (node, git, and `sh` on Windows, plus system directories), never a hard-coded string. Windows needs USERPROFILE, APPDATA and LOCALAPPDATA redirected, not only HOME.\n- The hostile profile (decoy `ndx`/`rex` on PATH, a global gitignore containing `.env`, a missing GOPATH, an unusual memory size) ships for macOS and Linux first; Windows follows once the allow-list is proven.\n\nOut of scope here: consolidating near-duplicate tests and adding smoke tests for untested commands (Test health B)."
acceptanceCriteria:
  - "The six tests named in the description pass on a machine with a `rex` binary on PATH, a global gitignore containing `.env`, 32 GB of memory, a GOPATH that does not exist and no built PHP grammar"
  - "`ndx init --no-llm .` and `ndx analyze --fast .` make no network request when `rex` and `ndx` binaries from another install are on PATH, covered by a test that fails on the code before this change"
  - "Sourcevision reads the PRD with the rex CLI of its own install, not whichever `rex` is first on PATH"
  - "A unit-tier test that spawns a process, binds a port, makes a network call or awaits a real sleep fails with a message naming the rule and telling the author to move it to the integration tier, unless its file is on the offender register"
  - "The offender register lists every existing unit test file exempt from the tier rule and a policy test fails when a file not on the register breaks the rule or a listed file no longer needs the exemption"
  - "Web `tests/unit/server` tests that start a real HTTP server live under `tests/integration` and the suite still passes on Ubuntu, macOS and Windows CI"
  - "E2E and integration spawns go through one harness that sets a scrubbed PATH, a temp home (HOME, XDG_CONFIG_HOME, and on Windows USERPROFILE, APPDATA and LOCALAPPDATA), a fixture git config with an empty excludes file, and refuses network unless the test opts in"
  - "A hostile-profile run of the root suite passes on macOS and Linux, and is documented in TESTING.md with the command that runs it"
  - "`pnpm test:coverage` measures the root suites with subprocess coverage, reports line coverage for packages/core and scripts, and fails below a floor set for packages/core"
  - "A script next to `coverage:lines` prints, per package, covered lines by number of covering test files, test files with no unique line, and pairs of test files whose covered-line sets are at least 90% identical"
  - "TESTING.md no longer says root suites cannot be measured, and states the unit-tier contract including the temp-directory allowance"
touches:
  - "4d39b5b0-fd9d-45ad-a510-30551d185556"
priority: "high"
tags:
  - "testing"
  - "test-health"
  - "flake-resistance"
source: "ndx-capture"
---
