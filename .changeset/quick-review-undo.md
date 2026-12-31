---
"@n-dx/hench": patch
---

With quick review on (experimental, off by default; `--quick-review`), `ndx work` now re-runs the task's validation after the fix session changes a file, and undoes a fix that still fails after one repair.

A failure is sent once to the fix session, resumed with the same tools, with the failing output and nothing else. If validation still fails, every file the fix and its repair touched is put back as it was before the fix: contents, executable bit and links, and files it created or deleted. The undo writes the working tree only. It uses no `git checkout` or `git clean` and leaves the index alone, so the task's uncommitted work and anything you staged are kept. When the session committed (Codex), the restored files are committed again so the broken fix does not stay in `HEAD`. After an undo the findings it had fixed are deferred, one it skipped with a reason stays dropped, the run records that the fix was undone and why, and the task still completes. A fix that changed no file is not validated again.
