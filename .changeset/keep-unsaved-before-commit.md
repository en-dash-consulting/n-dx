---
"@n-dx/hench": patch
---

`ndx work --keep-unsaved` checks what its commit would hold before git makes it, so a file of yours that a commit hook adds is in no commit, not even for a moment.

- Until now n-dx took such a file out right after the commit, and the first commit stayed in git's local history.
- A file git tracks that a hook filled with the content of an unsaved or ignored file is committed as the build left it.
- When a hook staged such content and no file holds it any more, n-dx does not commit. The build fails and names it. It stays staged, unless you had staged something else of that file: that stays, and the message has the command that shows the hook's version.
- No commit of n-dx's takes a copy the build itself made either, also not the one of a review's repairs or the one `hench.commitMsgTimeoutMs` makes.
- The check takes seconds, also when a hook adds thousands of files.
- When the check cannot be finished, n-dx does not commit, and the build fails and says why. It does not fail when a later commit of its work goes through.
- Your own commit hooks still run once and in their order, also those in `core.hooksPath` or in git's configuration.
