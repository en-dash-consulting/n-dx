---
id: "1f640218-7444-4424-ab05-9e9f72db2c1e"
type: "task"
title: "Split the root CI test suite in two so no job runs near its limit"
slug: "split-the-root-llm-client-ci-test"
shortTitle: "Split the root CI test suite in two"
summary: "The slowest CI test job takes most of its time limit on macOS and Windows and has been cancelled mid-run more than once, which shows up as a failed check on changes that broke nothing. This splits its largest suite across two jobs so a cancelled job stops being a normal event, without renaming the checks the repository already requires."
description: "In `.github/workflows/ci.yml` the `root+llm-client` matrix group runs the root suite with llm-client, lang-kit, lang-runtime and six language packs. Measured on nine finished jobs: root alone takes 589 to 689 s on macOS and 627 to 1009 s on Windows; llm-client 42 to 89 s; all packs together 74 to 108 s; whole job up to 16.7 minutes of 20 on macOS and 23.0 of 25 on Windows. Moving only the packs out saves about two and a half minutes and leaves Windows at about 83% of its limit, so root itself is split.\n\nShape:\n- `root+llm-client` keeps its name and holds root shard 1 of 2 plus llm-client. The ruleset protecting main requires `Tests (<OS>, root+llm-client)` on all three OS, so the name must keep reporting.\n- One new group holds root shard 2 of 2 plus lang-kit, lang-runtime and every lang pack. Twelve test jobs become fifteen.\n- Root is divided with vitest's `--shard`, which puts every file in exactly one shard with no list to maintain. On the stack base it gives 133 files each and 57/43 (macOS) and 59/41 (Windows) of measured time. Fall back to an explicit list, with a test that every root file is in exactly one half, only if the slower shard misses the target below.\n- `.github/workflows/release.yml` gets the same two groups.\n\nScript work: `scripts/run-all-tests.mjs` rejects `--shard` today (`Unknown suite`), so it needs a way to name half of root while plain `root` still means all of it. `scripts/run-vitest-bind-aware.mjs` must report only that shard's skipped or excluded files, not every excluded root file in both halves.\n\nDo not raise any timeout. Measure after the web server test move and the test isolation work are in, since both change root's time, and repeat the measurement once Test health B's e2e tests are in, because the shard boundary follows a hash of each file's path.\n\nThe new group's three checks are not required until the repository owner adds them to the ruleset. Half of root would otherwise be able to fail without blocking a merge, so the PR description carries a merge-day step naming the three exact check names to add when the stack merges into main.\n\nIf hench's guard refuses an edit to `.github/workflows/`, stop and report; do not work around the guard."
acceptanceCriteria:
  - "The CI test matrix keeps a group named `root+llm-client` holding root shard 1 of 2 and llm-client, and adds one group holding root shard 2 of 2, lang-kit, lang-runtime and every lang pack, on Linux, macOS and Windows"
  - "`.github/workflows/release.yml` runs the same two groups"
  - "No job's `timeout-minutes` is higher than before the change"
  - "`scripts/run-all-tests.mjs` accepts a label for each half of root, and plain `root` still runs every root test file"
  - "A test proves every root test file runs in exactly one of the two halves"
  - "The bind-aware runner's report of skipped or excluded files names only the files in the shard it ran"
  - "On a CI run of this branch, each of the two jobs finishes in under 75% of its limit on every OS, and the PR description gives the measured minutes per job"
  - "`scripts/grammar-suites.mjs` returns the right answer for both groups, and a test pins that the group containing the packs builds grammars"
  - "The workflow's header comment states the new group count, job count and measured suite times"
  - "The PR description lists the three new check names as a merge-day step: add them to the ruleset protecting main when the stack merges"
priority: "medium"
tags:
  - "testing"
  - "ci"
source: "ndx-capture"
blockedBy:
  - "0083c82a-8768-48ac-8374-8171d8ff8dd7"
---
