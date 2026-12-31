---
"@n-dx/hench": patch
"@n-dx/web": patch
"@n-dx/core": patch
---

`hench save-points` keeps a copy of the folder's unsaved files before a build, sets aside what a stopped build left, and brings it back.

`save` copies every unsaved and untracked file, both halves of a half staged one included, to a folder inside git's own that only its owner can read. It is in no commit or ref, so no push, bundle or clone takes it along, and making one changes nothing. Files git ignores and git repositories inside the project are not copied; the answer names those repositories. The newest 20 are kept.

`set-aside` puts every file that had nothing unsaved at a save point back to what the newest commit has, after copying it to a second save point, which is never deleted by itself. Commits, the person's own unsaved files, ignored files and the plan stay. `bring-back` is the reverse. Both do all of it or nothing: when a file can't be told apart from the person's own work, changed meanwhile or is in the way, it is named and nothing is changed. After a crash the same command finishes the work. With `--format=json` a refusal has a code, a sentence and the files. No page uses it yet.

A `--keep-unsaved` run now also records a file correctly that was renamed in case only, or whose folder became a link.
