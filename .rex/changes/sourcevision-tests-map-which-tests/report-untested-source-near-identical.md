---
id: "57def60c-3aee-4245-878c-e6e00668fdf7"
type: "task"
title: "Report untested source, near-identical test files and subjects tested at every tier as zones.json findings"
slug: "report-untested-source-near-identical"
shortTitle: "Untested and redundant-test findings"
summary: "Turns the tests map into findings that name code no test reaches and tests that cover the same thing twice, so they show up in recommendations."
description: "A deterministic (pass 0) findings module, e.g. `src/analyzers/tests-findings.ts`, called by the tests step, merging into zones.json `findings` the way `enrichZonesWithCallGraph` does: filter out this module's previous findings by a stable text prefix, then `deduplicateFindings` + `enforceSeverityRules`. Every finding carries `anchors` (file, and symbol where there is one) and `related` file paths, and `scope` is the zone of the named file, so rex recommend groups it by zone.\n\nKinds (text prefixes stable, so rex can recognise them):\n- **Untested**: `Untested: <file> exports <n> function(s) no test reaches (<names…>)`, category `code`, severity `warning`. Skip files with no exported functions, type-only files, generated and third-party files, and files whose archetype is entrypoint/config if classifications say so. Cap per run (like typed-findings' `MAX_PER_KIND`), choosing by call-graph fan-in, and state the uncapped count in a global `info` finding.\n- **Redundant tests**: two test files whose `reaches.files` sets have Jaccard similarity ≥ 0.9 and at least 3 files each: one finding per pair naming both, severity `info`.\n- **Same subject at every tier**: a source file reached directly by unit, integration and e2e tests: one `info` finding naming the file and one test per tier.\nThresholds are exported constants with a doc comment on why.\n\nUnit tests on in-memory TestsMap inputs for each kind, including the cap and the no-exports skip. Patch changeset for `@n-dx/sourcevision`."
acceptanceCriteria:
  - "A source file with exported functions that no test reaches produces an untested finding in zones.json naming the file"
  - "Two test files whose reached source sets are near-identical produce one redundancy finding naming both"
  - "A source file reached by unit, integration and e2e tests produces one finding naming it"
  - "Findings are deterministic, anchored, capped with the uncapped count stated, and a re-run replaces rather than duplicates them"
priority: "high"
tags:
  - "sourcevision"
  - "testing"
  - "findings"
blockedBy:
  - "c3795b0a-7e1c-4692-8187-f213ea64e281"
---
