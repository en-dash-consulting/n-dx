---
id: "e56a43b5-2ebd-4d58-86f8-7d089082cd97"
type: "change"
title: "Support Node 26 alongside Node 22 and build with TypeScript 7"
slug: "support-node-26-alongside-node-22-and"
shortTitle: "Node 26 and TypeScript 7 build"
summary: "Lets n-dx run on the current Node release (26) as well as Node 22, and switches its own build to the much faster TypeScript 7 compiler. Users see no change in behavior; builds and checks get about three times faster."
intent: "A test run on Node 26.14 found n-dx compatible: every failure was environmental and reproduced the same way on Node 22. Node 25 and later no longer bundle Corepack, so contributor setup that relies on 'corepack enable' breaks there. A trial with TypeScript 7.0.2 built all packages about 2.9x faster (12.9 s to 4.5 s) with byte-identical JavaScript output and one new type error in web's test typecheck. TypeScript 7 ships no compiler API, so the code that loads the compiler at runtime (sourcevision's analyzers and hench's dead-code analyzer) must stay on TypeScript 6. Routine minor and patch dependency bumps ride along. The Claude SDK 1.0 move is out of scope: it is its own change."
acceptanceCriteria:
  - "CI builds and tests n-dx on Node 22 and on Node 26"
  - "engines still allows Node 22, and contributor docs give a pnpm setup that works on Node 22 and on Node 26 (no bundled Corepack)"
  - "Every package compiles and typechecks with TypeScript 7; the emitted JavaScript is unchanged"
  - "sourcevision and hench keep loading a TypeScript 6 compiler at runtime, and their analyzer tests pass"
  - "Routine minor and patch dependency bumps are applied with the lockfile updated"
  - "pnpm audit reports no known vulnerabilities, or each remaining advisory is named with the reason it stays"
touches:
  - "84562611-0193-412e-8642-7f5b0fab1d85"
priority: "high"
source: "ndx-capture"
---
