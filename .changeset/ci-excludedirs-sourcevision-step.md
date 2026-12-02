---
"@n-dx/core": patch
"@n-dx/sourcevision": patch
---

`ndx ci` now passes when a directory it cannot list is in a `ci.restrictedImports` rule's `excludeDirs`: the sourcevision step skips that directory too, instead of failing with `EACCES`.

The sourcevision step receives each such directory through the new, repeatable `ndx analyze --exclude-dir=<dir>` (also `sourcevision analyze --exclude-dir=<dir>`), which keeps every file walk in that analysis out of the directory. An excluded directory is passed on when it, or any directory under it, cannot be listed, so excluding a readable `data/` that holds an unreadable `data/db/` is enough. An excluded directory whose whole tree can be listed is still analysed, so analysis output does not change for projects that merely scope an import rule.

`--exclude-dir` takes a directory relative to the project root. An absolute path, a drive letter, a `..` segment or the root itself is rejected with an error before anything is written. With `--deep`, each sub-package analysis skips the excluded directories under it.
