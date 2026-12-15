---
id: "dfab142c-38d1-4832-baa4-f31b7e090a27"
type: "task"
title: "Measure tier-mismatch hits on this repository against Test health A's unit-tier register, within a stated tolerance"
slug: "measure-tier-mismatch-hits-on-this"
shortTitle: "Tier mismatch on n-dx vs the register"
summary: "Checks the new tier-mismatch finding against the hand-built list of unit tests that break the unit-tier rule in this repository, and states how closely they agree."
description: "Run the worktree's own sourcevision build on this repository: `node packages/sourcevision/dist/cli/index.js analyze --fast .` from the worktree root, never `ndx` on PATH (a runner built from main with none of this branch's code), `--fast` only, and never commit `.sourcevision/` output. Compare its tier-mismatch findings with Test health A's register of unit-tier offenders (PR 1 of the stack). That register is not on the stack base yet; until it is, this task stays blocked on it and the criterion is reported as not met.\n\nThe static side counts only behaviors with `mocked === false`. A behavior with `mocked: true`, or with no `mocked` field (the analysis cannot tell), is not a hit; report the number of unit-tier tests left out because the field is absent as a separate line.\n\nWhen the register is available, report (do not fix a tolerance now):\n- recall (register entries the analyzer flags) and precision (analyzer hits the register lists);\n- every miss and every analyzer-only hit in a named category: dynamic spawn, helper deeper than one hop, mocked module or global, injected fake, fake timers, temp-dir only, pattern gap, register error, other (explained).\nFix a pattern gap in lang-kit's table only when the category is \"pattern gap\", with a regression test. The tolerance is set from this report, once the register lands, by the design owner and the user.\n\nThe review's regex script (`unit-io.mjs`, about 176 files) is approximate and is not the reference; its overlap goes in the PR description as a sanity number only."
acceptanceCriteria:
  - "Running the analyzer on this repository flags the unit-tier offenders that Test health A's register lists, within a stated tolerance (the tolerance is set by the design owner and the user from this task's report)"
  - "The register is compared with tests.json itself (unit-tier tests with a spawn, bind, network or sleep behavior whose mocked === false), never with the findings list in zones.json, whose display is capped"
  - "The report gives recall and precision against the register and puts every miss and every analyzer-only hit in a named category"
  - "Pattern gaps found this way are fixed in lang-kit's table with a regression test"
priority: "medium"
tags:
  - "sourcevision"
  - "testing"
  - "verification"
blockedBy:
  - "59001070-8247-4544-b0af-8e7cdc80d231"
---
