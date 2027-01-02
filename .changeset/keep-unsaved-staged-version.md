---
"@n-dx/hench": patch
---

A version of a file you stage while an `ndx work --keep-unsaved` build runs, and then edit further, stays staged when the build ends without its commit.

The build names the file, and a loop ends there. Until now that version was unstaged without a word, and only git's object store still held it. A file that only a commit hook changed, such as a version number, is not left staged and does not end a loop.
