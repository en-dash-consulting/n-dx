---
id: "146f2a82-9084-4f34-8728-9ecfafc61984"
type: "change"
title: "Run CI's macOS jobs on GitHub's Intel Mac runners (macos-15-intel)"
slug: "run-ci-s-macos-jobs-on-github-s-intel"
shortTitle: "Run macOS CI on Intel runners"
summary: "GitHub keeps cancelling our Mac test jobs because it has too few Apple silicon machines. This tries its Intel Macs instead, which were nearly always available, so pull requests stop waiting on repeated re-runs."
intent: "Since 2026-11-30, 282 macos-latest (Apple silicon) jobs in ci.yml were cancelled because GitHub never found a runner, against 1204 that ran. Re-running helps only partly: since 2026-12-15 a re-run job got a runner 40 times out of 60. In standalone-exe.yml, macos-15-intel jobs ran 17 of 18 times and macos-15 (Apple silicon) jobs 13 of 20.\n\nMove ci.yml's five macOS jobs from macos-latest to macos-15-intel, so a manual CI run on this branch can measure whether every suite passes there and how long each job takes.\n\nScope, and nothing else:\n1. .github/workflows/ci.yml, `build` job: the CLI Smoke (macOS) matrix entry uses `os: macos-15-intel`.\n2. .github/workflows/ci.yml, `test` job: the `os` axis and the macOS `include` entry use macos-15-intel in place of macos-latest. The two values must match, or the include entry becomes a separate job.\n3. .github/workflows/ci.yml, grammar cache: the key gains `${{ runner.arch }}` after `${{ runner.os }}`, the same form standalone-exe.yml uses. The cache holds per-architecture toolchains, so with the old key an Intel job restores the Apple silicon cache and downloads its own toolchain again on every run.\n4. Comments in ci.yml that this makes wrong. Say briefly why the Intel label is used (runner shortage, late 2026) and that the macOS 15 images retire in November 2027 (https://github.com/actions/runner-images/issues/15456). Do not claim that the suites pass or how long they take on Intel: that is not measured yet. Keep the existing measurements, and say they are from macos-latest.\n5. tests/e2e/ci-node-versions.test.js: the OS list in \"runs every group on Node 22 on every OS\" names macos-15-intel in place of macos-latest. Change no other assertion.\n\nDo not change any check name, any timeout, the Linux or Windows entries, the Node 26 entries, triggers, permissions or concurrency, or any other workflow. No changeset: nothing under packages/ changes. Whether main keeps Apple silicon is decided after the measurements, not here."
acceptanceCriteria:
  - "Every macOS job in ci.yml (CLI Smoke (macOS) and the four Tests (macOS, …) groups) runs on macos-15-intel, and no job in ci.yml uses macos-latest"
  - "The check names CLI Smoke (macOS), CLI Smoke Parity and Tests (macOS, root+llm-client | rex+sourcevision | hench | web) are unchanged, and the number of jobs is unchanged"
  - "No timeout in ci.yml changes"
  - "The grammar cache key in ci.yml includes runner.arch"
  - "ci-node-versions, ci-grammar-steps, ci-draft-pr-gate, ci-merge-queue-trigger and ci-audit-gate tests pass, with no assertion removed or loosened"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "high"
tags:
  - "ci"
  - "macos"
source: "conversation"
---
