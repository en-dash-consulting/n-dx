---
id: "0b8a59e8-a3af-4eda-a9a7-e9acebdecf94"
type: "change"
title: "Move CI's macOS web job back to Apple silicon"
slug: "move-ci-s-macos-web-job-back-to-apple"
shortTitle: "Move the Mac web CI job back"
summary: "The Mac tests for the web package failed in two of five runs on GitHub's Intel Macs, and almost never fail on Apple silicon. They go back to Apple silicon so a failed check points at a real problem; the other three jobs stay on Intel, which is easier to get."
intent: "Change c867e924 put three macOS groups of ci.yml's `test` job on macos-15-intel: rex+sourcevision, hench and web. Since then `web` has failed in 2 of its 5 finished Intel runs, each time in a different test, and passed when re-run. Run 51170598112 attempt 1: both tests in hub-update-restart.test.ts, cause unknown. Run 51235064054 attempt 1: the over-cap chunked body test in request-security.test.ts, where the whole job appears to have stalled for about 11 seconds. On macos-latest, `web` failed 3 of 235 jobs that ran between 2026-11-30 and 2026-12-22. The user decided to move `web` back to macos-latest and leave the others on Intel.\n\nScope, and nothing else:\n1. .github/workflows/ci.yml, `test` job: remove the include entry with `group: web` and `machine: macos-15-intel`. With no `machine`, web runs on macos-latest. Leave the rex+sourcevision and hench entries, `runs-on: ${{ matrix.machine || matrix.os }}`, the CLI Smoke (macOS) entry and the grammar cache key as they are.\n2. Comments in ci.yml that this makes wrong. The `build` job's comment says three of the four macOS groups are on Intel: now two. The comment above the include entries: two groups run on Intel; web stays on macos-latest because it failed in 2 of 5 Intel runs (51170598112 and 51235064054, first attempts) against 3 of 235 jobs on Apple silicon. Say the failures were in different tests and that one is unexplained; do not claim Intel is the cause. Replace the one-run Intel timings with the range over three runs (51158226872, 51170598112, 51235064054): hench 8.3 to 13.8 minutes, rex+sourcevision 9.3 to 19.1, against the 20 minute limit. Keep what it says about root+llm-client. Keep the comment short.\n3. tests/e2e/ci-node-versions.test.js: in \"runs each macOS group on its machine\", expect macos-latest for web, and correct the comment above it. Change no other assertion.\n\nDo not change any check name, timeout, job count, trigger, permission or concurrency setting, any other workflow, or any test under packages/. No changeset: nothing under packages/ changes."
acceptanceCriteria:
  - "Tests (macOS, web) and Tests (macOS, root+llm-client) run on macos-latest; CLI Smoke (macOS) and Tests (macOS, rex+sourcevision | hench) run on macos-15-intel"
  - "Compared with origin/main, ci.yml has the same job count, check names and timeouts"
  - "The test that maps each macOS group to its machine expects macos-latest for web and still covers all four groups"
  - "No comment in ci.yml says web runs on Intel or that three groups do"
  - "ci-node-versions, ci-grammar-steps, ci-draft-pr-gate, ci-merge-queue-trigger and ci-audit-gate tests pass, with no existing assertion removed or loosened compared with origin/main"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "high"
discoveredFrom: {"item":"c867e924-6be0-4f3d-be8d-f95b08188ac6"}
tags:
  - "ci"
  - "macos"
source: "conversation"
---
