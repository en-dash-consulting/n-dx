---
"@n-dx/web": patch
---

The Sidecar's Describe lens (experimental, off by default; enable with `web.sidecar`) lists a task's prior runs from every worktree, naming the worktree on each.

It used to read only the served worktree's runs, so a task run in a sibling worktree read as never run while the Diagnose run lens, which reads every worktree, found its run.
