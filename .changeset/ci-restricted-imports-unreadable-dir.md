---
"@n-dx/core": patch
---

`ndx ci`'s architecture-policy step now fails outside a git work tree when it cannot list a source directory, naming the directory and the read error, instead of passing over its files unread.

Action needed: if `ndx ci` runs outside git over a directory you cannot read (a database bind mount owned by another user, a `lost+found`), add it to a rule's new `excludeDirs` list in `ci.restrictedImports`, make it readable, or run `ndx ci` inside a git work tree. The failure message names these three ways out, and the step summary counts such directories apart from files ("1 directory could not be listed").

An unreadable `test/` or `tests/` directory is still skipped, since its files are exempt from restricted-import rules anyway. Inside git the scan already reported such files.
