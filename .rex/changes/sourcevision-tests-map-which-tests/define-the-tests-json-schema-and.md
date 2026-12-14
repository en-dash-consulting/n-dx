---
id: "ebb78250-00a4-48e6-a4cb-0a0792af8c1c"
type: "task"
title: "Define the tests.json schema and register it as a sourcevision data file"
slug: "define-the-tests-json-schema-and"
shortTitle: "tests.json schema and registration"
summary: "Fixes the shape of the new tests map file before anything writes it, because the hench testing work reads it as a contract."
description: "Schema only; no analyzer writes the file yet (a later task does). hench (PR 4 of the stack) reads this file as plain JSON with no sourcevision import, so the shape is a cross-package contract: once committed, any change needs the delivery hub's OK.\n\nShape (in `packages/sourcevision/src/schema/`, beside the other data-file types; export from the schema index):\n\n```\nTestsMap {\n  schemaVersion: 1                      // bump on any breaking change\n  summary: { testFiles, sourceFiles, sourceFilesReached, byTier: Record<TestTier, number> }\n  tests: TestEntry[]                    // sorted by path\n  sources: SourceTestEntry[]            // sorted by path; every non-test source file, reached or not\n}\nTestTier = \"unit\" | \"integration\" | \"e2e\" | \"unknown\"\nTestEntry {\n  path\n  tier: TestTier\n  tierSource: \"path\"                    // tier is declared by the file's path; room for later sources\n  reaches: {\n    direct: string[]                    // source files the test imports\n    files: string[]                     // source files reached through the import graph past test helpers (transitive, non-test files)\n    functions: { file: string; name: string }[]   // exported functions reached through the call graph\n  }\n  behaviours: TestBehaviour[]           // what the test file does, in line order\n}\nTestBehaviour { kind: \"spawn\" | \"bind\" | \"network\" | \"sleep\" | \"wall-clock\"; line: number; callee: string /* as written */; source: \"pack\" | \"builtin\" }\nSourceTestEntry {\n  path\n  testedBy: { test: string; tier: TestTier; direct: boolean }[]\n  exportedFunctions: number\n  untestedExports: string[]             // exported function names no test reaches\n}\n```\n\n- Register `tests: \"tests.json\"` in `DATA_FILES` (`src/schema/data-files.ts`), so `ALL_DATA_FILES` lists it.\n- Add a zod schema in `src/schema/validate.ts` and its `case` beside `outbound`/`legacy`, so `sourcevision validate` checks the file when it exists.\n- Document the file in `docs/packages/sourcevision.md`'s data-file table (what it holds, that it is written without any LLM call, that hench reads it as a contract with `schemaVersion`), and in `docs/architecture/generated-files.md` if that page lists sourcevision outputs.\n- Extend the existing schema and validate tests rather than adding new files where they exist.\n- Patch changeset for `@n-dx/sourcevision` (read `.claude/skills/ndx-release-notes/SKILL.md` first).\n\nOut of scope: writing the file, findings, MCP."
acceptanceCriteria:
  - "The TestsMap type with `schemaVersion: 1`, the tier, reach, behaviour and testedBy fields above is exported from sourcevision's schema index"
  - "tests.json is registered in DATA_FILES / ALL_DATA_FILES and has a zod schema that sourcevision validate applies: a valid file passes and a file with a wrong schemaVersion or a missing field fails, each shown by a test"
  - "The data-file docs describe tests.json, its schemaVersion, and that it is produced without any LLM call"
  - "A patch changeset for @n-dx/sourcevision is added"
priority: "high"
tags:
  - "sourcevision"
  - "testing"
  - "schema"
  - "contract"
---
