---
id: "59001070-8247-4544-b0af-8e7cdc80d231"
type: "task"
title: "Report tier mismatch, real sleeps before assertions and wall-clock assertions as zones.json findings"
slug: "report-tier-mismatch-real-sleeps"
shortTitle: "Tier-mismatch and timing findings"
summary: "Flags unit tests that secretly start processes, open ports or wait on real time, which make the suite slow and flaky."
description: "In the same findings module as the untested/redundancy kinds (the previous task created it; extend it), from tests.json `behaviors`:\n- **Tier mismatch**: a test with tier `unit` and a `spawn`, `bind`, `network` or `sleep` behavior that is not `mocked`: `Tier mismatch: <test> is a unit test but <behavior> (<callee>, <file>:<line>)`, one finding per test file listing every offending behavior (including those located in an imported helper, naming the helper file), category `code`, severity `warning`. Writing under a temp directory is allowed at the unit tier and is not a behavior. A spawn, bind or sleep whose module the test mocks is not a mismatch. A `sleep` under fake timers is not a sleep (honour lang-kit's table note).\n- **Real sleep before an assertion**: a non-mocked `sleep` behavior in any tier followed by an assertion within the same test body: severity `info`, aggregated per zone (one finding per zone with a count and a capped list of test:line sites). This repository has roughly 146 real sleeps; one finding per site would bury zones.json.\n- **Wall-clock assertion**: a `wall-clock` read whose value reaches an assertion (e.g. elapsed-time `expect(...).toBeLessThan`): severity `info`, aggregated per zone the same way (roughly 105 wall-clock reads here). Approximate detection is acceptable if stated in the doc comment; say what it misses.\nAssertion detection for JS/TS reads the engine's TS parse; for packs, use only what the fact carries (no Python logic in sourcevision); document the limit.\n\nUnit tests on in-memory inputs, including the temp-dir, fake-timer and mocked-module non-cases, and a helper-located spawn. Patch changeset for `@n-dx/sourcevision`.\n\nIf you run the analyzer on this repository, use the worktree build (`node packages/sourcevision/dist/cli/index.js analyze --fast .`), never `ndx` on PATH, `--fast` only, and never commit `.sourcevision/` output."
acceptanceCriteria:
  - "A test under a unit directory that spawns a process, binds a port or awaits a real sleep produces a tier-mismatch finding naming the test and the behavior, including a behavior located in an imported helper"
  - "A temp-directory write, a fake-timer advance and a spawn, bind or sleep whose module the test mocks do not produce a tier-mismatch finding"
  - "Real sleeps before an assertion and wall-clock values reaching an assertion each produce one info finding per zone with a count and a capped list of test:line sites, with the detection limits stated in the module's doc comment"
priority: "high"
tags:
  - "sourcevision"
  - "testing"
  - "findings"
blockedBy:
  - "c3795b0a-7e1c-4692-8187-f213ea64e281"
  - "57def60c-3aee-4245-878c-e6e00668fdf7"
---
