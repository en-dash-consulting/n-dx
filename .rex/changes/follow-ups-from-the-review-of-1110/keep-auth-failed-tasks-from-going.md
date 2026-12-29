---
id: "f5fe7f81-1d38-419c-afa7-02f8bba52e14"
type: "task"
title: "Keep auth-failed tasks from going silently stuck in autonomous runs"
slug: "keep-auth-failed-tasks-from-going"
description: "Auth-failed runs are recorded as failed, which counts as a hard failure for stuck detection (packages/hench/src/agent/analysis/stuck.ts:51-54; cli-loop.ts:2625; loop.ts:2353). After maxFailedAttempts (default 3) the task still shows pending but auto-selection skips it silently, with no end date. The PR introduced the 'pending, runnable once signed in' status; before it, deferred tasks were never auto-picked, so stuck counting did not matter for them."
acceptanceCriteria:
  - "A run that failed only on vendor sign-in does not count toward the task's stuck threshold"
  - "A task auto-selection skips as stuck says so where the operator looks (status or the run summary), instead of showing a plain pending"
  - "A test runs maxFailedAttempts sign-in failures and the task is still picked once signed in"
priority: "high"
source: "ndx-adversarial-review"
---
