---
"@n-dx/core": patch
---

Internal: `child-lifecycle.js` documents that it reads no process table, unlike its `@n-dx/llm-client` twin, so it has no false-success path from an unread one.

Its POSIX kill signals the process group only, so a child that starts a group of its own is not swept there. Adding a sweep is a separate change.
