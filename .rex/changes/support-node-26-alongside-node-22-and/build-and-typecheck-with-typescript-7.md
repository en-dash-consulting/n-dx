---
id: "f847cbba-d88f-42f0-9f2a-1c547bfac219"
type: "task"
title: "Build and typecheck with TypeScript 7, keeping TypeScript 6 for the runtime compiler API"
slug: "build-and-typecheck-with-typescript-7"
summary: "Moves n-dx's own build to the new TypeScript 7 compiler, about three times faster, while the parts that analyze users' code keep the TypeScript 6 library they need."
description: "A trial with typescript 7.0.2 built all 16 packages in 4.5 s instead of 12.9 s, and typecheck in 5.3 s instead of 15.3 s, with byte-identical .js output. TypeScript 7 has no compiler API, and the replacement planned for 7.1 is different. sourcevision (8 files in src/analyzers) and hench (src/tools/dead-code-analyzer.ts) import 'typescript' at runtime, so they must keep a TypeScript 6 compiler, e.g. the @typescript/typescript6 package, while building with 7. One new error: web's tsconfig.test.json typecheck reports TS2339 at packages/web/src/server/routes-hench.ts:3671, because listWorktrees(self).catch(() => []) infers never[]; type the fallback, e.g. .catch((): Worktree[] => [])."
acceptanceCriteria:
  - "Every package that compiles with tsc builds and typechecks with TypeScript 7, including web's test typecheck"
  - "The emitted .js files are unchanged from the TypeScript 6 build"
  - "sourcevision and hench load a TypeScript 6 compiler at runtime, declared as a runtime dependency where the published package needs it, and their analyzer tests pass"
  - "pnpm-lock.yaml is updated and pnpm install --frozen-lockfile passes"
  - "Patch changesets cover the published packages whose dependencies change"
priority: "high"
source: "ndx-capture"
blockedBy:
  - "da21c645-9f65-4347-8c00-408d9979d99c"
---
