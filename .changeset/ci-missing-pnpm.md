---
"@n-dx/core": patch
---

`ndx ci` no longer crashes when `pnpm` is not on PATH; it records the docs build as failed and runs the rest of the pipeline.

The docs build is informational and never fails the pipeline, so a machine without pnpm now gets the same report as one where the docs build fails for any other reason.
