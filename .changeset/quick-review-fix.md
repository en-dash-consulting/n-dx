---
"@n-dx/hench": patch
"@n-dx/core": patch
"@n-dx/web": patch
---

With `hench.quickReview.enabled` or `--quick-review`, `ndx work` now hands the quick reviewers' must-fix and should-fix findings to one fresh session that fixes the real ones.

Action needed: a run with quick review on now commits the fix session's edits. Leave quick review off (the default) to keep its findings report-only.

The fix session is a new session of the executor's vendor and model, not the work session resumed. It gets every must-fix and should-fix finding, from all the reviewers, numbered and not merged, and nothing else. It may run the scoped checks for the files it touches, and never commits. Each finding ends fixed, dropped with the session's reason, or deferred with the reason the session could not settle it: it could not start, its answer could not be read, or the answer left the finding out. A finding the session called fixed while it changed no file stays deferred. With no must-fix or should-fix finding, no session starts.

The files the session changed are read from working-tree snapshots taken around it. They are staged into the task's commit, or committed on their own with the run's trailers when the executor had already committed. Files that were dirty before the run are never committed with the fix. A self-mode review pass that follows is told which files changed after its work session ended. The session's tokens are charged to the run, counted in the quick review's cost, and priced by the cost limits. The run summary prints the fix and its outcome counts.
