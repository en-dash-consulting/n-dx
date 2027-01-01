---
"@n-dx/hench": patch
---

`ndx work --keep-unsaved` gives an unsaved file its old permissions back when the build or a commit hook changed only those, says so, and stays completed.

The run record holds each file's permissions as `mode` in `unsavedBefore`.
