---
"@n-dx/hench": patch
---

With quick review on (experimental, off by default; `--quick-review`), `ndx work` now re-runs the task's validation after the fix session changes a file, and undoes a fix that still fails after one repair.

A failure is sent once to the fix session, resumed with the same tools, with the failing output and nothing else. If validation still fails, every file the fix and its repair touched is put back as it was before the fix: contents, executable bit and links, files it created, renamed or deleted, a file it replaced with a folder or the reverse, and whatever Codex staged. The undo uses no `git checkout` or `git clean`, so the task's uncommitted work and anything you staged are kept. It first saves what it takes out, with any later edit to those files, to `.hench/reviews/<run-id>-quick-undone.patch`, and the run summary names the file. Validation then runs once more, so files it builds are built from the restored source; if that fails, the summary says so. When the session committed (Codex), the restored files are committed again so the broken fix does not stay in `HEAD`. After an undo the findings it had fixed are deferred, one it skipped with a reason stays dropped, the run records that the fix was undone and why, and the task still completes. A fix that changed no file is not validated again.

When the full test gate fails with a fix in the tree, the fix is undone the same way and the gate runs once more: if it passes, the task completes. A fix whose files a later review pass changed is not undone: it stays in the working tree, uncommitted, and the run ends as failed. At a terminal you are asked first whether to re-run the tests, and a re-run that passes completes the task with both changes; skipping the gate does not. An undo does not reach files git ignores, and the fix session is told not to edit them.

If the fix cannot be undone, or its changes cannot be saved first, the run ends as failed. Hench commits none of the fix's files, the task goes back to pending, and the error names the reason, the files and any saved patch. A commit the Codex fix session made stays, so the error says to look in the last commit, the index and the working tree. No review pass or test gate runs after that, and a loop stops instead of committing the files, even with fail-forward on.

A file git ignored before the fix is never undone or committed as part of it; a fix that makes one visible to git gets its one repair to put the ignore rule back. No fix session starts when git cannot report the whole working tree, and a fix is left in place, and the run ends as failed, when the checkout moved to another branch or its files cannot be told.

After a repair for a failed validation the findings are settled again from the session's new answer, so one whose fix was taken back out does not end as fixed.
