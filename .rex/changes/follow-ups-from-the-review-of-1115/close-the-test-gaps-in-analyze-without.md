---
id: "513b147f-7ef3-42b7-bb4c-97a5a345569e"
type: "task"
title: "Close the test gaps in analyze-without-init and --discover"
slug: "close-the-test-gaps-in-analyze-without"
description: "Running analyze twice is untested. The fresh-repository test relies on git status, which is blind to ignored paths, .git/ and anything outside the repository, instead of a before/after snapshot of the tree. Nothing tests that --jobs reaches the pool or how a timeout is handled, and the model-mode test ignores the exit status and inherits credentials."
acceptanceCriteria:
  - "Tests cover a second analyze run, --jobs reaching the pool, and a timeout"
  - "The fresh-repository test compares directory snapshots, including outside the repository"
  - "The model-mode test asserts its exit status and runs with a filtered environment"
priority: "low"
source: "ndx-adversarial-review"
---
