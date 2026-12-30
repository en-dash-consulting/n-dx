---
id: "7c21c31e-a798-4cc5-9d8e-86c4161f3bc0"
type: "change"
title: "Hench testing stage: show existing tests before the work, record a test plan, and audit the tests a run wrote"
slug: "hench-testing-stage-show-existing"
shortTitle: "Hench testing stage: context, plan and audit"
summary: "Before an agent writes code, it is shown the tests that already cover that code and told to extend them instead of adding new ones. After the run, n-dx reports which tests were added or extended and whether any duplicate existing tests, as a warning."
intent: "Adds a testing stage to every hench task run, in every project n-dx is used on.\n\nWhat exists today: the only standing \"write tests\" instruction is the workflow line \"Implement using TDD where possible\". The brief carries no list of existing or related tests. `findRelevantTests` runs only after the agent finishes, to scope the gate. `buildChangeBrief` accepts `realizedBy` and `commands` but hench passes neither. The sourcevision MCP server is attached to agent sessions but none of its tools are on the allow list. Gates check only that tests pass. Hench has no stage abstraction; stages are call sites in `cliLoop` and `finalizeRun`.\n\nDesign (four steps, added as call sites, not a framework):\n1. Test context, before the work: a brief section \"Tests that already cover this\" built from `.sourcevision/tests.json` when present (read as a plain file), the PRD's linked tests and `realizedBy`, falling back to `findRelevantTests`. It also states the tier rules: a unit test may use a temp directory but may not spawn, bind a port, call the network or sleep.\n2. Test plan, same session: for each acceptance criterion the agent records one of: extend this existing test; add a new test at this tier; not testable, with the reason. Written to a report file and stored on the run record.\n3. Test audit, after the work, deterministic, in `finalizeRun` so the API loop gets it too: tests added versus extended, each new test file's overlap with existing tests, criteria with no test, tier-rule violations in new tests. Stored as a new optional run-record field and shown in the dashboard run view.\n4. Test review: the adversarial review receives the audit facts and may ask for consolidation as a should-fix finding.\n\nDecisions already taken with the user: the audit warns and never fails a run. Config is `hench.testing.audit` with values off, warn and gate, default warn; `gate` is accepted by the schema but only becomes effective in the measured-evidence change. The workflow text changes from the TDD line to: find the tests that already cover this, extend them, add a new file only when none fits, and test a behaviour at one tier.\n\nArchitecture rules that apply: hench must not import sourcevision; new MCP tool grants are added deliberately with a test; rex exports reach hench only through `src/prd/rex-gateway.ts`."
acceptanceCriteria:
  - "A task brief for a task whose files have existing tests contains a section listing those test files, on both the v1 and v2 brief paths"
  - "With no `.sourcevision/tests.json` present the section is built from co-located and linked tests instead, and the run proceeds"
  - "The default workflow text tells the agent to find and extend existing tests before adding a new test file and to test a behaviour at one tier, and `rex init` writes that text"
  - "The brief states the unit-tier rules including the temp-directory allowance"
  - "Read-only sourcevision MCP tools needed to look up tests are on the agent allow list, with a test that fails if the grant is removed"
  - "After a run that changes code, the run record holds the test plan: one entry per acceptance criterion with its disposition"
  - "After a run, the run record holds a test audit with tests added, tests extended, overlap of each new test file with existing tests, and criteria with no test, for both the CLI and API loops"
  - "The audit is saved and loaded back intact by the run-record schema"
  - "With `hench.testing.audit` at its default, a run whose audit finds a duplicate test prints a warning and still completes; with `off` no audit runs"
  - "Until the measured-evidence change ships, a run with `hench.testing.audit` set to `gate` prints that gate is not enforced yet and behaves as `warn`"
  - "The adversarial review prompt includes the audit facts when the review runs"
  - "The dashboard run view shows tests added versus extended and audit warnings"
touches:
  - "dde6d1c4-a1bd-4dfe-9af8-0ec057addf16"
priority: "high"
tags:
  - "testing"
  - "hench"
  - "testing-stage"
source: "ndx-capture"
blockedBy:
  - "ecc868bc-3613-4769-ab19-d5cc360260ec"
---
