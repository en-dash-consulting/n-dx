---
"@n-dx/hench": patch
---

`ndx work --keep-unsaved` no longer loses track of a version of a file that a commit hook staged and no file holds any more.

- The run record lists each such version that did not stay staged in `hookVersions`, with its path and git's name for it, also when a later commit went through and the build is completed.
- What you staged is never dropped for a hook's version, also when one is a file and the other is in a folder of the same name.
- A version is no longer taken out of the commit when its file only holds what a filter of `.gitattributes` leaves of it. The build makes no commit then and names it.
- When a message about a failed commit has a command in it, the command ends its line, so you can copy it.
