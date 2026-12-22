---
id: "c867e924-6be0-4f3d-be8d-f95b08188ac6"
type: "change"
title: "Keep CI's macOS root+llm-client job on Apple silicon and the other four on Intel"
slug: "keep-ci-s-macos-root-llm-client-job-on"
shortTitle: "Keep the largest Mac CI job on Apple silicon"
summary: "Four of our five Mac test jobs fit on GitHub's Intel Macs, which are far easier to get. The largest is too slow there, so it stays on Apple silicon until it is split in two."
intent: "Change 146f2a82 moved all five macOS jobs in ci.yml to macos-15-intel. The manual run 51158226872 measured them (one run, 2026-12-22): CLI Smoke 2.4 min, hench 13.8, web 14.1 and rex+sourcevision 15.3, all passed; root+llm-client was killed at its 20 minute limit with no failed test and the root suite unfinished. Every job got a runner within about three minutes. The user decided to keep the four on Intel and return root+llm-client to macos-latest until PR #1207 splits the root suite.\n\nScope, and nothing else:\n1. .github/workflows/ci.yml, `test` job. The `os` axis and the macOS include entry (`runner: macOS`, `timeout: 20`) go back to macos-latest. `runs-on` becomes `${{ matrix.machine || matrix.os }}`. Three include entries, each with `os: macos-latest`, one `group` (rex+sourcevision, hench, web) and `machine: macos-15-intel`, merge into the existing combinations. They must not create new jobs, so they may set no other key. root+llm-client gets no `machine`, so it runs on macos-latest.\n2. The `build` job's CLI Smoke (macOS) entry stays on macos-15-intel, and the grammar cache key keeps runner.arch: macOS jobs now run on both architectures.\n3. Comments in ci.yml: replace those the change makes wrong. Say which jobs run where and why, give the Intel times above with the run id and that they come from one run, and say root+llm-client can move once the root suite is split. Drop \"the Intel runner's are not measured yet\". Keep it short.\n4. tests/e2e/ci-node-versions.test.js: restore macos-latest in the OS list of \"runs every group on Node 22 on every OS\". Add a test that resolves each macOS combination of the `test` job to its machine, using the job's own runs-on rule, and requires macos-latest for root+llm-client and macos-15-intel for rex+sourcevision, hench and web. It must fail if an entry is lost, or if runs-on goes back to matrix.os alone. Change no other assertion.\n\nDo not change any check name, timeout, job count, Linux, Windows or Node 26 entry, trigger, permission or concurrency setting, or any other workflow. No changeset: nothing under packages/ changes. Outside the scope: README.md and packages/core/README.md, which say macOS CI runs on macos-latest."
acceptanceCriteria:
  - "Tests (macOS, root+llm-client) runs on macos-latest; CLI Smoke (macOS) and Tests (macOS, rex+sourcevision | hench | web) run on macos-15-intel"
  - "Compared with origin/main, ci.yml has the same job count, check names and timeouts"
  - "A test fails if a macOS group resolves to the wrong machine or runs-on ignores matrix.machine"
  - "The grammar cache key in ci.yml still includes runner.arch"
  - "ci-node-versions, ci-grammar-steps, ci-draft-pr-gate, ci-merge-queue-trigger and ci-audit-gate tests pass, with no existing assertion removed or loosened compared with origin/main"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "high"
discoveredFrom: {"item":"146f2a82-9084-4f34-8728-9ecfafc61984"}
tags:
  - "ci"
  - "macos"
source: "conversation"
---
