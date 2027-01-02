---
"@n-dx/hench": patch
---

`ndx work --keep-unsaved` keeps the content of files git ignores out of its commits, also when a commit hook adds or copies one.

This now also holds for the commit of planning changes when nothing else is unsaved. The run says what it took out.
