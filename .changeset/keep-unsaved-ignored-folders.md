---
"@n-dx/hench": patch
---

`ndx work --keep-unsaved` also keeps what is in folders git ignores, such as `dist` or a folder with keys, out of its commits under another name.

- The build stops before its commit when a file holds the same as one in such a folder held at the start, also when that one was moved, changed or deleted since. It names both files and says what to do.
- Content git's history has already does not count, and neither does a page the build writes and copies to an output folder.
- What a commit hook copies from an ignored file is taken out of the commit, also when the file changed while the build ran.
- A link git ignores counts by what the file it leads to holds, also when that file is outside the project.
- `node_modules`, `site-packages` and git repositories inside the project are not read.
- What could not be read or compared is named, also as `ignoredUnchecked` on the run record, and the build goes on.
