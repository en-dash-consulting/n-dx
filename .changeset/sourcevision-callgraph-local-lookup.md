---
"@n-dx/sourcevision": patch
---

`sourcevision analyze` and `ndx init` build the call graph much faster on large repositories; the analysis output is unchanged.

A call not resolved through imports is now checked against the calling file's own functions only, instead of searching every function analysed so far, and each JavaScript or TypeScript file is parsed once for the call graph instead of twice.
