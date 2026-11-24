---
"@n-dx/hench": patch
---

Internal: `archiveOldRuns` and `compressRunFile` give each `.json.gz` the source run file's mtime and atime, so archiving no longer makes an old run look newest.

Readers that keep the newest run files by mtime, such as the Sidecar's Describe and Diagnose, used to rank a freshly archived old run ahead of recent ones and could push those out of their window.

The archived bytes still decode to exactly the source's bytes. When each file was compressed is recorded apart from the run, in `.archive-index.json` in the runs directory, and is read back with the new `readArchivedRun` (its `archivedAt`) or `loadArchiveIndex`. Archives written before this change have no entry and read as `archivedAt: null`; they keep the compression time as their mtime.
