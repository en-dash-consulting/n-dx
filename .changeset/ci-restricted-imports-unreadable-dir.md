---
"@n-dx/core": patch
---

`ndx ci`'s architecture-policy step now fails outside a git work tree when it cannot list a source directory, naming the directory and the read error, instead of passing over its files unread.

An unreadable `test/` or `tests/` directory is still skipped, since its files are exempt from restricted-import rules anyway. Inside git the scan already reported such files.
