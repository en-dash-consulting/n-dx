---
id: "feb66fda-dfa4-4b0d-b04f-f372c97bbf66"
type: "change"
title: "Make the first code analysis faster on large repositories"
slug: "make-the-first-code-analysis-faster-on"
summary: "The first analysis of a large codebase spends most of its time on one inefficient lookup and on reading each file's structure twice. Removing both cuts the wait during setup without changing any result."
intent: "A cold `sourcevision analyze --fast` on the n-dx repository (about 4,300 JS/TS files) takes about 37s. A CPU profile puts 63% of self time in one line of `analyzeCallGraph` (packages/sourcevision/src/analyzers/callgraph.ts): for every call it cannot resolve through imports it searches every function collected so far, although only the current file's functions can match. The same loop also parses each JS/TS file twice in a row, once in `extractFunctions` and once in `extractCalls`. `ndx init` runs this analysis, so new users meet the cost during setup. Scratch prototypes measured 37.3s down to 14.6s for the lookup and about 2s more for the second parse. Analysis output must not change."
acceptanceCriteria:
  - "A cold sourcevision analyze --fast on the n-dx repository takes less than half the time it took before this change on the same machine"
  - "callgraph.json is byte-identical before and after on the same source tree"
touches:
  - "3bf3754c-c0d0-4fb7-9cbd-5ebbddb85d51"
priority: "high"
tags:
  - "sourcevision"
  - "performance"
source: "ndx-capture"
---
