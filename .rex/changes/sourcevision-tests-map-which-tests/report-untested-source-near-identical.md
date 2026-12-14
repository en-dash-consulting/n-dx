---
id: "57def60c-3aee-4245-878c-e6e00668fdf7"
type: "task"
title: "Report untested source and candidate redundant test clusters as zones.json findings, with a per-zone tier summary"
slug: "report-untested-source-near-identical"
shortTitle: "Untested and redundant-test findings"
summary: "Turns the tests map into findings that name code no test reaches and tests that cover the same thing twice, so they show up in recommendations."
description: "A deterministic (pass 0) findings module, e.g. `src/analyzers/tests-findings.ts`, called by the tests step, merging into zones.json `findings` the way `enrichZonesWithCallGraph` does: filter out this module's previous findings by a stable text prefix, then `deduplicateFindings` + `enforceSeverityRules`. Every finding carries `anchors` (file, and symbol where there is one) and `related` file paths, and `scope` is the zone of the named file (or the zone being summarised), so rex recommend groups it by zone. Text prefixes are stable so rex can recognise them.\n\n- **Untested, two grades** (from tests.json depth):\n  (i) `Untested: <file> exports <n> function(s) no test reaches (<names…>)`: no test reaches the file at any depth. Category `code`, severity `warning`. This is the only \"untested\" finding (it is what rex recommend turns into tasks). Skip files with no exported functions, type-only files, generated and third-party files, and entrypoint/config archetypes if classifications say so. Cap per run (like typed-findings' `MAX_PER_KIND`), choosing by call-graph fan-in, and state the uncapped count in an info summary.\n  (ii) Reached only at depth above 1 (no test imports it directly): severity `info`, aggregated per zone: one finding per zone with the count and a capped list of files.\n- **Candidate redundant tests**: identical static reach is not redundancy, because several test files for one module is a normal split. Compute similarity on each test's depth-1 files plus reached functions (not the full transitive set); cluster tests whose similarity is at or above an exported threshold (doc comment says why). One finding per cluster naming every test in it, severity `info`, worded as candidates (\"Candidate redundant tests: … reach near-identical code; check whether they assert different things\"). Measured redundancy is a later change's job. Aggregate per zone if clusters exceed a cap.\n- **Tier summary**: \"same subject at every tier\" is not a per-file finding (unit plus e2e on one subject is normal). At most one `info` finding per zone with the count of source files reached directly by unit, integration and e2e tests, or only a count in tests.json's summary if the schema allows it without a contract change (ask the hub before changing the schema).\n\nEvery `info` kind is aggregated per zone, with a count and a capped list; never one finding per site.\n\nUnit tests on in-memory TestsMap inputs for each kind, including the cap, the no-exports skip, a depth-2-only file (grade ii, not untested) and a normal split of several test files for one module (no redundancy finding). Patch changeset for `@n-dx/sourcevision`."
acceptanceCriteria:
  - "A source file with exported functions that no test reaches at any depth produces an untested finding in zones.json naming the file; a file reached only at depth above 1 does not, and is counted in a per-zone info finding instead"
  - "Two test files whose depth-1 files and reached functions are near-identical produce one candidate-redundancy finding for their cluster naming both, at info level; several test files for one module with different functions produce none"
  - "Every info finding is aggregated per zone with a count and a capped list; there is no per-file 'tested at every tier' finding"
  - "Findings are deterministic, anchored, capped with the uncapped count stated, and a re-run replaces rather than duplicates them"
priority: "high"
tags:
  - "sourcevision"
  - "testing"
  - "findings"
blockedBy:
  - "c3795b0a-7e1c-4692-8187-f213ea64e281"
---
