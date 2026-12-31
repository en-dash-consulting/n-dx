---
"@n-dx/desktop": patch
---

Test-only: the n-dx Desktop smoke test retries removing its temp directories, so a Windows `EBUSY` no longer fails a passing run.

Both removals take `RM_RETRY` from the shared `tests/temp-dir.mjs`: 10 retries, 100 ms apart.
