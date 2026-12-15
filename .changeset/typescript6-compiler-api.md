---
"@n-dx/sourcevision": patch
---

Internal: sourcevision's TypeScript analyzers load the TypeScript 6 compiler API from `@typescript/typescript6` instead of `typescript`.

The n-dx packages now build with TypeScript 7, whose `typescript` package ships only the `tsc` binary and no compiler API. Analysis output is unchanged.
