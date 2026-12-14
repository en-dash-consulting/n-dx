---
id: "c988ee5d-69f3-41fc-bc55-1c5565cbeda2"
type: "task"
title: "Fix the two failing git-config-roots tests: opt the hook fixture into core.hooksPath and isolate the seatbelt git run from GIT_CONFIG_GLOBAL"
slug: "fix-the-two-failing-git-config-roots"
shortTitle: "Fix failing git-config-roots tests"
summary: "Two of the new sandbox tests fail because of how the shared test setup configures git, not because of the fix itself; this corrects the tests so they check the fix."
description: "Only `packages/hench/tests/unit/guard/git-config-roots.test.ts` changes; do not touch `src/`. The repository's test setup (`tests/setup-session-env.js`) sets `GIT_CONFIG_GLOBAL` to a temp config (`$TMPDIR/ndx-test-git-<uid>/gitconfig`) whose `core.hooksPath` points at an empty directory. Two tests fail because of it:\n\n1. \"sandbox builders use gitConfigReadRoots > tool, vendor-CLI and git-hook profiles grant the symlink targets\": `prepareConfinedHooks` returns null (TypeError reading `dispose` of null) because the fixture writes `.git/hooks/pre-commit` but the inherited global `core.hooksPath` points elsewhere, so no executable hooks are found. Opt the fixture repo in the way `tests/unit/guard/git-hooks.test.ts` `repoWithHooks` does: write the hook into a repo-relative directory (e.g. `.husky/pre-commit`, mode 0755) and run `git config core.hooksPath .husky` in the repo. Also assert `hooks` is non-null with `expect(hooks).not.toBeNull()` before using it, and guard the `finally` disposes against null so a failure reports the real assertion.\n\n2. \"seatbelt with symlinked git config > runs git status when config and ignore are symlinks\": git under sandbox-exec fails with `fatal: unable to access '<tmp>/ndx-test-git-501/gitconfig': Operation not permitted` because the child inherits `GIT_CONFIG_GLOBAL` (and possibly `GIT_CONFIG_NOSYSTEM`/`GIT_CONFIG_SYSTEM`) from the test process, so git reads that ungranted file instead of the temp home's `~/.gitconfig`. Build the child env from `process.env` with `GIT_CONFIG_GLOBAL`, `GIT_CONFIG_SYSTEM`, `GIT_CONFIG_NOSYSTEM`, `GIT_CONFIG_COUNT`, `GIT_CONFIG_PARAMETERS` and any `GIT_CONFIG_KEY_*`/`GIT_CONFIG_VALUE_*` removed, then add `inv.env`, `HOME: home`, `XDG_CONFIG_HOME: join(home, \".config\")`. Do the same for the `git init` call that sets up that repo. If on reflection the fixture also needs `GIT_CONFIG_NOSYSTEM=1` to avoid reading an ungranted system config, set it explicitly.\n\nRun the file with `node_modules/.bin/vitest run tests/unit/guard/git-config-roots.test.ts` from `packages/hench` (pnpm itself is a corepack shim the sandbox blocks, so call the vitest binary directly). All 8 tests must pass on macOS. Commit with the task's N-DX-Item trailer."
acceptanceCriteria:
  - "The builders test opts its fixture repo into core.hooksPath like git-hooks.test.ts and asserts prepareConfinedHooks returned a non-null result"
  - "The seatbelt git status test runs git without the test harness's GIT_CONFIG_* variables, so git reads the temp home's symlinked config"
  - "All tests in packages/hench/tests/unit/guard/git-config-roots.test.ts pass on macOS"
  - "No file under packages/hench/src changes"
priority: "high"
run: {"skipTestGate":true,"contextNotes":"pnpm is a corepack shim the sandbox blocks (~/.cache/node/corepack is not granted); run tests with node_modules/.bin/vitest directly. The operator runs the full suites outside the sandbox after this run."}
tags:
  - "hench"
  - "sandbox"
  - "tests"
---
