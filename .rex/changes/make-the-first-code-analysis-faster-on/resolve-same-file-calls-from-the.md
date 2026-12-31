---
id: "10f38522-2b2c-4c62-81c5-1e875ee709ca"
type: "task"
title: "Resolve same-file calls from the current file's functions only"
slug: "resolve-same-file-calls-from-the"
summary: "When the analysis works out which function a call refers to, it searches every function in the project instead of just the ones in that file. Looking only where a match can be makes the first analysis more than twice as fast on large projects."
description: "In `analyzeCallGraph` (packages/sourcevision/src/analyzers/callgraph.ts) the same-file fallback runs `allFunctions.find((f) => f.file === file.path && (f.name === calleeName || f.qualifiedName === calleeName))` for every call left unresolved by the import map. `allFunctions` holds every function collected so far, so the cost grows with calls times functions (about 535,000 calls and 24,000 functions on this repository). Only functions of the current file can satisfy `f.file === file.path`, and those are exactly the `functions` array `extractFunctions` just returned: the incremental path keeps functions only from unchanged files, which are not in `parseable`.\n\nBuild a per-file set of `name` and `qualifiedName` from `functions` once before the call loop, and test membership in it. Keep the change to that lookup; do not restructure the loop, and do not touch the C# or language-pack resolution. The double parse of each file is a separate task.\n\nDo not run the full analysis of this repository to prove timing; that is measured outside the run. Do not add a wall-clock assertion to a test."
acceptanceCriteria:
  - "analyzeCallGraph decides whether a callee is a same-file function from the current file's functions only, without searching the accumulated function list per call"
  - "A unit test shows a call to a name defined only in another, earlier-analysed file is not resolved to the calling file"
  - "A unit test shows same-file calls still resolve by plain name and by qualified name, on a full run and on an incremental run"
  - "The existing call graph tests pass unchanged"
  - "A patch changeset for @n-dx/sourcevision describes the faster analysis for users"
priority: "high"
tags:
  - "sourcevision"
  - "performance"
source: "ndx-capture"
---
