---
"@n-dx/core": patch
---

`ndx ci` now says the docs build failed because pnpm is not on PATH, instead of printing only "docs build failed".

The check asks PATH after the build fails, so it gives the same answer on Windows, where cmd.exe reports a missing command in the system's language. The step is still informational and does not fail `ndx ci`.
