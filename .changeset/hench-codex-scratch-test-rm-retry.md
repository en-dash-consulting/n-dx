---
"@n-dx/hench": patch
---

Test-only: the Codex scratch integration test retries its temp-dir removal, so a Windows `EBUSY` no longer fails it.
