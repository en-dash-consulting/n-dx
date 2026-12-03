---
"@n-dx/core": patch
---

`ndx ci`'s gateway-imports step now checks `.js` and `.mjs` sources as well as `.ts`, so a `.js` or `.mjs` file that imports a gated package outside its gateway fails the step.

This matches the file set `tests/e2e/domain-isolation.test.js` scans; declaration files (`.d.ts`) are still skipped.
