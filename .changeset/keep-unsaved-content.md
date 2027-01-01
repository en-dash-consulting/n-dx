---
"@n-dx/hench": patch
---

`ndx work --keep-unsaved` keeps the content of files git ignores out of its commits, also when a commit hook adds or copies one, and names copies of your unsaved files.

- This now also holds for the commit of planning changes when nothing else is unsaved. What a hook added is taken out of the commit at once, and the run says so.
- When the build copies an unsaved file into a new one, the run names the new file, lists it in `unsavedTouched` and stays completed. Content git had before the run, and empty files, do not count as copies.
