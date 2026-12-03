---
id: "1caf551e-7acc-4b90-9f72-57deba10eba1"
type: "change"
title: "Move C# imports and call graph into a lang pack producing CallFacts"
slug: "move-c-imports-and-call-graph-into-a"
summary: "sourcevision reads C# with two built-in lexers instead of a language pack, so C# is the one language whose call graph and imports bypass the pack contract every other language follows. Moving it into a pack keeps one way to add a language."
intent: "C# imports (packages/sourcevision/src/analyzers/csharp-imports.ts) and the C# call graph (csharp-callgraph.ts, added in #1132) are built-in lexers in sourcevision. Every other language's call edges come from its pack's CallFacts through @n-dx/lang-runtime. packages/sourcevision/AGENTS.md now records the C# lexers as a documented exception, and tests/e2e/architecture-policy.test.js fails on an undocumented *-callgraph.ts. Raised in the review of #1132. Move both into a @n-dx/lang-csharp pack (or the closest existing pack shape): the pack emits CallFacts and import facts, sourcevision consumes them like the other packs, and the built-in lexers and their AGENTS.md exception are removed. The CSharpRawCall shape (ownerType, call type) should map onto CallFact without losing partial-class and generic-interface resolution."
acceptanceCriteria:
  - "C# call edges and imports come from a language pack's facts, not built-in lexers in sourcevision"
  - "The C# call-graph and import tests (generic explicit interface implementations, nullable properties, partial classes, chained calls) pass unchanged against the pack"
  - "packages/sourcevision/AGENTS.md no longer lists a C# exception, and architecture-policy finds no built-in *-callgraph.ts"
touches:
  - "2bc7ded9-e12e-4297-bdca-42355e4c7645"
source: "ndx-capture"
---
