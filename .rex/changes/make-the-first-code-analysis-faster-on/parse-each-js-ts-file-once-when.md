---
id: "dbb540dc-6d9c-489d-81ce-e387291d2e60"
type: "task"
title: "Parse each JS/TS file once when building the call graph"
slug: "parse-each-js-ts-file-once-when"
summary: "The analysis currently reads the structure of every file twice in a row to build the call graph. Doing it once saves a further couple of seconds on a large project."
description: "In packages/sourcevision/src/analyzers/callgraph.ts, `analyzeCallGraph` calls `extractFunctions(sourceText, file.path)` and then `extractCalls(sourceText, file.path, functions)`. Each calls `parseJsTsSource` with the same path, text and default `setParentNodes`, so every JS/TS file is parsed twice in a row (about 2.2s of repeat parsing over 4,310 files on this repository).\n\nParse once in `analyzeCallGraph` and give both extractors the same `ts.SourceFile`. Both are exported and tested with plain text, so keep them callable with text alone, for example through an optional parsed-source parameter that defaults to parsing. Do not add a module-level or shared AST cache in ts-source.ts: it would keep the last tree alive and hide state between analyzers. Leave the parse sites in components.ts, server-route-detection.ts, imports.ts and zone-symbols.ts alone; their repeat parsing is negligible here.\n\nNeither extractor may modify the tree it is given. Do not run the full analysis of this repository to prove timing; that is measured outside the run. Do not add a wall-clock assertion to a test."
acceptanceCriteria:
  - "analyzeCallGraph parses each JS/TS file once and passes the same parsed source to extractFunctions and extractCalls"
  - "extractFunctions and extractCalls still work when called with text and a path alone"
  - "A unit test shows extracting with a shared parsed source gives the same functions and calls as extracting from text"
  - "No AST is cached at module level"
  - "The existing call graph tests pass unchanged"
  - "The change's changeset for @n-dx/sourcevision covers this work too"
priority: "medium"
tags:
  - "sourcevision"
  - "performance"
source: "ndx-capture"
blockedBy:
  - "10f38522-2b2c-4c62-81c5-1e875ee709ca"
---
