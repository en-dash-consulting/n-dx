---
id: "6ff9ae43-e247-4351-8ba9-2567330c3e9a"
type: "change"
title: "Measured test evidence: coverage ingest, per-test overlap, red-green proof, stability checks and flake classification"
slug: "measured-test-evidence-coverage-ingest"
shortTitle: "Measured test evidence and flake guards"
summary: "Upgrades the testing checks from \"this test imports that file\" to what actually ran: real coverage numbers, proof that a new test fails without the change it tests, and repeated runs that catch flaky tests before they land. It also tells a slow or starved machine apart from a genuinely unreliable test."
intent: "Adds measured evidence on top of the static tests map and the hench testing stage.\n\nWhat exists today: sourcevision reads no coverage report (sdlc-profile infers coverage only from command text, and the `coverage/` directory is excluded from the walk). Hench's gate reruns a failure once and records `flakyRerun`, but nothing classifies why a test failed, records durations over time, or checks a new test for stability. TESTING.md has five flake families and a soak-under-load script, all reactive.\n\nDesign:\n- Coverage ingest: sourcevision reads lcov and istanbul JSON reports when the project has them, and a per-test-file coverage recorder for vitest projects (a coverage-provider wrapper that converts each test file's raw V8 coverage on its own). Measured reach replaces static reach in tests.json where available, with the evidence grade recorded.\n- Red-green proof in the hench audit: new test files are run against the run's starting commit in a scratch worktree and must fail there, then pass on the final tree. New test files only, to bound cost.\n- Changed-line coverage in the audit: the share of lines the run changed that its tests execute.\n- Stability check in the audit: every test file the run added or changed runs five times in shuffled order, once alone and once under load, and must pass every time; duration spread is recorded. Touched files only.\n- Calibrated time: a baseline probe (a trivial spawn at suite start) so e2e timeouts and recorded durations are multiples of it rather than fixed milliseconds; a duration ledger warns when a test drifts past three times its own history.\n- Starved versus flaky: on a test failure the gate records memory pressure and CPU load. A failure under pressure is classified starved and rerun when the machine is quiet; a failure on a quiet machine that passes on rerun is classified non-deterministic and counted against that test.\n- `hench.testing.audit: gate` becomes effective here: a run can fail on a missing red-green proof or an unstable new test. Default stays warn.\n\nDecisions already taken with the user: warn first, gate opt-in; five repeats on touched files only; unit tests may use temp directories."
acceptanceCriteria:
  - "With an lcov or istanbul JSON report present, `sourcevision analyze` records measured line reach per source file in tests.json and marks the evidence grade as measured"
  - "For a vitest project, a documented command produces per-test-file coverage and sourcevision reports covered lines by number of covering test files and test files with no unique line"
  - "The hench audit runs each new test file against the run's starting commit and records whether it failed there and passed on the final tree; modified existing tests are not rerun this way"
  - "The hench audit records the share of changed lines executed by the run's tests when coverage is available, and says so when it is not"
  - "The hench audit runs each added or changed test file five times in shuffled order, alone and under load, and records pass count and duration spread"
  - "With `hench.testing.audit` set to `gate`, a new test that passes on the starting commit or fails any stability repeat fails the run; with `warn` the same result is a warning"
  - "E2E timeouts and recorded test durations are expressed as multiples of a baseline probe measured at suite start, and a test that drifts past three times its own recorded history produces a warning"
  - "A gate failure records memory pressure and load at the time, and the run record classifies each failed test as starved or non-deterministic with that evidence"
  - "A failure classified starved is rerun once the machine is quiet and does not count against the test's flake history"
  - "The repeat count, load profile and drift threshold are configurable, with the defaults stated above"
amends: [{"target":"9c9d1f43-de20-4090-9296-c4ceeb4ce449","delta":"added","summary":"Measured test evidence: coverage ingest, per-test overlap, red-green proof, stability checks and flake classification","criteria":{"add":[{"id":"c1","text":"Measured line reach from lcov or istanbul reports replaces static reach in the tests map, with the evidence grade recorded."},{"id":"c2","text":"A run's audit records, for each new test file, that it failed on the starting commit and passed on the final tree."},{"id":"c3","text":"A run's audit records repeated shuffled runs of each added or changed test file, alone and under load, with duration spread."},{"id":"c4","text":"A failed test is classified starved or non-deterministic using memory pressure and load recorded at the time of failure."},{"id":"c5","text":"These checks warn by default and fail a run only when the project opts into gating."}]},"proposed":"Where a project has coverage reports, sourcevision records measured coverage and per-test overlap in the tests map, and a hench run proves each new test fails without its change, checks it for stability under repetition and load, and classifies a failed test as starved or non-deterministic.","under":"ebe4c082-7e93-44ee-a286-cf01c05dd907","title":"Measured test evidence and flake classification","type":"capability"}]
priority: "medium"
tags:
  - "testing"
  - "sourcevision"
  - "hench"
  - "flake-resistance"
  - "test-evidence"
source: "ndx-capture"
blockedBy:
  - "ecc868bc-3613-4769-ab19-d5cc360260ec"
  - "7c21c31e-a798-4cc5-9d8e-86c4161f3bc0"
---
