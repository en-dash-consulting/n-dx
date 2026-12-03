---
"@n-dx/hench": patch
---

On Windows, `ndx work` now gives the host validation slot back even when a scanner or indexer briefly holds its record file open, so other worktrees stop waiting for a live process.

Releasing the slot retries the removal of `holder.json` on `EPERM`, `EBUSY` or `EACCES` up to five times with a short backoff (about 0.2 s in all), as the record update already did. Each retry checks the record is still this lease's first, so a validation that takes the slot during the backoff keeps its record. A failure that persists past those retries is still reported, and the process reclaims its own leftover record at its next validation. The repository's own test runner applies the same retry.
