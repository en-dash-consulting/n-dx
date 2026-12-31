---
id: "9ff473c8-31c4-4dfb-82f7-26d22fd4da41"
type: "task"
title: "Record tests that pass only on rerun"
slug: "record-tests-that-pass-only-on-rerun"
summary: "When a test fails and then passes on the same code, we will record it. That shows which unreliable tests cost the most and whether fixes worked."
description: "Find CI jobs that failed and then passed on a later attempt of the same commit, and count failures by test name. Read the failed attempt's check-run annotations: `gh run view --job --log` returns the last attempt's log even for an earlier attempt's job. Include post-merge runs on main whose tree matches the PR head, since a failure there on code that already passed is a flake signal too. Report in the same place as the coverage check."
acceptanceCriteria:
  - "A report lists each test that failed and then passed on the same commit, with its count, operating system and last date"
  - "Failures are read from the attempt that failed"
  - "Jobs that lost their runner are counted apart from test failures"
  - "A test covers a job that failed on attempt 1 and passed on attempt 2"
priority: "medium"
tags:
  - "trust-in-ci"
source: "ndx-capture"
---
