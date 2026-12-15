---
id: "4c628660-1d28-4b47-ae79-f2806399055b"
type: "task"
title: "Scan .tsx and other JS/TS variants in the TypeScript compiler API policy"
slug: "scan-tsx-and-other-js-ts-variants-in"
summary: "Makes the compiler API policy also check .tsx files, which it currently skips."
description: "Review finding on tests/e2e/architecture-policy.test.js, describe 'architecture policy: TypeScript compiler API'. Both checks use walk(), which only collects .ts, .js and .mjs, so the 18 .tsx sources under packages/graview-face/src (including main.tsx) are never scanned: an import ts from \"typescript\" there, or loading @typescript/typescript6 without declaring it, would pass. Fix locally to these two checks (do not change walk() itself; other policies rely on its current reach): collect files with an extension filter covering .ts, .tsx, .mts, .cts, .js, .jsx, .mjs and .cjs, skipping the directories walk() skips (node_modules, dist and so on). Add a .tsx fixture (for example written to a temp dir in the test) proving each check detects an offending .tsx file. Both policy checks must still pass on the real tree."
acceptanceCriteria:
  - "Both compiler API checks scan .ts, .tsx, .mts, .cts, .js, .jsx, .mjs and .cjs files"
  - "A .tsx fixture importing typescript is detected by the import check, and one loading @typescript/typescript6 is detected by the declaration check"
  - "walk() and the other policies are unchanged"
  - "architecture-policy.test.js passes"
priority: "high"
source: "ndx-capture"
---
