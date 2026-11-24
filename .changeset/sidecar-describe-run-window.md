---
"@n-dx/web": patch
---

The Sidecar's Describe lens (experimental, off by default; enable with `web.sidecar`) says when it read only 200 run files, instead of calling a task never run.

Describe's prior runs parse at most the 200 most recently written run files per runs directory. When more are on disk and none of the task's runs is among them, the packet now says the rest were not read, so a run of the task may be among them. When runs are listed but other files went unread, it says so beneath the list.
