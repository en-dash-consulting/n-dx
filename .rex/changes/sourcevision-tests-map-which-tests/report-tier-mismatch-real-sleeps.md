---
id: "59001070-8247-4544-b0af-8e7cdc80d231"
type: "task"
title: "Report tier mismatch, real sleeps before assertions and wall-clock assertions as zones.json findings"
slug: "report-tier-mismatch-real-sleeps"
shortTitle: "Tier-mismatch and timing findings"
summary: "Flags unit tests that secretly start processes, open ports or wait on real time, which make the suite slow and flaky."
description: "In the same findings module as the untested/redundancy kinds (whichever task lands second extends the first), from tests.json `behaviours`:\n- **Tier mismatch**: a test with tier `unit` and a `spawn`, `bind`, `network` or `sleep` behaviour: `Tier mismatch: <test> is a unit test but <behaviour> (<callee>, line <n>)`, one finding per test file listing every offending behaviour, category `code`, severity `warning`. Writing under a temp directory is allowed at the unit tier and is not a behaviour. A `sleep` under fake timers is not a sleep (honour lang-kit's table note).\n- **Real sleep before an assertion**: a `sleep` behaviour in any tier followed by an assertion within the same test body: severity `warning`.\n- **Wall-clock assertion**: a `wall-clock` read whose value reaches an assertion (e.g. elapsed-time `expect(...).toBeLessThan`): severity `warning`. Approximate detection is acceptable if stated in the doc comment; say what it misses.\nAssertion detection for JS/TS reads the engine's TS parse; for packs, use only what the fact carries (no Python logic in sourcevision); document the limit.\n\nUnit tests on in-memory inputs, including the temp-dir and fake-timer non-cases. Patch changeset for `@n-dx/sourcevision`."
acceptanceCriteria:
  - "A test under a unit directory that spawns a process, binds a port or awaits a real sleep produces a tier-mismatch finding naming the test and the behaviour"
  - "A temp-directory write and a fake-timer advance do not produce a tier-mismatch finding"
  - "A real sleep followed by an assertion and a wall-clock value reaching an assertion each produce a finding naming the test and line, with the detection limits stated in the module's doc comment"
priority: "high"
tags:
  - "sourcevision"
  - "testing"
  - "findings"
blockedBy:
  - "c3795b0a-7e1c-4692-8187-f213ea64e281"
  - "57def60c-3aee-4245-878c-e6e00668fdf7"
---
