---
"@n-dx/hench": patch
"@n-dx/core": patch
"@n-dx/web": patch
---

With `hench.quickReview.enabled` or `--quick-review`, `ndx work` now hands the quick reviewers' must-fix and should-fix findings to one fresh session that fixes the real ones.

Action needed: a run with quick review on now commits the fix session's edits. Leave quick review off (the default) to keep its findings report-only.

The fix session is a new session of the executor's vendor and model, not the work session resumed. It gets every must-fix and should-fix finding, from all the reviewers, numbered and not merged, and nothing else. As in the trials, it can read, search and edit files and cannot run commands: on Claude only the Read, Edit, Grep and Glob tools exist, with no MCP server and no settings file, so none of your hooks runs either. Codex always has a shell, so there a commit the session makes is reported. Its answer is its final message: on Codex, the last message of a turn that completed. A session that ends without finishing its turn settles nothing from what it said last. Each finding ends fixed, dropped with the session's reason, or deferred with the reason the session could not settle it: it could not start, its answer could not be read, or the answer left the finding out. A finding the session called fixed while it changed no file stays deferred, and so does one it skipped without a reason. With no must-fix or should-fix finding, no session starts.

When the tree held changes outside the PRD before the run (`--allow-dirty`), no fix session starts: the findings are deferred and the run summary says why, so the fix never meets your own changes. The same happens when the checkout moved to another branch since the run started, so a fix never edits a branch you switched to while the reviewers worked.

A file git ignored before the fix is never committed with it, even when the task's validation is what makes git show it, for example by writing `.gitignore` again. That counts as a failed validation: one repair, then the undo. If validation shows such a file again after the undo, the run ends as failed and commits nothing more, and the error names the file.

When you stop a run while the fix session works, or before the full test gate passes with the fix, the run ends as failed and commits nothing of the fix. With the gate skipped (`--skip-test-gate`) or nothing for it to test, the fix must have passed validation and its check instead. The same happens, stopped or not, when the gate fails and a later review pass changed the fix's files. The fix's files stay in the working tree, the index keeps the version the task had staged (or its `git add -N` mark), the fix's changes are saved as a patch, the error names both, and the task goes back to pending.

With `hench.commitMsgTimeoutMs` set (off by default), the commit timer pauses while quick review works. If that leaves no fix in the tree, the timer then runs on with the time it had left. If a fix stays, the timer commits nothing for the rest of the run: the run decides about the fix first.

The files the session changed are read from working-tree snapshots taken around it. A tracked file that validating the fix rebuilds, such as a committed build output, counts as part of the fix: the check sees it, and it is committed or undone with the rest. They are staged into the task's commit, or committed on their own with the run's trailers when the executor had already committed. A self-mode review pass that follows is told which files changed after its work session ended. The session's tokens, and those a failed check of the fix reports, are charged to the run, counted in the quick review's cost, and priced by the cost limits. It has the run's turn cap, and a reached token budget stops the next quick review call without failing the task. The run summary prints the fix and its outcome counts.

Review repairs and the quick review fix now work in a project nested inside its repository: the files they changed are read, discounted and committed from the repository root, and hench's own review report is not counted among them. A removed file git never tracked no longer fails their commit, and neither does a tracked file in an ignored folder. They now see a change to the executable bit git records (the owner's) and a new symlink, even one whose target does not exist, and commit it. When the completion is folded into the fix's own commit, the run records the new commit. Any `ndx work` session whose CLI exits before reading its prompt now fails that session with a message instead of crashing hench.
