---
"@n-dx/hench": patch
---

`ndx work --keep-unsaved` stops before its commit when the build copied one of your unsaved files: it fails, names both files and leaves its work in the folder.

- Save the original in git first. Then commit the build's work as well, or set it aside and build again.
- When the AI committed such a copy itself, the build fails and names the commit, which stays as it is.
- Content git had before the build, and empty files, do not count as copies.
- A copy of a file with Windows line ends is recognized whatever `core.autocrlf` and `.gitattributes` say.
- The run record has `unsavedRefusal` then, with the code `unsaved-draft-copied` and the paths of both files.
