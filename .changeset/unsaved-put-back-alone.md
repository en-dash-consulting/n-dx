---
"@n-dx/hench": patch
---

No build starts in a folder while `hench unsaved put-back`, `hench unsaved done` or `hench save-points` changes files there.

This covers every project in the same checkout, in both directions: while a build runs in one of them, these commands are refused. To make that possible, a build in a subfolder of the repository leaves a small file with that folder's path inside git's own folder. When that file can't be written, `ndx work --keep-unsaved` does not start; other builds go on.
