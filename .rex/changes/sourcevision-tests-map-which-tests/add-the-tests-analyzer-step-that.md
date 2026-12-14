---
id: "c3795b0a-7e1c-4692-8187-f213ea64e281"
type: "task"
title: "Add the tests analyzer step that writes .sourcevision/tests.json after the call graph"
slug: "add-the-tests-analyzer-step-that"
shortTitle: "Tests analyzer step writes tests.json"
summary: "On every analysis, sourcevision works out which tests reach which source files and what each test does, and writes it to one file, without running tests or calling an AI model."
description: "A new analyzer (`packages/sourcevision/src/analyzers/tests-map.ts`) and a step in `analyze-phases.ts` / `analyze.ts` that runs after the call graph (phase 6), non-critical like it, and writes `DATA_FILES.tests` canonically (`toCanonicalJSON`, deterministic, no timestamps) in the schema the first task defined. It must run under `--fast` and make no LLM call (no judgment route; assert it in a test).\n\n- **Test files**: inventory entries with role `test` (reuse `isTestPath` from `zone-symbols.ts` where it applies).\n- **Tier from path**, language-neutral: a path segment `unit` → unit, `integration` → integration, `e2e` → e2e, else `unknown`. One small exported function with a table test.\n- **Reach**: `direct` = non-test files the test imports (imports.json edges); `files` = transitive closure through imports.json from the test, walking through test helpers and fixtures but recording only non-test source files; `functions` = exported functions reached from the test file's calls through callgraph.json (transitive over call edges).\n- **sources**: every non-test source file, with `testedBy` (tier, `direct`), exported function count and `untestedExports`.\n- **Behaviours**: JS/TS files are matched against lang-kit's TypeScript test-behaviour table using the engine's existing TS parse (same built-in exception as the call graph); a pack-produced `testBehaviors` fact is taken from `ctx.packFacts` (request the kind in the imports phase's single `analyzeProject` call, the way `dynamicCode` is requested; `readImportsPackFrameworkFacts` covers `--phase` runs). `source` records which. No language-specific pattern may be written in sourcevision.\n- Third-party and minified files are excluded as the call graph excludes them. Incremental runs may recompute in full; correctness first.\n- Manifest module `tests` updated like the call graph's.\n\nTests: unit tests on in-memory inventory/imports/callgraph inputs (no spawn, no network, no real sleep; a temp dir is fine). One integration test running `sourcevision analyze --fast` on a small fixture project with unit, integration and e2e tests that asserts tests.json content. Extend existing analyze/phase tests before adding files. Patch changeset for `@n-dx/sourcevision`."
acceptanceCriteria:
  - "`sourcevision analyze --fast` on a project with tests writes `.sourcevision/tests.json` listing, for each test file, its tier and the source files it reaches, and for each source file the tests that reach it"
  - "tests.json is produced without any LLM call, shown by a test, and validates against its schema"
  - "Behaviours for JS/TS test files come from lang-kit's pattern table and pack facts are read from ctx.packFacts; sourcevision contains no per-language pattern list"
  - "A failure in the tests step does not fail the analyze run, like the call-graph phase"
priority: "high"
tags:
  - "sourcevision"
  - "testing"
  - "analyzer"
blockedBy:
  - "ebb78250-00a4-48e6-a4cb-0a0792af8c1c"
  - "fa36d94b-b2aa-40f3-b7c6-448fe01e507b"
---
