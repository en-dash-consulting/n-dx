---
"@n-dx/hench": patch
---

`hench`'s dead-code analyzer no longer depends on another package having installed TypeScript: hench now declares the compiler it loads.

The analyzer imported `typescript` at run time while hench listed it only as a development dependency, so it worked only when a neighbouring package's copy happened to be resolvable. It now loads the TypeScript 6 compiler API from `@typescript/typescript6`, a runtime dependency of hench.
