---
"@n-dx/hench": patch
---

Internal: `compressRunFile` and `archiveOldRuns` give each `.json.gz` the source run file's mtime and atime, and write nothing else beside it.

This is library behaviour with no caller in n-dx yet: no command, scheduler or route runs archival, and retention deletes old run files without compressing them. A caller that does archive runs no longer makes an old run look like the newest file to a reader that keeps the newest run files by mtime. The archived bytes still decode to exactly the source's bytes.
