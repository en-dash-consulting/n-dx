---
id: "dfab142c-38d1-4832-baa4-f31b7e090a27"
type: "task"
title: "Measure tier-mismatch hits on this repository against Test health A's unit-tier register, within a stated tolerance"
slug: "measure-tier-mismatch-hits-on-this"
shortTitle: "Tier mismatch on n-dx vs the register"
summary: "Checks the new tier-mismatch finding against the hand-built list of unit tests that break the unit-tier rule in this repository, and states how closely they agree."
description: "Run the worktree's own sourcevision build (`analyze --fast`) on this repository and compare its tier-mismatch findings with Test health A's register of unit-tier offenders (PR 1 of the stack). That register is not on the stack base yet; until it is, this task stays blocked on it and the criterion is reported as not met.\n\nWhen the register is available: list hits in both, analyzer-only and register-only, explain each register-only miss (pattern gap, dynamic call, helper indirection) and fix pattern gaps in lang-kit's table where the miss is a pattern gap. State the tolerance in the PR (proposal: recall ≥ 90% of register entries, every analyzer-only hit explained), and add a small regression test for any pattern added.\n\nThe review's regex script (`unit-io.mjs`, about 176 files) is approximate and is not the reference; its overlap goes in the PR description as a sanity number only."
acceptanceCriteria:
  - "Running the analyzer on this repository flags the unit-tier offenders that Test health A's register lists, within a stated tolerance"
  - "Each register entry the analyzer misses is explained, and pattern gaps found this way are fixed with a regression test"
priority: "medium"
tags:
  - "sourcevision"
  - "testing"
  - "verification"
blockedBy:
  - "59001070-8247-4544-b0af-8e7cdc80d231"
---
