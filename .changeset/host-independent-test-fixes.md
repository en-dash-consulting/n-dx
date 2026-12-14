---
"@n-dx/web": patch
---

Test-only: the hub's admission gate takes an injectable `totalMemory` beside `freeMemory`, so its memory pressure no longer depends on the machine running the tests.

The test fixtures' git config also sets its own ignore and attributes files, so a developer's `~/.config/git/ignore` no longer hides fixture files. A test whose toolchain root (such as `GOPATH`) does not exist now passes, and a test pins that the sandbox keeps such a root without failing the spawn. sourcevision's PHP credential test now skips only when the PHP grammar is not built. TESTING.md lists the tests that skip without built grammars.
