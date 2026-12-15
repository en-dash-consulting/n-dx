---
"@n-dx/sourcevision": patch
"@n-dx/web": patch
---

Internal: sourcevision defines the `tests.json` data file (the `TestsMap` type, versioned with sourcevision's shared `SCHEMA_VERSION` `1.0.0`, and its zod schema) ahead of the analyzer step that will write it.

`sv validate` checks `tests.json` when it exists, and the dashboard's data-file list includes it. hench will read `schemaVersion`, `sources[].path` and `sources[].testedBy[].{test, tier, depth}` as a contract.
