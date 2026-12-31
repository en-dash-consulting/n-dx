---
"@n-dx/hench": patch
"@n-dx/core": patch
"@n-dx/web": patch
---

With `hench.quickReview.enabled` or `--quick-review`, `ndx work` now hands the quick reviewers' must-fix and should-fix findings to one fresh session that fixes the real ones.

Action needed: a run with quick review on now commits the fix session's edits. Leave quick review off (the default) to keep its findings report-only.

The fix session is a new session of the executor's vendor and model, not the work session resumed. It gets every must-fix and should-fix finding, from all the reviewers, numbered and not merged, and nothing else. As in the trials, it can read, search and edit files and cannot run commands: on Claude only the Read, Edit, Grep and Glob tools exist, with no MCP server and no settings file, so none of your hooks runs either. Codex always has a shell, so there a commit the session makes is reported. Its answer is its final message. Each finding ends fixed, dropped with the session's reason, or deferred with the reason the session could not settle it: it could not start, its answer could not be read, or the answer left the finding out. A finding the session called fixed while it changed no file stays deferred. With no must-fix or should-fix finding, no session starts.

The files the session changed are read from working-tree snapshots taken around it. They are staged into the task's commit, or committed on their own with the run's trailers when the executor had already committed. Files that were dirty or staged before the run, both sides of a staged rename included, are in no commit the run makes, the self-mode review pass's repairs included. A self-mode review pass that follows is told which files changed after its work session ended. The session's tokens are charged to the run, counted in the quick review's cost, and priced by the cost limits. The run summary prints the fix and its outcome counts.

A file you staged before an `--allow-dirty` run stays staged and out of the task's commit. A skipped finding without a reason stays deferred. A CLI that fails before a session starts is reported as a fix session that could not start. When the executor committed its work and the run then fails for files that were dirty before it, the fix is still committed on its own. A removed file git never tracked no longer fails the commit. Repairs now see a change to the executable bit git records (the owner's) and a new symlink, even one whose target does not exist, and commit it. When the completion is folded into the fix's own commit, the run records the new commit.

Review repairs and the quick review fix now work in a project nested inside its repository: the files they changed are read, discounted and committed from the repository root. Any `ndx work` session whose CLI exits before reading its prompt now fails that session with a message instead of crashing hench.
