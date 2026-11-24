---
"@n-dx/web": patch
---

The Sidecar's Describe lens (experimental, off by default; enable with `web.sidecar`) says when it read only the newest 200 run records, instead of calling a task never run.

Describe's prior runs parse at most the 200 newest run files per runs directory. When more are on disk and none of the task's runs is among them, the packet now says older records were not read, so an older run may exist. When runs are listed but older files went unread, it says so beneath the list.
