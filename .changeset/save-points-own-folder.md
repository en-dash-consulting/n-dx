---
"@n-dx/hench": patch
---

`hench save-points` drops nothing you staged, copies nothing git ignores, and uses a save point only in the worktree it was made in.

- Setting aside and bringing back refuse when git would drop a staged file whose name became a folder, or the reverse.
- A file you took out of git and ignored is neither copied nor replaced when it differs from the last commit. The same holds for `ndx work --keep-unsaved`, where a program may now write to such a file while the build runs.
- A step that runs `git rm --cached` on a file with an unsaved edit of yours and ignores it can be set aside: the file keeps your edit and is tracked again. A file you had taken out of git and ignored before the step no longer blocks it, unless its content changed.
- Git gives the name of a removed worktree to a new one. Save points and copies of unsaved files of the old one no longer count as the new one's. Moving or renaming a worktree keeps them. Those made by an older version count only in the folder they were made in.
- A project in a folder such as `..scratch` is no longer taken for the whole repository, and neither is any project when git gives no answer.
- When git does not say which commit the folder is at, `bring-back` and `hench unsaved put-back` stop instead of staging files as deleted, and when it does not say where the copies of unsaved files are, `hench unsaved` stops instead of reading, writing or "deleting" one in the folder you are in.
- Files and folders named `constructor` or `__proto__` can be set aside and brought back.
- With `--format=json` an unknown subcommand and a folder that is not set up (`not-set-up`) are answers in JSON too, from any folder.
