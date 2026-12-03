---
"@n-dx/sourcevision": patch
---

`sv analyze` re-runs a full import analysis when the previous `imports.json` is malformed, instead of failing with "prev.external is not iterable".

A legacy or partial `imports.json` whose `edges` or `external` is not an array used to crash the incremental path unless `NDX_SV_SAFE_INCREMENTAL=1` was set. The fallback is now always on, and the variable is no longer read.
