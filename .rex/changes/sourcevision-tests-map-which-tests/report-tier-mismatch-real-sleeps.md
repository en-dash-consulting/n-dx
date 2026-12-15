---
id: "59001070-8247-4544-b0af-8e7cdc80d231"
type: "task"
title: "Report tier mismatch, real sleeps before assertions and wall-clock assertions as zones.json findings"
slug: "report-tier-mismatch-real-sleeps"
shortTitle: "Tier-mismatch and timing findings"
summary: "Flags unit tests that secretly start processes, open ports or wait on real time, which make the suite slow and flaky."
description: "In the same findings module as the untested/redundancy kinds (`packages/sourcevision/src/analyzers/tests-findings.ts`; extend it), from tests.json `behaviors`. Every finding this task adds has category `tests`, like the module's others, so `ndx self-heal` neither counts nor acts on it. `mocked` is three-state: `true` mocked (fake timers included), `false` determined real, absent when the analysis cannot tell (pack facts). **Only `mocked === false` counts as real behaviour**; never use a truthiness check.\n- **Tier mismatch**: a test with tier `unit` and a `spawn`, `bind`, `network` or `sleep` behavior with `mocked === false`: `Tier mismatch: <test> is a unit test but <behavior> (<callee>, <file>:<line>)`, one finding per test file listing every offending behavior (including those located in an imported helper, naming the helper file), severity `warning`. Writing under a temp directory is allowed at the unit tier and is not a behavior. A behavior the test mocks is not a mismatch. Cap the findings per run the way `Untested:` is capped, most offending behaviors first and then path, with a summary finding stating \"12 of N shown\".\n- **Mock state unknown**: unit-tier tests whose `spawn`, `bind`, `network` or `sleep` behaviors have no `mocked` field get no per-test finding and no warning. Instead at most one `info` finding per zone: `<N> unit-tier tests call spawn or network APIs; this language's analysis cannot see mocks, so they may be mocked` (N counts test files; name the behaviour kinds actually present), with a capped list of tests. A test with both a `false` and an absent behavior gets the warning for the `false` ones only.\n- **Real sleep before an assertion**: a `sleep` behavior with `mocked === false` in any tier followed by an assertion within the same test body: severity `info`, aggregated per zone (one finding per zone with a count and a capped list of test:line sites). This repository has roughly 146 real sleeps; one finding per site would bury zones.json.\n- **Wall-clock assertion**: a `wall-clock` read with `mocked === false` whose value reaches an assertion (e.g. elapsed-time `expect(...).toBeLessThan`): severity `info`, aggregated per zone the same way (roughly 105 wall-clock reads here). Approximate detection is acceptable if stated in the doc comment; say what it misses.\nAssertion detection for JS/TS reads the engine's TS parse; for packs, use only what the fact carries (no Python logic in sourcevision); document the limit.\n\nUnit tests on in-memory inputs, including the temp-dir, fake-timer and mocked non-cases, a helper-located spawn, and both `mocked` cases: `false` gives the warning, absent gives only the per-zone info line. Patch changeset for `@n-dx/sourcevision`.\n\nIf you run the analyzer on this repository, use the worktree build (`node packages/sourcevision/dist/cli/index.js analyze --fast .`), never `ndx` on PATH, `--fast` only, and never commit `.sourcevision/` output. Put the number of tier-mismatch findings before the cap in the run summary."
acceptanceCriteria:
  - "A test under a unit directory that spawns a process, binds a port, calls the network or awaits a real sleep with mocked === false produces a tier-mismatch warning naming the test and the behavior, including a behavior located in an imported helper"
  - "A temp-directory write, a fake-timer advance and a spawn, bind, network call or sleep the test mocks do not produce a tier-mismatch finding"
  - "A unit-tier test whose behaviors have no mocked field produces no per-test finding and no warning, only one info line per zone with the count of such tests, and both the false and the absent case are covered by tests"
  - "Real sleeps before an assertion and wall-clock values reaching an assertion each produce one info finding per zone with a count and a capped list of test:line sites, with the detection limits stated in the module's doc comment"
  - "Every finding this task adds has category tests, tier mismatches are capped with the total stated, and none of them changes self-heal's code-finding count, shown by a test"
priority: "high"
tags:
  - "sourcevision"
  - "testing"
  - "findings"
blockedBy:
  - "c3795b0a-7e1c-4692-8187-f213ea64e281"
  - "57def60c-3aee-4245-878c-e6e00668fdf7"
  - "950e86d2-38ac-4447-aee3-faf5231a68a0"
---
